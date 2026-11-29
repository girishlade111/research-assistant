import type { LLMRequestOptions, LLMResponse, StreamCallback } from "../types";
import { NVIDIA_BASE_URL, RETRY_CONFIG } from "../config";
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
  };
}

function buildBody(options: LLMRequestOptions) {
  return {
    model: options.model,
    messages: options.messages,
    max_tokens: clampModelMaxTokens(options.model, options.maxTokens, 8192),
    temperature: options.temperature,
    stream: options.stream ?? false,
    top_p: 0.7,
    frequency_penalty: 0,
    presence_penalty: 0,
  };
}

export async function nvidiaComplete(
  apiKey: string,
  options: LLMRequestOptions
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const res = await fetcher(`${NVIDIA_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: false })),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "nvidia",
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
    throw new ResearchError("Invalid JSON response from NVIDIA", "invalid_model_response", {
      provider: "nvidia",
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  if (data.error) {
    const errObj = data.error as { message?: string; code?: number };
    throw classifyProviderHttpError({
      provider: "nvidia",
      model: options.model,
      status: typeof errObj.code === "number" ? errObj.code : 502,
      bodyText: typeof data.error === "string" ? data.error : errObj.message ?? "NVIDIA error",
    });
  }

  const choices = data.choices as Array<{ message?: { content?: string } }> | undefined;
  if (!Array.isArray(choices) || choices.length === 0) {
    throw new ResearchError("NVIDIA response missing choices", "invalid_model_response", {
      provider: "nvidia",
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
    provider: "nvidia",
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

export async function nvidiaStream(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk: StreamCallback
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const res = await fetcher(`${NVIDIA_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: true })),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "nvidia",
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }

  return consumeProviderSSEStream({
    provider: "nvidia",
    options,
    res,
    onChunk,
    startedAt: started,
  });
}

export async function nvidiaWithRetry(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk?: StreamCallback
): Promise<LLMResponse> {
  let lastError: ResearchError | null = null;

  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    if (options.signal?.aborted) {
      throw new ResearchError("Request cancelled", "research_cancelled", {
        provider: "nvidia",
        providerCode: "REQUEST_CANCELLED",
        model: options.model,
        retryable: false,
      });
    }

    if (attempt > 0 && options.onHttpAttempt) {
      const allowed = options.onHttpAttempt({
        model: options.model,
        provider: "nvidia",
        attempt,
      });
      if (!allowed) {
        throw (
          lastError ??
          new ResearchError("Model call budget exhausted during retry", "budget_exhausted", {
            provider: "nvidia",
            model: options.model,
            retryable: false,
          })
        );
      }
    }

    try {
      if (options.stream && onChunk) {
        return await nvidiaStream(apiKey, options, onChunk);
      }
      return await nvidiaComplete(apiKey, options);
    } catch (err) {
      lastError = normalizeThrownProviderError(err, "nvidia", options.model, options.signal);
      if (lastError.kind === "research_cancelled") throw lastError;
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
    new ResearchError("NVIDIA: all retries exhausted", "provider_unavailable", {
      provider: "nvidia",
      providerCode: "PROVIDER_UNAVAILABLE",
      model: options.model,
    })
  );
}
