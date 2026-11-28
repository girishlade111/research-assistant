import type {
  LLMResponse,
  LLMRequestOptions,
  StreamCallback,
} from "../types";
import { OPENROUTER_BASE_URL, RETRY_CONFIG } from "../config";
import { ResearchError } from "../errors";

function buildHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Authorization: `Bearer ${apiKey}`,
    "HTTP-Referer": process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    "X-Title": "ResAgent",
  };
}

function buildBody(options: LLMRequestOptions) {
  return {
    model: options.model,
    messages: options.messages,
    max_tokens: options.maxTokens,
    temperature: options.temperature,
    stream: options.stream ?? false,
    ...(options.jsonMode ? { response_format: { type: "json_object" } } : {}),
  };
}

function handleErrorStatus(status: number): ResearchError {
  if (status === 429) {
    return new ResearchError("OpenRouter rate limit exceeded", "rate_limit", {
      provider: "openrouter",
      statusCode: 429,
    });
  }
  if (status === 401 || status === 403) {
    return new ResearchError("OpenRouter API key invalid", "auth", {
      provider: "openrouter",
      statusCode: status,
    });
  }
  if (status === 402) {
    return new ResearchError("OpenRouter credits exhausted", "rate_limit", {
      provider: "openrouter",
      statusCode: 402,
    });
  }
  return new ResearchError(`OpenRouter API error: ${status}`, "provider_down", {
    provider: "openrouter",
    statusCode: status,
  });
}

const DEFAULT_TIMEOUT_MS = 90_000;

function makeSignal(timeoutMs?: number, externalSignal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs ?? DEFAULT_TIMEOUT_MS);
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
  const res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: false })),
    signal: makeSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) throw handleErrorStatus(res.status);

  const data = await res.json();
  if (data.error) {
    throw new ResearchError(
      `OpenRouter: ${data.error.message ?? data.error}`,
      "provider_down",
      { provider: "openrouter" }
    );
  }

  const choice = data.choices?.[0];

  return {
    content: choice?.message?.content ?? "",
    model_used: data.model ?? options.model,
    provider: "openrouter",
    usage: {
      prompt_tokens: data.usage?.prompt_tokens ?? 0,
      completion_tokens: data.usage?.completion_tokens ?? 0,
      total_tokens: data.usage?.total_tokens ?? 0,
    },
  };
}

export async function openrouterStream(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk: StreamCallback
): Promise<LLMResponse> {
  const res = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: "POST",
    headers: buildHeaders(apiKey),
    body: JSON.stringify(buildBody({ ...options, stream: true })),
    signal: makeSignal(options.timeoutMs ?? 90_000, options.signal),
  });

  if (!res.ok) throw handleErrorStatus(res.status);
  if (!res.body) {
    throw new ResearchError("No response body for stream", "network", { provider: "openrouter" });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let fullContent = "";
  let buffer = "";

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

  return {
    content: fullContent,
    model_used: options.model,
    provider: "openrouter",
    usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
  };
}

const FREE_MODEL_ROTATION = [
  "z-ai/glm-4.5-air:free",
  "google/gemma-4-31b-it:free",
  "minimax/minimax-m2.5:free",
  "nvidia/nemotron-3-super-120b-a12b:free",
  "openai/gpt-oss-120b:free",
];

export async function openrouterWithRetry(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk?: StreamCallback
): Promise<LLMResponse> {
  let lastError: ResearchError | null = null;

  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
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
          : new ResearchError(String(err), "unknown", { provider: "openrouter" });

      if (lastError.statusCode === 429 || lastError.kind === "rate_limit") {
        const alternates = FREE_MODEL_ROTATION.filter((m) => m !== options.model);
        for (const alternateModel of alternates) {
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
                : new ResearchError(String(altErr), "unknown", { provider: "openrouter" });
            lastError = altError;
            if (altError.statusCode !== 429 && altError.kind !== "rate_limit") break;
          }
        }
        break;
      }

      if (!lastError.retryable || attempt === RETRY_CONFIG.maxRetries) break;

      const delay = Math.min(
        RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt),
        RETRY_CONFIG.maxDelayMs
      );
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  throw lastError ?? new ResearchError("OpenRouter: all retries exhausted", "unknown", { provider: "openrouter" });
}
