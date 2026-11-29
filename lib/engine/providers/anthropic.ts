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

const ANTHROPIC_DEFAULT_BASE_URL = "https://api.anthropic.com/v1";
const ANTHROPIC_VERSION = "2023-06-01";

function parseDataUrl(url: string): { mediaType: string; data: string } | null {
  const match = url.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  return { mediaType: match[1], data: match[2] };
}

function buildAnthropicBody(options: LLMRequestOptions, stream: boolean): Record<string, unknown> {
  const systemParts: string[] = [];
  const messages: Array<{ role: "user" | "assistant"; content: unknown }> = [];

  for (const msg of options.messages) {
    if (msg.role === "system") {
      if (msg.content.trim()) systemParts.push(msg.content.trim());
      continue;
    }

    if (msg.role === "tool") {
      messages.push({
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: msg.toolCallId || "call_1",
            content: msg.content,
          },
        ],
      });
      continue;
    }

    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      const blocks: Array<Record<string, unknown>> = [];
      if (msg.content.trim()) {
        blocks.push({ type: "text", text: msg.content });
      }
      for (const tc of msg.toolCalls) {
        blocks.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.arguments ?? {},
        });
      }
      messages.push({ role: "assistant", content: blocks });
      continue;
    }

    const role: "user" | "assistant" = msg.role === "assistant" ? "assistant" : "user";
    if (!msg.parts || msg.parts.length === 0) {
      messages.push({ role, content: msg.content });
      continue;
    }

    const blocks: Array<Record<string, unknown>> = [];
    for (const part of msg.parts) {
      if (part.type === "text") {
        blocks.push({ type: "text", text: part.text });
      } else if (part.type === "image_url") {
        const inline = parseDataUrl(part.image_url.url);
        if (inline) {
          blocks.push({
            type: "image",
            source: {
              type: "base64",
              media_type: inline.mediaType,
              data: inline.data,
            },
          });
        } else if (part.image_url.url.startsWith("https://")) {
          blocks.push({
            type: "image",
            source: {
              type: "url",
              url: part.image_url.url,
            },
          });
        }
      }
    }
    messages.push({ role, content: blocks.length > 0 ? blocks : msg.content });
  }

  const maxTokens = clampModelMaxTokens(options.model, options.maxTokens, 4096);
  const body: Record<string, unknown> = {
    model: options.model,
    max_tokens: maxTokens,
    messages,
    stream,
  };

  if (systemParts.length > 0) {
    body.system = systemParts.join("\n\n");
  }
  if (typeof options.temperature === "number") {
    body.temperature = Math.min(1, Math.max(0, options.temperature));
  }
  if (typeof options.topP === "number") {
    body.top_p = options.topP;
  }
  if (options.tools && options.tools.length > 0) {
    body.tools = options.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      input_schema: tool.inputSchema,
    }));
  }

  return body;
}

function buildAnthropicHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-api-key": apiKey,
    "anthropic-version": ANTHROPIC_VERSION,
  };
}

export async function anthropicComplete(
  apiKey: string,
  options: LLMRequestOptions,
  baseUrl: string = ANTHROPIC_DEFAULT_BASE_URL
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const res = await fetcher(`${baseUrl.replace(/\/+$/, "")}/messages`, {
    method: "POST",
    headers: buildAnthropicHeaders(apiKey),
    redirect: "error",
    body: JSON.stringify(buildAnthropicBody(options, false)),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "anthropic",
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }

  const data = (await res.json()) as {
    model?: string;
    content?: Array<{ type?: string; text?: string; id?: string; name?: string; input?: unknown }>;
    usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number };
  };

  const blocks = Array.isArray(data.content) ? data.content : [];
  const textContent = blocks
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text!)
    .join("")
    .trim();

  const toolCalls: NormalizedToolCall[] = blocks
    .filter((b) => b.type === "tool_use" && typeof b.name === "string")
    .map((b, idx) => ({
      id: b.id || `tool_${idx + 1}`,
      name: b.name!,
      arguments:
        b.input && typeof b.input === "object" && !Array.isArray(b.input)
          ? (b.input as Record<string, unknown>)
          : {},
    }));

  if (!textContent && toolCalls.length === 0) {
    throw new ResearchError("Anthropic returned empty content", "invalid_model_response", {
      provider: "anthropic",
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const hasUsage =
    typeof data.usage?.input_tokens === "number" &&
    typeof data.usage?.output_tokens === "number";
  const promptTokens = hasUsage
    ? data.usage!.input_tokens!
    : estimateTokensFromMessages(options.messages);
  const completionTokens = hasUsage
    ? data.usage!.output_tokens!
    : estimateTokensFromText(textContent);

  return {
    content: textContent,
    model_used: data.model || options.model,
    requested_model: options.model,
    provider: "anthropic",
    durationMs: Date.now() - started,
    estimatedCostUsd: null,
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      cached_tokens: data.usage?.cache_read_input_tokens,
      total_tokens: promptTokens + completionTokens,
      estimated: !hasUsage,
    },
  };
}

export async function anthropicStream(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk: StreamCallback,
  baseUrl: string = ANTHROPIC_DEFAULT_BASE_URL
): Promise<LLMResponse> {
  const started = Date.now();
  const fetcher = options.fetchFn ?? fetch;
  const res = await fetcher(`${baseUrl.replace(/\/+$/, "")}/messages`, {
    method: "POST",
    headers: buildAnthropicHeaders(apiKey),
    redirect: "error",
    body: JSON.stringify(buildAnthropicBody(options, true)),
    signal: makeProviderSignal(options.timeoutMs, options.signal),
  });

  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "anthropic",
      model: options.model,
      status: res.status,
      retryAfterHeader: res.headers.get("retry-after"),
      bodyText,
    });
  }
  if (!res.body) {
    throw new ResearchError("No response body for Anthropic stream", "provider_unavailable", {
      provider: "anthropic",
      providerCode: "INVALID_PROVIDER_RESPONSE",
      model: options.model,
    });
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullContent = "";
  let resolvedModel = options.model;
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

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
        if (!payload) continue;
        let evt: Record<string, unknown>;
        try {
          evt = JSON.parse(payload) as Record<string, unknown>;
        } catch {
          continue;
        }
        const evtType = String(evt.type ?? "");
        if (evtType === "message_start") {
          const msg = evt.message as { model?: string; usage?: { input_tokens?: number } } | undefined;
          if (msg?.model) resolvedModel = msg.model;
          if (typeof msg?.usage?.input_tokens === "number") inputTokens = msg.usage.input_tokens;
        } else if (evtType === "content_block_delta") {
          const delta = evt.delta as { type?: string; text?: string } | undefined;
          if (delta?.type === "text_delta" && typeof delta.text === "string" && delta.text) {
            fullContent += delta.text;
            onChunk(delta.text, false);
          }
        } else if (evtType === "message_delta") {
          const usage = evt.usage as { output_tokens?: number } | undefined;
          if (typeof usage?.output_tokens === "number") outputTokens = usage.output_tokens;
        } else if (evtType === "error") {
          const errObj = evt.error as { message?: string } | undefined;
          throw classifyProviderHttpError({
            provider: "anthropic",
            model: resolvedModel,
            status: 502,
            bodyText: errObj?.message ?? "Anthropic stream error",
          });
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (!fullContent.trim()) {
    throw new ResearchError("Anthropic stream ended with empty content", "provider_unavailable", {
      provider: "anthropic",
      providerCode: "STREAM_INTERRUPTED",
      model: resolvedModel,
      retryable: true,
    });
  }

  onChunk("", true);
  const promptTokens = inputTokens ?? estimateTokensFromMessages(options.messages);
  const completionTokens = outputTokens ?? estimateTokensFromText(fullContent);

  return {
    content: fullContent,
    model_used: resolvedModel,
    requested_model: options.model,
    provider: "anthropic",
    durationMs: Date.now() - started,
    estimatedCostUsd: null,
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      estimated: inputTokens === undefined || outputTokens === undefined,
    },
  };
}

export async function anthropicWithRetry(
  apiKey: string,
  options: LLMRequestOptions,
  onChunk?: StreamCallback,
  baseUrl?: string
): Promise<LLMResponse> {
  let lastError: ResearchError | null = null;
  for (let attempt = 0; attempt <= RETRY_CONFIG.maxRetries; attempt++) {
    try {
      if (options.stream && onChunk) {
        return await anthropicStream(apiKey, options, onChunk, baseUrl);
      }
      return await anthropicComplete(apiKey, options, baseUrl);
    } catch (err) {
      lastError = normalizeThrownProviderError(err, "anthropic", options.model, options.signal);
      if (!lastError.retryable || attempt === RETRY_CONFIG.maxRetries) throw lastError;
      await sleepWithAbortSignal(RETRY_CONFIG.baseDelayMs * Math.pow(2, attempt), options.signal);
    }
  }
  throw lastError ?? new ResearchError("Anthropic request failed", "provider_unavailable");
}

export async function discoverAnthropicModels(
  apiKey: string,
  baseUrl: string = ANTHROPIC_DEFAULT_BASE_URL,
  signal?: AbortSignal,
  fetchFn: typeof fetch = fetch
): Promise<CatalogModelRecord[]> {
  const res = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/models`, {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    redirect: "error",
    signal: makeProviderSignal(12_000, signal),
  });
  if (!res.ok) {
    const bodyText = await readSafeErrorSnippet(res);
    throw classifyProviderHttpError({
      provider: "anthropic",
      model: "catalog",
      status: res.status,
      bodyText,
    });
  }
  const json = (await res.json()) as {
    data?: Array<{ id?: string; display_name?: string; created_at?: string }>;
  };
  const now = new Date().toISOString();
  return (Array.isArray(json.data) ? json.data : [])
    .filter((m) => typeof m.id === "string" && m.id.trim().length > 0)
    .map((m) => ({
      id: m.id!.trim(),
      provider: "anthropic",
      displayName: m.display_name?.trim() || m.id!.trim(),
      category: "balanced",
      contextWindow: null,
      maxOutputTokens: null,
      inputModalities: ["text", "image"],
      outputModalities: ["text"],
      streaming: "SUPPORTED",
      reasoning: "UNKNOWN",
      toolCalling: "SUPPORTED",
      structuredOutput: "UNSUPPORTED",
      vision: "SUPPORTED",
      audio: "UNSUPPORTED",
      video: "UNSUPPORTED",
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
    }));
}
