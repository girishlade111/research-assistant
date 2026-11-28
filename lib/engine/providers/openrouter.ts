import type {
  LLMMessage,
  LLMRequestOptions,
  LLMResponse,
  StreamCallback,
} from "../types";
import { OPENROUTER_BASE_URL, RETRY_CONFIG, findModel, getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    "X-Title": "ResAgent",
  };
}

function estimateTokensFromMessages(messages: LLMMessage[]): number {
  const chars = messages.reduce((sum, m) => sum + m.content.length + 12, 0);
  return Math.ceil(chars / 3.5);
}

function estimateTokensFromText(text: string): number {
  return Math.ceil(text.length / 3.5);
}

function computeCostUsd(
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

function clampMaxTokens(modelId: string, requestedMaxTokens: number): number {
  const model = findModel(modelId);
  const cap = model?.max_output_tokens ?? 4096;
  return Math.max(64, Math.min(requestedMaxTokens, cap));
}

function buildBody(options: LLMRequestOptions) {
  const model = findModel(options.model);
  const supportsJson = model?.supports_json_mode ?? false;
  return {
    model: options.model,
    messages: options.messages,
    max_tokens: clampMaxTokens(options.model, options.maxTokens),
    temperature: options.temperature,
    stream: options.stream ?? false,
    ...(options.jsonMode && supportsJson ? { response_format: { type: "json_object" } } : {}),
  };
}

function handleErrorStatus(status: number, retryAfterHeader?: string | null): ResearchError {
  if (status === 429) {
    const retryAfterSec = retryAfterHeader ? Number.parseInt(retryAfterHeader, 10) : NaN;
    return new ResearchError("OpenRouter rate limit exceeded", "provider_rate_limit", {
      provider: "openrouter",
      statusCode: 429,
      details: Number.isFinite(retryAfterSec) ? { retryAfterMs: retryAfterSec * 1000 } : undefined,
    });
  }
  if (status === 401 || status === 403) {
    return new ResearchError("OpenRouter API key invalid", "provider_auth", {
      provider: "openrouter",
      statusCode: status,
      retryable: false,
    });
  }
  if (status === 402) {
    return new ResearchError("OpenRouter credits exhausted", "provider_rate_limit", {
      provider: "openrouter",
      statusCode: 402,
      retryable: false,
    });
  }
  return new ResearchError(`OpenRouter API error: ${status}`, "provider_unavailable", {
    provider: "openrouter",
    statusCode: status,
  });
}

function makeSignal(timeoutMs?: number, externalSignal?: AbortSignal): AbortSignal {
  const effectiveTimeout = timeoutMs ?? getEngineEnvConfig().llmTimeoutMs;
  const timeoutSignal = AbortSignal.timeout(effectiveTimeout);
  if (!externalSignal) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeoutSignal, externalSignal]);
  }
  return externalSignal;
}

export async function openrouterComplete(
  apiKey: string,
  options: LLMRequestOptions
): Promise<LLMResponse> {
  const started = Date.now();
  const res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: false })),
    signal: makeSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) throw handleErrorStatus(res.status, res.headers.get("retry-after"));

  const data = await res.json();
  if (data.error) {
    throw new ResearchError(
      `OpenRouter: ${data.error.message ?? data.error}`,
      "provider_unavailable",
      { provider: "openrouter" }
    );
  }

  const choice = data.choices?.[0];
  const content: string = choice?.message?.content ?? "";
  const hasUsage =
    typeof data.usage?.prompt_tokens === "number" &&
    typeof data.usage?.completion_tokens === "number";

  const promptTokens = hasUsage
    ? data.usage.prompt_tokens
    : estimateTokensFromMessages(options.messages);
  const completionTokens = hasUsage
    ? data.usage.completion_tokens
    : estimateTokensFromText(content);

  return {
    content,
    model_used: data.model ?? options.model,
    provider: "openrouter",
    durationMs: Date.now() - started,
    estimatedCostUsd: computeCostUsd(options.model, promptTokens, completionTokens),
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: hasUsage
        ? (data.usage.total_tokens ?? promptTokens + completionTokens)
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
  const res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: true })),
    signal: makeSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) throw handleErrorStatus(res.status, res.headers.get("retry-after"));
  if (!res.body) {
    throw new ResearchError("No response body for stream", "provider_unavailable", {
      provider: "openrouter",
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let fullContent = "";
  let buffer = "";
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
          onChunk("", true);
          break;
        }

        try {
          const parsed = JSON.parse(payload);
          if (parsed.usage && typeof parsed.usage.total_tokens === "number") {
            reportedUsage = parsed.usage;
          }
          const delta = parsed.choices?.[0]?.delta?.content ?? "";
          if (delta) {
            fullContent += delta;
            onChunk(delta, false);
          }
        } catch {
          // skip partial JSON chunk
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  const promptTokens = reportedUsage
    ? reportedUsage.prompt_tokens
    : estimateTokensFromMessages(options.messages);
  const completionTokens = reportedUsage
    ? reportedUsage.completion_tokens
    : estimateTokensFromText(fullContent);

  return {
    content: fullContent,
    model_used: options.model,
    provider: "openrouter",
    durationMs: Date.now() - started,
    estimatedCostUsd: computeCostUsd(options.model, promptTokens, completionTokens),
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

const FREE_MODEL_ROTATION = [
  "z-ai/glm-4.5-air:free",
  "google/gemma-4-31b-it:free",
  "minimax/minimax-m2.5:free",
  "nvidia/nemotron-3-super-120b-a12b:free",
  "openai/gpt-oss-120b:free",
];

async function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new ResearchError("Request cancelled", "research_cancelled", { retryable: false });
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new ResearchError("Request cancelled", "research_cancelled", { retryable: false }));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function openrouterWithRetry(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk?: StreamCallback
): Promise<LLMResponse> {
  let lastError: ResearchError | null = null;

  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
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
      if (options.signal?.aborted) throw err;
      lastError =
        err instanceof ResearchError
          ? err
          : err instanceof DOMException && err.name === "TimeoutError"
            ? new ResearchError("OpenRouter request timed out", "provider_timeout", {
                provider: "openrouter",
              })
            : new ResearchError(String(err), "provider_unavailable", { provider: "openrouter" });

      if (lastError.statusCode === 429 || lastError.kind === "provider_rate_limit") {
        const alternates = FREE_MODEL_ROTATION.filter((m) => m !== options.model);
        let rotAttempt = 0;
        for (const alternateModel of alternates) {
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
            if (options.signal?.aborted) throw altErr;
            const altError =
              altErr instanceof ResearchError
                ? altErr
                : new ResearchError(String(altErr), "provider_unavailable", {
                    provider: "openrouter",
                  });
            lastError = altError;
            if (altError.statusCode !== 429 && altError.kind !== "provider_rate_limit") break;
          }
        }
        break;
      }

      if (!lastError.retryable || attempt === RETRY_CONFIG.maxRetries) break;

      const jitter = Math.floor(Math.random() * 250);
      const delay = Math.min(
        RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt) + jitter,
        RETRY_CONFIG.maxDelayMs
      );
      await sleepWithSignal(delay, options.signal);
    }
  }

  throw (
    lastError ??
    new ResearchError("OpenRouter: all retries exhausted", "provider_unavailable", {
      provider: "openrouter",
    })
  );
}
