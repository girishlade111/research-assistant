import type { LLMRequestOptions, LLMResponse, StreamCallback } from "../types";
import { OPENROUTER_BASE_URL, RETRY_CONFIG, findModel } from "../config";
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

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    "X-Title": "ResAgent",
  };
}

function buildBody(options: LLMRequestOptions) {
  const model = findModel(options.model);
  const supportsJson = model?.supports_json_mode ?? false;
  return {
    model: options.model,
    messages: options.messages,
    max_tokens: clampModelMaxTokens(options.model, options.maxTokens, 4096),
    temperature: options.temperature,
    stream: options.stream ?? false,
    ...(options.jsonMode && supportsJson ? { response_format: { type: "json_object" } } : {}),
  };
}

export async function openrouterComplete(
  apiKey: string,
  options: LLMRequestOptions
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const res = await fetcher(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: false })),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "openrouter",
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
    throw new ResearchError("Invalid JSON response from OpenRouter", "invalid_model_response", {
      provider: "openrouter",
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  if (data.error) {
    const errObj = data.error as { message?: string; code?: number };
    throw classifyProviderHttpError({
      provider: "openrouter",
      model: options.model,
      status: typeof errObj.code === "number" ? errObj.code : 502,
      bodyText: typeof data.error === "string" ? data.error : errObj.message ?? "OpenRouter error",
    });
  }

  const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ResearchError("OpenRouter response missing choices", "invalid_model_response", {
      provider: "openrouter",
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const content: string = choices[0]?.message?.content ?? "";
  const usage = data.usage as
    | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number }
    | undefined;
  const hasUsage =
    typeof usage?.prompt_tokens === "number" && typeof usage?.completion_tokens === "number";

  const promptTokens = hasUsage
    ? usage!.prompt_tokens!
    : estimateTokensFromMessages(options.messages);
  const completionTokens = hasUsage
    ? usage!.completion_tokens!
    : estimateTokensFromText(content);

  return {
    content,
    model_used: typeof data.model === "string" ? data.model : options.model,
    provider: "openrouter",
    durationMs: Date.now() - started,
    estimatedCostUsd: computeModelCostUsd(options.model, promptTokens, completionTokens),
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: hasUsage
        ? (usage!.total_tokens ?? promptTokens + completionTokens)
        : promptTokens + completionTokens,
      estimated: !hasUsage,
    },
  };
}

export async function openrouterStream(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk: StreamCallback
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const res = await fetcher(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: true })),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "openrouter",
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }

  return consumeProviderSSEStream({
    provider: "openrouter",
    options,
    res,
    onChunk,
    startedAt: started,
  });
}

export const FREE_MODEL_ROTATION = [
  "meta-llama/llama-3.3-70b-instruct:free",
  "z-ai/glm-4.5-air:free",
  "google/gemma-4-31b-it:free",
  "minimax/minimax-m2.5:free",
  "nvidia/nemotron-3-super-120b-a12b:free",
  "openai/gpt-oss-120b:free",
];

function shouldRotateFreeModel(err: ResearchError, currentModel: string): boolean {
  if (!currentModel.endsWith(":free")) return false;
  return (
    err.statusCode === 429 ||
    err.kind === "provider_rate_limit" ||
    err.providerCode === "RATE_LIMITED" ||
    err.providerCode === "MODEL_UNAVAILABLE"
  );
}

export async function openrouterWithRetry(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk?: StreamCallback
): Promise<LLMResponse> {
  let lastError: ResearchError | null = null;

  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new ResearchError("Request cancelled", "research_cancelled", {
        provider: "openrouter",
        providerCode: "REQUEST_CANCELLED",
        model: options.model,
        retryable: false,
      });
    }

    if (attempt > 0 && options.onHttpAttempt) {
      const allowed = options.onHttpAttempt({
        model: options.model,
        provider: "openrouter",
        attempt,
      });
      if (!allowed) {
        throw (
          lastError ??
          new ResearchError("Model call budget exhausted during retry", "budget_exhausted", {
            provider: "openrouter",
            model: options.model,
            retryable: false,
          })
        );
      }
    }

    try {
      if (options.stream && onChunk) {
        return await openrouterStream(apiKey, options, onChunk);
      }
      return await openrouterComplete(apiKey, options);
    } catch (err) {
      lastError = normalizeThrownProviderError(err, "openrouter", options.model, options.signal);
      if (lastError.kind === "research_cancelled") throw lastError;

      // Rotate across free models only (never silently escalate to paid models)
      if (shouldRotateFreeModel(lastError, options.model) && lastError.providerCode !== "BILLING_REQUIRED") {
        if (lastError.retryAfterMs && lastError.retryAfterMs <= RETRY_CONFIG.maxDelayMs) {
          await sleepWithAbortSignal(Math.min(lastError.retryAfterMs, 1500), options.signal);
        }
        const alternates = FREE_MODEL_ROTATION.filter((m) => m !== options.model);
        let rotAttempt = 0;
        for (const alternateModel of alternates) {
          if (options.signal?.aborted) {
            throw new ResearchError("Request cancelled", "research_cancelled", {
              provider: "openrouter",
              providerCode: "REQUEST_CANCELLED",
              retryable: false,
            });
          }
          rotAttempt += 1;
          if (options.onHttpAttempt) {
            const allowed = options.onHttpAttempt({
              model: alternateModel,
              provider: "openrouter",
              attempt: rotAttempt,
            });
            if (!allowed) break;
          }
          try {
            const altOptions = { ...options, model: alternateModel };
            if (altOptions.stream && onChunk) {
              return await openrouterStream(apiKey, altOptions, onChunk);
            }
            return await openrouterComplete(apiKey, altOptions);
          } catch (altErr) {
            const altError = normalizeThrownProviderError(
              altErr,
              "openrouter",
              alternateModel,
              options.signal
            );
            if (altError.kind === "research_cancelled") throw altError;
            lastError = altError;
            if (!shouldRotateFreeModel(altError, alternateModel)) break;
          }
        }
        break;
      }

      if (!lastError.retryable || attempt === RETRY_CONFIG.maxRetries) break;

      const retryAfterMs = lastError.retryAfterMs ?? 0;
      const jitter = Math.floor(Math.random() * 250);
      const delay = Math.min(
        Math.max(retryAfterMs, RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt) + jitter),
        RETRY_CONFIG.maxDelayMs
      );
      await sleepWithAbortSignal(delay, options.signal);
    }
  }

  throw (
    lastError ??
    new ResearchError("OpenRouter: all retries exhausted", "provider_unavailable", {
      provider: "openrouter",
      providerCode: "PROVIDER_UNAVAILABLE",
      model: options.model,
    })
  );
}
