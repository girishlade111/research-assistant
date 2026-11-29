import { z } from "zod";
import { nvidiaWithRetry } from "./nvidia";
import { openrouterWithRetry } from "./openrouter";
import type {
  ApiKeys,
  IntentType,
  LLMMessage,
  LLMResponse,
  PipelineTaskStage,
  StreamCallback,
} from "../types";
import {
  TOKEN_LIMITS,
  findModel,
  getEngineEnvConfig,
  resolveStageModelChain,
} from "../config";
import { ResearchError } from "../errors";
import type { ResearchBudgetManager } from "../budget/tracker";

export interface GenerateAIResponseArgs {
  model: string;
  provider: "nvidia" | "openrouter" | string;
  messages: LLMMessage[];
  stream: boolean;
  apiKeys: ApiKeys;
  onChunk?: StreamCallback;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  jsonMode?: boolean;
  signal?: AbortSignal;
  onHttpAttempt?: (info: { model: string; provider: string; attempt: number }) => boolean;
}

export async function generateAIResponse({
  model,
  provider,
  messages,
  stream,
  apiKeys,
  onChunk,
  maxTokens,
  temperature,
  timeoutMs,
  jsonMode,
  signal,
  onHttpAttempt,
}: GenerateAIResponseArgs): Promise<LLMResponse> {
  const registered = findModel(model);
  const env = getEngineEnvConfig();

  // Enforce model context length conservatively so requests don't blow context windows
  const maxContextTokens = registered?.context_length ?? TOKEN_LIMITS.contextWindow;
  const requestedOut = maxTokens ?? TOKEN_LIMITS.agentMaxTokens;
  const clampedOut = Math.min(
    requestedOut,
    registered?.max_output_tokens ?? requestedOut,
    Math.floor(maxContextTokens * 0.45)
  );

  const options = {
    model,
    messages,
    maxTokens: clampedOut,
    temperature: temperature ?? 0.3,
    stream,
    timeoutMs: timeoutMs ?? env.llmTimeoutMs,
    jsonMode: Boolean(jsonMode && (registered?.supports_json_mode ?? provider === "openrouter")),
    signal,
    onHttpAttempt,
  };

  if (provider === "nvidia") {
    if (!apiKeys.nvidiaKey) {
      throw new ResearchError("Missing NVIDIA API key", "provider_auth", {
        provider: "nvidia",
        providerCode: "MISSING_CONFIGURATION",
        model,
        retryable: false,
      });
    }
    return nvidiaWithRetry(apiKeys.nvidiaKey, options, onChunk);
  }

  if (!apiKeys.openrouterKey) {
    throw new ResearchError("Missing OpenRouter API key", "provider_auth", {
      provider: "openrouter",
      providerCode: "MISSING_CONFIGURATION",
      model,
      retryable: false,
    });
  }
  return openrouterWithRetry(apiKeys.openrouterKey, options, onChunk);
}

export function extractJsonSubstring(raw: string): string {
  const stripped = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();

  const firstObj = stripped.indexOf("{");
  const lastObj = stripped.lastIndexOf("}");
  const firstArr = stripped.indexOf("[");
  const lastArr = stripped.lastIndexOf("]");

  if (firstObj >= 0 && lastObj > firstObj && (firstArr < 0 || firstObj < firstArr)) {
    return stripped.slice(firstObj, lastObj + 1);
  }
  if (firstArr >= 0 && lastArr > firstArr) {
    return stripped.slice(firstArr, lastArr + 1);
  }
  return stripped;
}

export interface StructuredJsonCallOptions<T> {
  stage: PipelineTaskStage;
  schema: z.ZodType<T>;
  messages: LLMMessage[];
  selectedModel?: string;
  intent: IntentType;
  apiKeys: ApiKeys;
  budget?: ResearchBudgetManager;
  maxTokens?: number;
  temperature?: number;
  signal?: AbortSignal;
  forSynthesis?: boolean;
}

/**
 * Executes a model call expecting validated JSON with:
 * - model-capability-aware selection
 * - deterministic JSON extraction + Zod schema validation
 * - at most ONE bounded repair call if malformed JSON is returned
 * - fallback across candidate models only within budget
 */
export async function completeStructuredJson<T>(
  opts: StructuredJsonCallOptions<T>
): Promise<{ data: T; response: LLMResponse } | null> {
  const env = getEngineEnvConfig();
  const { primary, fallbacks } = resolveStageModelChain(
    opts.stage,
    opts.selectedModel,
    opts.intent,
    opts.apiKeys,
    env.allowPaidModelFallback
  );
  const candidates = [primary, ...fallbacks.slice(0, 2)];

  for (const candidate of candidates) {
    if (opts.signal?.aborted) {
      throw new ResearchError("Research cancelled", "research_cancelled", { retryable: false });
    }
    if (opts.budget) {
      const check = opts.budget.tryReserveAiCall({ forSynthesis: opts.forSynthesis });
      if (!check.allowed) return null;
    }

    let response: LLMResponse | null = null;
    try {
      response = await generateAIResponse({
        model: candidate.id,
        provider: candidate.provider,
        messages: opts.messages,
        stream: false,
        apiKeys: opts.apiKeys,
        maxTokens: opts.maxTokens ?? 1400,
        temperature: opts.temperature ?? 0.15,
        jsonMode: true,
        signal: opts.signal,
        onHttpAttempt: opts.budget
          ? () => opts.budget!.tryConsumeRetryHttpAttempt(Boolean(opts.forSynthesis))
          : undefined,
      });
      opts.budget?.commitAiCall(response);

      const candidateJson = extractJsonSubstring(response.content);
      const parsed = opts.schema.safeParse(JSON.parse(candidateJson));
      if (parsed.success) {
        return { data: parsed.data, response };
      }
    } catch (err) {
      opts.budget?.commitAiCall(response);
      if (opts.signal?.aborted) throw err;
      // Continue to bounded repair if we actually received text content
    }

    // One bounded repair attempt on the same or fallback fast model if budget permits
    if (response?.content && opts.budget) {
      const repairCheck = opts.budget.tryReserveAiCall({ forSynthesis: opts.forSynthesis });
      if (!repairCheck.allowed) continue;

      let repairRes: LLMResponse | null = null;
      try {
        repairRes = await generateAIResponse({
          model: candidate.id,
          provider: candidate.provider,
          messages: [
            {
              role: "system",
              content:
                "Convert the input into strict valid JSON only. Output no prose, no markdown fences.",
            },
            {
              role: "user",
              content: `Fix this malformed output into valid JSON:\n\n${response.content.slice(0, 4000)}`,
            },
          ],
          stream: false,
          apiKeys: opts.apiKeys,
          maxTokens: opts.maxTokens ?? 1200,
          temperature: 0,
          jsonMode: true,
          signal: opts.signal,
        });
        opts.budget.commitAiCall(repairRes);
        const repairedJson = extractJsonSubstring(repairRes.content);
        const repairedParsed = opts.schema.safeParse(JSON.parse(repairedJson));
        if (repairedParsed.success) {
          return { data: repairedParsed.data, response: repairRes };
        }
      } catch {
        opts.budget.commitAiCall(repairRes);
      }
    }
  }

  return null;
}

export function checkProvidersConfig(apiKeys: ApiKeys): {
  nvidiaConfigured: boolean;
  openrouterConfigured: boolean;
  anyConfigured: boolean;
} {
  const nvidiaConfigured = Boolean(apiKeys.nvidiaKey && apiKeys.nvidiaKey.trim().length > 0);
  const openrouterConfigured = Boolean(
    apiKeys.openrouterKey && apiKeys.openrouterKey.trim().length > 0
  );
  return {
    nvidiaConfigured,
    openrouterConfigured,
    anyConfigured: nvidiaConfigured || openrouterConfigured,
  };
}
