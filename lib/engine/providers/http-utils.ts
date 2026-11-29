import type { LLMMessage, LLMRequestOptions, LLMResponse, StreamCallback } from "../types";
import { findModel, getEngineEnvConfig } from "../config";
import { ResearchError, type ProviderErrorCode } from "../errors";

export function estimateTokensFromMessages(messages: LLMMessage[]): number {
  const chars = messages.reduce((sum, m) => sum + m.content.length + 12, 0);
  return Math.ceil(chars / 3.5);
}

export function estimateTokensFromText(text: string): number {
  return Math.ceil(text.length / 3.5);
}

export function computeModelCostUsd(
  modelId: string,
  promptTokens: number,
  completionTokens: number
): number | null {
  const model = findModel(modelId);
  if (
    !model ||
    model.cost_per_1m_input === null ||
    model.cost_per_1m_input === undefined ||
    model.cost_per_1m_output === null ||
    model.cost_per_1m_output === undefined
  ) {
    return null;
  }
  return (
    (promptTokens / 1_000_000) * model.cost_per_1m_input +
    (completionTokens / 1_000_000) * model.cost_per_1m_output
  );
}

export function clampModelMaxTokens(
  modelId: string,
  requestedMaxTokens: number,
  defaultCap: number
): number {
  const model = findModel(modelId);
  const cap = model?.max_output_tokens ?? defaultCap;
  return Math.max(64, Math.min(requestedMaxTokens, cap));
}

export function makeProviderSignal(timeoutMs?: number, externalSignal?: AbortSignal): AbortSignal {
  const effectiveTimeout = timeoutMs ?? getEngineEnvConfig().llmTimeoutMs;
  const timeoutSignal = AbortSignal.timeout(effectiveTimeout);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  return externalSignal;
}

export function parseRetryAfterMs(retryAfterHeader?: string | null): number | undefined {
  if (!retryAfterHeader) return undefined;
  const trimmed = retryAfterHeader.trim();
  if (/^\d+$/.test(trimmed)) {
    const sec = Number.parseInt(trimmed, 10);
    return Number.isFinite(sec) && sec >= 0 ? sec * 1000 : undefined;
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return undefined;
}

export async function readSafeErrorSnippet(res: Response): Promise<string> {
  try {
    const raw = await res.text();
    if (!raw) return "";
    try {
      const json = JSON.parse(raw) as {
        error?: { message?: string; metadata?: { raw?: string } } | string;
        message?: string;
      };
      if (typeof json.error === "string") return json.error.slice(0, 300);
      if (json.error && typeof json.error === "object") {
        const metaRaw = typeof json.error.metadata?.raw === "string" ? json.error.metadata.raw : "";
        const msg = typeof json.error.message === "string" ? json.error.message : "";
        if (metaRaw && (!msg || msg.toLowerCase() === "provider returned error")) {
          return metaRaw.slice(0, 300);
        }
        if (msg) return msg.slice(0, 300);
      }
      if (typeof json.message === "string") return json.message.slice(0, 300);
    } catch {
      // fall through to plain text
    }
    return raw.slice(0, 300);
  } catch {
    return "";
  }
}

export function classifyProviderHttpError(params: {
  provider: string;
  model: string;
  status: number;
  retryAfterHeader?: string | null;
  bodyText?: string;
}): ResearchError {
  const { provider, model, status, retryAfterHeader, bodyText = "" } = params;
  const lower = bodyText.toLowerCase();
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  const label =
    provider === "nvidia"
      ? "NVIDIA"
      : provider === "openrouter"
        ? "OpenRouter"
        : provider;

  if (status === 401 || status === 403) {
    return new ResearchError(`${label} API key invalid or unauthorized`, "provider_auth", {
      provider,
      providerCode: "INVALID_CREDENTIALS",
      model,
      statusCode: status,
      retryable: false,
    });
  }

  if (status === 402) {
    const isFreeQuota = lower.includes("free") && lower.includes("quota");
    const providerCode: ProviderErrorCode = isFreeQuota ? "QUOTA_EXHAUSTED" : "BILLING_REQUIRED";
    return new ResearchError(
      bodyText ? `${label}: ${bodyText}` : `${label} credits exhausted or billing required`,
      "provider_rate_limit",
      {
        provider,
        providerCode,
        model,
        statusCode: 402,
        retryable: false,
      }
    );
  }

  if (status === 429) {
    const isQuota =
      lower.includes("quota") ||
      lower.includes("daily limit") ||
      lower.includes("free-models-per-day");
    const providerCode: ProviderErrorCode = isQuota ? "QUOTA_EXHAUSTED" : "RATE_LIMITED";
    return new ResearchError(
      bodyText ? `${label} rate/quota limit: ${bodyText}` : `${label} rate limit exceeded`,
      "provider_rate_limit",
      {
        provider,
        providerCode,
        model,
        statusCode: 429,
        retryAfterMs,
        retryable: !isQuota,
        details: retryAfterMs !== undefined ? { retryAfterMs } : undefined,
      }
    );
  }

  if (status === 404 || lower.includes("model not found") || lower.includes("does not exist")) {
    return new ResearchError(`${label} model unavailable: ${model}`, "invalid_request", {
      provider,
      providerCode: "MODEL_UNAVAILABLE",
      model,
      statusCode: status,
      retryable: false,
    });
  }

  if (status === 400 || status === 422) {
    if (
      lower.includes("context length") ||
      lower.includes("maximum context") ||
      lower.includes("too many tokens") ||
      lower.includes("max_tokens")
    ) {
      return new ResearchError(`${label} context limit exceeded for ${model}`, "token_exceeded", {
        provider,
        providerCode: "CONTEXT_LIMIT_EXCEEDED",
        model,
        statusCode: status,
        retryable: false,
      });
    }
    if (lower.includes("not supported") || lower.includes("unsupported")) {
      return new ResearchError(`${label} model or parameter unsupported: ${model}`, "invalid_request", {
        provider,
        providerCode: "MODEL_NOT_SUPPORTED",
        model,
        statusCode: status,
        retryable: false,
      });
    }
    return new ResearchError(
      bodyText ? `${label} rejected request: ${bodyText}` : `${label} invalid request (${status})`,
      "invalid_request",
      {
        provider,
        providerCode: "INVALID_PROVIDER_RESPONSE",
        model,
        statusCode: status,
        retryable: false,
      }
    );
  }

  if (status >= 500) {
    return new ResearchError(`${label} API error: ${status}`, "provider_unavailable", {
      provider,
      providerCode: "PROVIDER_UNAVAILABLE",
      model,
      statusCode: status,
      retryAfterMs,
      retryable: true,
    });
  }

  return new ResearchError(`${label} unexpected HTTP ${status}`, "provider_unavailable", {
    provider,
    providerCode: "UNKNOWN_PROVIDER_ERROR",
    model,
    statusCode: status,
    retryable: false,
  });
}

export function normalizeThrownProviderError(
  err: unknown,
  provider: string,
  model: string,
  externalSignal?: AbortSignal
): ResearchError {
  if (externalSignal?.aborted) {
    return new ResearchError("Request cancelled", "research_cancelled", {
      provider,
      providerCode: "REQUEST_CANCELLED",
      model,
      retryable: false,
    });
  }
  if (err instanceof ResearchError) return err;
  if (err instanceof DOMException && err.name === "TimeoutError") {
    return new ResearchError(`${provider} request timed out`, "provider_timeout", {
      provider,
      providerCode: "REQUEST_TIMEOUT",
      model,
      retryable: true,
    });
  }
  if (err instanceof Error && err.name === "AbortError") {
    return new ResearchError(`${provider} request cancelled`, "research_cancelled", {
      provider,
      providerCode: "REQUEST_CANCELLED",
      model,
      retryable: false,
    });
  }
  if (err instanceof TypeError) {
    return new ResearchError(
      `Network error reaching ${provider}: ${err.message}`,
      "provider_unavailable",
      {
        provider,
        providerCode: "NETWORK_ERROR",
        model,
        retryable: true,
      }
    );
  }
  return new ResearchError(
    err instanceof Error ? err.message : String(err),
    "provider_unavailable",
    {
      provider,
      providerCode: "UNKNOWN_PROVIDER_ERROR",
      model,
      retryable: true,
    }
  );
}

export async function sleepWithAbortSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new ResearchError("Request cancelled", "research_cancelled", {
      providerCode: "REQUEST_CANCELLED",
      retryable: false,
    });
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(
        new ResearchError("Request cancelled", "research_cancelled", {
          providerCode: "REQUEST_CANCELLED",
          retryable: false,
        })
      );
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function consumeProviderSSEStream(params: {
  provider: string;
  options: LLMRequestOptions;
  res: Response;
  onChunk: StreamCallback;
  startedAt: number;
}): Promise<LLMResponse> {
  const { provider, options, res, onChunk, startedAt } = params;
  if (!res.body) {
    throw new ResearchError("No response body for stream", "provider_unavailable", {
      provider,
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let fullContent = "";
  let buffer = "";
  let sawDone = false;
  let resolvedModel = options.model;
  let reportedCostUsd: number | null = null;
  let reportedUsage: { prompt_tokens: number; completion_tokens: number; total_tokens: number } | null = null;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith("data:")) continue;

        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") {
          sawDone = true;
          onChunk("", true);
          break;
        }

        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(payload) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (typeof parsed.model === "string" && parsed.model.trim().length > 0) {
          resolvedModel = parsed.model.trim();
        }

        if (parsed.error) {
          const errObj = parsed.error as { message?: string; code?: number };
          const msg =
            typeof parsed.error === "string"
              ? parsed.error
              : errObj.message ?? "Provider stream error";
          throw classifyProviderHttpError({
            provider,
            model: resolvedModel,
            status: typeof errObj.code === "number" ? errObj.code : 502,
            bodyText: msg,
          });
        }

        const usage = parsed.usage as
          | { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; cost?: number }
          | undefined;
        if (usage && typeof usage.total_tokens === "number") {
          reportedUsage = {
            prompt_tokens: usage.prompt_tokens ?? 0,
            completion_tokens: usage.completion_tokens ?? 0,
            total_tokens: usage.total_tokens,
          };
          if (typeof usage.cost === "number") {
            reportedCostUsd = usage.cost;
          }
        }

        const choices = parsed.choices as Array<{ delta?: { content?: string } }> | undefined;
        const delta = choices?.[0]?.delta?.content ?? "";
        if (delta) {
          fullContent += delta;
          onChunk(delta, false);
        }
      }
      if (sawDone) break;
    }
  } finally {
    reader.releaseLock();
  }

  if (fullContent.trim().length === 0) {
    throw new ResearchError(
      sawDone
        ? `${provider} stream completed with empty text content`
        : `${provider} stream ended without output or completion marker`,
      sawDone ? "invalid_model_response" : "provider_unavailable",
      {
        provider,
        providerCode: sawDone ? "INVALID_PROVIDER_RESPONSE" : "STREAM_INTERRUPTED",
        model: resolvedModel,
        retryable: true,
      }
    );
  }

  if (!sawDone) {
    onChunk("", true);
  }

  const promptTokens = reportedUsage
    ? reportedUsage.prompt_tokens
    : estimateTokensFromMessages(options.messages);
  const completionTokens = reportedUsage
    ? reportedUsage.completion_tokens
    : estimateTokensFromText(fullContent);

  return {
    content: fullContent,
    model_used: resolvedModel,
    provider,
    durationMs: Date.now() - startedAt,
    estimatedCostUsd: reportedCostUsd ?? computeModelCostUsd(resolvedModel, promptTokens, completionTokens),
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: reportedUsage
        ? reportedUsage.total_tokens
        : promptTokens + completionTokens,
      estimated: !reportedUsage,
    },
  };
}
