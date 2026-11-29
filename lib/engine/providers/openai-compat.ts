import type { CatalogModelRecord } from "../../core/contracts";
import type {
  LLMMessage,
  LLMRequestOptions,
  LLMResponse,
  NormalizedToolCall,
  ProviderId,
  StreamCallback,
} from "../types";
import { RETRY_CONFIG, findModel } from "../config";
import { ResearchError } from "../errors";
import {
  clampModelMaxTokens,
  classifyProviderHttpError,
  computeModelCostUsd,
  consumeProviderSSEStream,
  estimateTokensFromMessages,
  estimateTokensFromText,
  makeProviderSignal,
  normalizeThrownProviderError,
  readSafeErrorSnippet,
  sleepWithAbortSignal,
} from "./http-utils";
import { PROVIDER_DESCRIPTORS } from "./endpoints";

function serializeOpenAIMessages(messages: LLMMessage[]): unknown[] {
  return messages.map((msg) => {
    if (msg.role === "tool") {
      return {
        role: "tool",
        tool_call_id: msg.toolCallId || "call_1",
        content: msg.content,
      };
    }
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: msg.content || null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: tc.rawArguments || JSON.stringify(tc.arguments ?? {}),
          },
        })),
      };
    }
    if (!msg.parts || msg.parts.length === 0) {
      return { role: msg.role, content: msg.content };
    }
    const contentParts: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "text") {
        contentParts.push({ type: "text", text: part.text });
      } else if (part.type === "image_url") {
        contentParts.push({
          type: "image_url",
          image_url: {
            url: part.image_url.url,
            detail: part.image_url.detail ?? "auto",
          },
        });
      }
      // Audio inline parts are only included for adapters that natively map them
    }
    return {
      role: msg.role,
      content: contentParts.length > 0 ? contentParts : msg.content,
    };
  });
}

function buildOpenAICompatBody(
  providerId: ProviderId,
  options: LLMRequestOptions,
  stream: boolean
): Record<string, unknown> {
  const registered = findModel(options.model);
  const descriptor = PROVIDER_DESCRIPTORS[providerId];
  const maxTokens = clampModelMaxTokens(options.model, options.maxTokens, 4096);

  const body: Record<string, unknown> = {
    model: options.model,
    messages: serializeOpenAIMessages(options.messages),
    max_tokens: maxTokens,
    temperature: options.temperature,
    stream,
  };

  if (options.topP !== undefined && providerId !== "huggingface") {
    body.top_p = options.topP;
  }

  if (options.jsonMode && descriptor.supportsStructuredOutput && (registered?.supports_json_mode ?? true)) {
    body.response_format = { type: "json_object" };
  }

  if (options.tools && options.tools.length > 0 && descriptor.supportsTools) {
    body.tools = options.tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      },
    }));
    if (options.toolChoice) {
      body.tool_choice = options.toolChoice;
    }
  }

  if (stream && providerId !== "huggingface" && providerId !== "lmstudio") {
    body.stream_options = { include_usage: true };
  }

  return body;
}

function parseOpenAIToolCalls(
  rawCalls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>
): NormalizedToolCall[] | undefined {
  if (!Array.isArray(rawCalls) || rawCalls.length === 0) return undefined;
  const parsed: NormalizedToolCall[] = [];
  for (const tc of rawCalls) {
    const name = tc.function?.name?.trim();
    if (!name) continue;
    const rawArgs = tc.function?.arguments ?? "{}";
    let argsObj: Record<string, unknown> = {};
    try {
      const candidate = JSON.parse(rawArgs);
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        argsObj = candidate as Record<string, unknown>;
      }
    } catch {
      argsObj = { _raw: rawArgs };
    }
    parsed.push({
      id: tc.id || `call_${parsed.length + 1}`,
      name,
      arguments: argsObj,
      rawArguments: rawArgs,
    });
  }
  return parsed.length > 0 ? parsed : undefined;
}

export async function openaiCompatComplete(
  providerId: ProviderId,
  baseUrl: string,
  apiKey: string,
  options: LLMRequestOptions
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await fetcher(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    redirect: "error",
    body: JSON.stringify(buildOpenAICompatBody(providerId, options, false)),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: providerId,
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }

  let data: Record<string, unknown>;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new ResearchError(`Invalid JSON response from ${providerId}`, "invalid_model_response", {
      provider: providerId,
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const choices = data.choices as
    | Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>;
          tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
        };
      }>
    | undefined;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ResearchError(`${providerId} response missing choices`, "invalid_model_response", {
      provider: providerId,
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const rawMessage = choices[0]?.message;
  let content = "";
  if (typeof rawMessage?.content === "string") {
    content = rawMessage.content.trim();
  } else if (Array.isArray(rawMessage?.content)) {
    content = rawMessage.content
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .join("")
      .trim();
  }
  const toolCalls = parseOpenAIToolCalls(rawMessage?.tool_calls);

  if (!content && (!toolCalls || toolCalls.length === 0)) {
    throw new ResearchError(`${providerId} returned empty content`, "invalid_model_response", {
      provider: providerId,
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: typeof data.model === "string" ? data.model : options.model,
      retryable: true,
    });
  }

  const usage = data.usage as
    | {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
        completion_tokens_details?: { reasoning_tokens?: number };
        prompt_tokens_details?: { cached_tokens?: number };
      }
    | undefined;
  const hasUsage =
    typeof usage?.prompt_tokens === "number" && typeof usage?.completion_tokens === "number";

  const promptTokens = hasUsage
    ? usage!.prompt_tokens!
    : estimateTokensFromMessages(options.messages);
  const completionTokens = hasUsage
    ? usage!.completion_tokens!
    : estimateTokensFromText(content);

  const actualModel = typeof data.model === "string" ? data.model : options.model;

  return {
    content,
    model_used: actualModel,
    requested_model: options.model,
    provider: providerId,
    durationMs: Date.now() - started,
    estimatedCostUsd: computeModelCostUsd(actualModel, promptTokens, completionTokens),
    toolCalls,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      reasoning_tokens: usage?.completion_tokens_details?.reasoning_tokens,
      cached_tokens: usage?.prompt_tokens_details?.cached_tokens,
      total_tokens: hasUsage
        ? (usage!.total_tokens ?? promptTokens + completionTokens)
        : promptTokens + completionTokens,
      estimated: !hasUsage,
    },
  };
}

export async function openaiCompatStream(
  providerId: ProviderId,
  baseUrl: string,
  apiKey: string,
  options: LLMRequestOptions,
  onChunk: StreamCallback
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const res = await fetcher(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers,
    redirect: "error",
    body: JSON.stringify(buildOpenAICompatBody(providerId, options, true)),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: providerId,
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }

  const result = await consumeProviderSSEStream({
    provider: providerId,
    options,
    res,
    onChunk,
    startedAt: started,
  });
  return {
    ...result,
    requested_model: options.model,
  };
}

export async function openaiCompatWithRetry(
  providerId: ProviderId,
  baseUrl: string,
  apiKey: string,
  options: LLMRequestOptions,
  onChunk?: StreamCallback
): Promise<LLMResponse> {
  let lastError: ResearchError | null = null;
  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new ResearchError("Request cancelled", "research_cancelled", {
        provider: providerId,
        providerCode: "REQUEST_CANCELLED",
        model: options.model,
        retryable: false,
      });
    }
    try {
      if (options.stream && onChunk) {
        return await openaiCompatStream(providerId, baseUrl, apiKey, options, onChunk);
      }
      return await openaiCompatComplete(providerId, baseUrl, apiKey, options);
    } catch (err) {
      lastError = normalizeThrownProviderError(err, providerId, options.model, options.signal);
      if (!lastError.retryable || attempt === RETRY_CONFIG.maxRetries) {
        throw lastError;
      }
      const delayMs = Math.min(
        RETRY_CONFIG.maxDelayMs,
        lastError.retryAfterMs ?? RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt)
      );
      await sleepWithAbortSignal(delayMs, options.signal);
    }
  }
  throw lastError ?? new ResearchError(`${providerId} call failed`, "provider_unavailable");
}

export async function discoverOpenAICompatModels(
  providerId: ProviderId,
  baseUrl: string,
  apiKey?: string,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch
): Promise<CatalogModelRecord[]> {
  const headers: Record<string, string> = {};
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const res = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/models`, {
    method: "GET",
    headers,
    redirect: "error",
    signal: makeProviderSignal(12_000, signal),
  });
  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: providerId,
      model: "catalog",
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }
  const json = (await res.json()) as {
    data?: Array<{
      id?: string;
      name?: string;
      description?: string;
      context_length?: number;
      max_output_tokens?: number;
      architecture?: { input_modalities?: string[]; output_modalities?: string[] };
      pricing?: { prompt?: string | number; completion?: string | number };
      supported_parameters?: string[];
    }>;
  };
  const now = new Date().toISOString();
  const rows = Array.isArray(json.data) ? json.data : [];

  return rows
    .filter((row) => typeof row.id === "string" && row.id.trim().length > 0)
    .map((row) => {
      const id = row.id!.trim();
      const inputPriceRaw = row.pricing?.prompt;
      const outputPriceRaw = row.pricing?.completion;
      const inputPerToken =
        inputPriceRaw !== undefined ? Number.parseFloat(String(inputPriceRaw)) : Number.NaN;
      const outputPerToken =
        outputPriceRaw !== undefined ? Number.parseFloat(String(outputPriceRaw)) : Number.NaN;
      const hasPricing = Number.isFinite(inputPerToken) && Number.isFinite(outputPerToken);
      const inputPer1M = hasPricing ? Number((inputPerToken * 1_000_000).toFixed(6)) : null;
      const outputPer1M = hasPricing ? Number((outputPerToken * 1_000_000).toFixed(6)) : null;
      const isFreeVerified = hasPricing && inputPer1M === 0 && outputPer1M === 0;

      const rawInputMods = row.architecture?.input_modalities ?? [];
      const hasImageMod = rawInputMods.includes("image");
      const hasAudioMod = rawInputMods.includes("audio");
      const hasVideoMod = rawInputMods.includes("video");
      const paramsList = row.supported_parameters ?? [];

      return {
        id,
        provider: providerId,
        displayName: row.name?.trim() || id,
        description: row.description?.trim() || undefined,
        category: "unknown",
        contextWindow:
          typeof row.context_length === "number" && row.context_length > 0
            ? row.context_length
            : null,
        maxOutputTokens:
          typeof row.max_output_tokens === "number" && row.max_output_tokens > 0
            ? row.max_output_tokens
            : null,
        inputModalities: [
          "text",
          ...(hasImageMod ? (["image"] as const) : []),
          ...(hasAudioMod ? (["audio"] as const) : []),
          ...(hasVideoMod ? (["video"] as const) : []),
        ],
        outputModalities: ["text"],
        streaming: "SUPPORTED",
        reasoning: paramsList.includes("reasoning") || paramsList.includes("include_reasoning")
          ? "SUPPORTED"
          : "UNKNOWN",
        toolCalling: paramsList.includes("tools") ? "SUPPORTED" : "UNKNOWN",
        structuredOutput:
          paramsList.includes("response_format") || paramsList.includes("structured_outputs")
            ? "SUPPORTED"
            : "UNKNOWN",
        vision: rawInputMods.length > 0 ? (hasImageMod ? "SUPPORTED" : "UNSUPPORTED") : "UNKNOWN",
        audio: rawInputMods.length > 0 ? (hasAudioMod ? "SUPPORTED" : "UNSUPPORTED") : "UNKNOWN",
        video: rawInputMods.length > 0 ? (hasVideoMod ? "SUPPORTED" : "UNSUPPORTED") : "UNKNOWN",
        embeddings: id.toLowerCase().includes("embed") ? "SUPPORTED" : "UNKNOWN",
        pricing: {
          inputPer1MUsd: inputPer1M,
          outputPer1MUsd: outputPer1M,
          tier: isFreeVerified ? "free" : hasPricing ? "paid" : "unknown",
          currency: hasPricing ? "USD" : "UNKNOWN",
        },
        isFreeVerified,
        availability: "available",
        metadataSource: "provider_api",
        lastUpdatedAt: now,
      } satisfies CatalogModelRecord;
    });
}
