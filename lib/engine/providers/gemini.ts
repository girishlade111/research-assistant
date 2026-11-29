import type { CatalogModelRecord } from "../../core/contracts";
import type {
  LLMRequestOptions,
  LLMResponse,
  NormalizedToolCall,
  StreamCallback,
} from "../types";
import { RETRY_CONFIG } from "../config";
import { ResearchError } from "../errors";
import {
  clampModelMaxTokens,
  classifyProviderHttpError,
  estimateTokensFromMessages,
  estimateTokensFromText,
  makeProviderSignal,
  normalizeThrownProviderError,
  readSafeErrorSnippet,
  sleepWithAbortSignal,
} from "./http-utils";

const GEMINI_DEFAULT_BASE_URL = "https://generativelanguage.googleapis.com/v1beta";

function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const match = url.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function buildGeminiBody(options: LLMRequestOptions): Record<string, unknown> {
  const systemTexts: string[] = [];
  const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];

  for (const msg of options.messages) {
    if (msg.role === "system") {
      if (msg.content.trim()) systemTexts.push(msg.content.trim());
      continue;
    }

    if (msg.role === "tool") {
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: msg.toolName || msg.toolCallId || "tool",
              response: { output: msg.content },
            },
          },
        ],
      });
      continue;
    }

    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      const parts: Array<Record<string, unknown>> = [];
      if (msg.content.trim()) {
        parts.push({ text: msg.content });
      }
      for (const tc of msg.toolCalls) {
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.arguments ?? {},
          },
        });
      }
      contents.push({ role: "model", parts });
      continue;
    }

    const role: "user" | "model" = msg.role === "assistant" ? "model" : "user";
    if (!msg.parts || msg.parts.length === 0) {
      contents.push({ role, parts: [{ text: msg.content }] });
      continue;
    }

    const parts: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "text") {
        parts.push({ text: part.text });
      } else if (part.type === "image_url") {
        const inline = parseDataUrl(part.image_url.url);
        if (inline) {
          parts.push({
            inlineData: {
              mimeType: inline.mimeType,
              data: inline.data,
            },
          });
        }
      } else if (part.type === "audio") {
        parts.push({
          inlineData: {
            mimeType: part.mimeType,
            data: part.data,
          },
        });
      }
    }
    contents.push({ role, parts: parts.length > 0 ? parts : [{ text: msg.content }] });
  }

  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: clampModelMaxTokens(options.model, options.maxTokens, 8192),
    temperature: options.temperature,
  };
  if (typeof options.topP === "number") {
    generationConfig.topP = options.topP;
  }
  if (options.jsonMode) {
    generationConfig.responseMimeType = "application/json";
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig,
  };
  if (systemTexts.length > 0) {
    body.systemInstruction = { parts: [{ text: systemTexts.join("\n\n") }] };
  }
  if (options.tools && options.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: options.tools.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: tool.inputSchema,
        })),
      },
    ];
  }

  return body;
}

function normalizeGeminiModelPath(model: string): string {
  const clean = model.replace(/^models\//, "");
  return encodeURIComponent(clean);
}

export async function geminiComplete(
  apiKey: string,
  options: LLMRequestOptions,
  baseUrl: string = GEMINI_DEFAULT_BASE_URL
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const modelPath = normalizeGeminiModelPath(options.model);
  const res = await fetcher(`${baseUrl.replace(/\/+$/, "")}/models/${modelPath}:generateContent`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    redirect: "error",
    body: JSON.stringify(buildGeminiBody(options)),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "gemini",
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }

  const data = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          text?: string;
          functionCall?: { name?: string; args?: Record<string, unknown> };
        }>;
      };
    }>;
    usageMetadata?: {
      promptTokenCount?: number;
      candidatesTokenCount?: number;
      thoughtsTokenCount?: number;
      cachedContentTokenCount?: number;
      totalTokenCount?: number;
    };
  };

  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const textContent = parts
    .filter((p) => typeof p.text === "string")
    .map((p) => p.text!)
    .join("")
    .trim();

  const toolCalls: NormalizedToolCall[] = parts
    .filter((p) => p.functionCall && typeof p.functionCall.name === "string")
    .map((p, idx) => ({
      id: `gemini_call_${idx + 1}`,
      name: p.functionCall!.name!,
      arguments: p.functionCall!.args ?? {},
    }));

  if (!textContent && toolCalls.length === 0) {
    throw new ResearchError("Gemini returned empty content", "invalid_model_response", {
      provider: "gemini",
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const meta = data.usageMetadata;
  const hasUsage =
    typeof meta?.promptTokenCount === "number" &&
    typeof meta?.candidatesTokenCount === "number";
  const promptTokens = hasUsage
    ? meta!.promptTokenCount!
    : estimateTokensFromMessages(options.messages);
  const completionTokens = hasUsage
    ? meta!.candidatesTokenCount!
    : estimateTokensFromText(textContent);

  return {
    content: textContent,
    model_used: options.model,
    requested_model: options.model,
    provider: "gemini",
    durationMs: Date.now() - started,
    estimatedCostUsd: null,
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      reasoning_tokens: meta?.thoughtsTokenCount,
      cached_tokens: meta?.cachedContentTokenCount,
      total_tokens: meta?.totalTokenCount ?? promptTokens + completionTokens,
      estimated: !hasUsage,
    },
  };
}

export async function geminiStream(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk: StreamCallback,
  baseUrl: string = GEMINI_DEFAULT_BASE_URL
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const modelPath = normalizeGeminiModelPath(options.model);
  const res = await fetcher(
    `${baseUrl.replace(/\/+$/, "")}/models/${modelPath}:streamGenerateContent?alt=sse`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      redirect: "error",
      body: JSON.stringify(buildGeminiBody(options)),
      signal: makeProviderSignal(options.timeoutMs, options.signal),
    }
  );

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "gemini",
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }
  if (!res.body) {
    throw new ResearchError("No response body for Gemini stream", "provider_unavailable", {
      provider: "gemini",
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullContent = "";
  let promptTokens: number | undefined;
  let completionTokens: number | undefined;
  let reasoningTokens: number | undefined;
  let totalTokens: number | undefined;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        let chunk: Record<string, unknown>;
        try {
          chunk = JSON.parse(payload) as Record<string, unknown>;
        } catch {
          continue;
        }
        const candidates = chunk.candidates as
          | Array<{ content?: { parts?: Array<{ text?: string }> } }>
          | undefined;
        const deltaText = (candidates?.[0]?.content?.parts ?? [])
          .filter((p) => typeof p.text === "string")
          .map((p) => p.text!)
          .join("");
        if (deltaText) {
          fullContent += deltaText;
          onChunk(deltaText, false);
        }
        const meta = chunk.usageMetadata as
          | {
              promptTokenCount?: number;
              candidatesTokenCount?: number;
              thoughtsTokenCount?: number;
              totalTokenCount?: number;
            }
          | undefined;
        if (meta) {
          if (typeof meta.promptTokenCount === "number") promptTokens = meta.promptTokenCount;
          if (typeof meta.candidatesTokenCount === "number") completionTokens = meta.candidatesTokenCount;
          if (typeof meta.thoughtsTokenCount === "number") reasoningTokens = meta.thoughtsTokenCount;
          if (typeof meta.totalTokenCount === "number") totalTokens = meta.totalTokenCount;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!fullContent.trim()) {
    throw new ResearchError("Gemini stream ended with empty content", "provider_unavailable", {
      provider: "gemini",
      providerCode: "STREAM_INTERRUPTED",
      model: options.model,
      retryable: true,
    });
  }

  onChunk("", true);
  const finalIn = promptTokens ?? estimateTokensFromMessages(options.messages);
  const finalOut = completionTokens ?? estimateTokensFromText(fullContent);

  return {
    content: fullContent,
    model_used: options.model,
    requested_model: options.model,
    provider: "gemini",
    durationMs: Date.now() - started,
    estimatedCostUsd: null,
    usage: {
      prompt_tokens: finalIn,
      completion_tokens: finalOut,
      reasoning_tokens: reasoningTokens,
      total_tokens: totalTokens ?? finalIn + finalOut,
      estimated: promptTokens === undefined || completionTokens === undefined,
    },
  };
}

export async function geminiWithRetry(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk?: StreamCallback,
  baseUrl?: string
): Promise<LLMResponse> {
  let lastError: ResearchError | null = null;
  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    try {
      if (options.stream && onChunk) {
        return await geminiStream(apiKey, options, onChunk, baseUrl);
      }
      return await geminiComplete(apiKey, options, baseUrl);
    } catch (err) {
      lastError = normalizeThrownProviderError(err, "gemini", options.model, options.signal);
      if (!lastError.retryable || attempt === RETRY_CONFIG.maxRetries) throw lastError;
      await sleepWithAbortSignal(RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt), options.signal);
    }
  }
  throw lastError ?? new ResearchError("Gemini request failed", "provider_unavailable");
}

export async function discoverGeminiModels(
  apiKey: string,
  baseUrl: string = GEMINI_DEFAULT_BASE_URL,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch
): Promise<CatalogModelRecord[]> {
  const res = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/models`, {
    method: "GET",
    headers: { "x-goog-api-key": apiKey },
    redirect: "error",
    signal: makeProviderSignal(12_000, signal),
  });
  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "gemini",
      model: "catalog",
      status: res.status,
      bodyText,
    });
  }
  const json = (await res.json()) as {
    models?: Array<{
      name?: string;
      displayName?: string;
      description?: string;
      inputTokenLimit?: number;
      outputTokenLimit?: number;
      supportedGenerationMethods?: string[];
    }>;
  };
  const now = new Date().toISOString();
  return (Array.isArray(json.models) ? json.models : [])
    .filter(
      (m) =>
        typeof m.name === "string" &&
        (!m.supportedGenerationMethods ||
          m.supportedGenerationMethods.includes("generateContent"))
    )
    .map((m) => {
      const id = m.name!.replace(/^models\//, "");
      return {
        id,
        provider: "gemini",
        displayName: m.displayName?.trim() || id,
        description: m.description?.trim() || undefined,
        category: id.includes("flash") ? "fast" : "balanced",
        contextWindow: typeof m.inputTokenLimit === "number" ? m.inputTokenLimit : null,
        maxOutputTokens: typeof m.outputTokenLimit === "number" ? m.outputTokenLimit : null,
        inputModalities: ["text", "image", "audio"],
        outputModalities: ["text"],
        streaming: "SUPPORTED",
        reasoning: "UNKNOWN",
        toolCalling: "SUPPORTED",
        structuredOutput: "SUPPORTED",
        vision: "SUPPORTED",
        audio: "SUPPORTED",
        video: "UNKNOWN",
        embeddings: "UNSUPPORTED",
        pricing: {
          inputPer1MUsd: null,
          outputPer1MUsd: null,
          tier: "unknown",
          currency: "UNKNOWN",
        },
        isFreeVerified: false,
        availability: "available",
        metadataSource: "provider_api",
        lastUpdatedAt: now,
      };
    });
}
