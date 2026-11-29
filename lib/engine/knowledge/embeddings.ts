import type { AuthenticatedActor } from "../../core/contracts";
import { ResearchError } from "../errors";
import { getEngineEnvConfig } from "../config";
import {
  PROVIDER_DESCRIPTORS,
  getEnvApiKeyForProvider,
  getEnvBaseUrlForProvider,
  validateProviderBaseUrl,
} from "../providers/endpoints";
import { SqliteProviderConfigRepository } from "../providers/repository";
import { getUsageRepository } from "../usage/repository";
import { assertPermission } from "../security/authz";
import type { ProviderId } from "../types";

export interface EmbeddingModelDescriptor {
  providerId: ProviderId;
  modelId: string;
  displayName: string;
  defaultDimensions: number;
  maxInputChars: number;
  maxBatchSize: number;
  isLocalFree: boolean;
  requiresExplicitPaidApproval: boolean;
}

export interface EmbeddingExecutionRequest {
  actor: AuthenticatedActor;
  providerId: ProviderId;
  modelId: string;
  texts: string[];
  purpose: "document" | "query";
  allowPaidEmbedding?: boolean;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface EmbeddingExecutionResponse {
  providerId: ProviderId;
  modelId: string;
  fingerprint: string;
  dimensions: number;
  vectors: number[][];
  inputTokens: number | null;
  estimatedCostUsd: number | null;
}

export interface EmbeddingProviderOverride {
  fingerprint?: string;
  dimensions: number;
  embed(texts: string[], purpose: "document" | "query"): Promise<{
    vectors: number[][];
    inputTokens?: number | null;
    estimatedCostUsd?: number | null;
  }>;
}

export const SUPPORTED_EMBEDDING_MODELS: EmbeddingModelDescriptor[] = [
  {
    providerId: "openai",
    modelId: "text-embedding-3-small",
    displayName: "OpenAI text-embedding-3-small",
    defaultDimensions: 1536,
    maxInputChars: 24_000,
    maxBatchSize: 32,
    isLocalFree: false,
    requiresExplicitPaidApproval: true,
  },
  {
    providerId: "openai",
    modelId: "text-embedding-3-large",
    displayName: "OpenAI text-embedding-3-large",
    defaultDimensions: 3072,
    maxInputChars: 24_000,
    maxBatchSize: 16,
    isLocalFree: false,
    requiresExplicitPaidApproval: true,
  },
  {
    providerId: "gemini",
    modelId: "text-embedding-004",
    displayName: "Google Gemini text-embedding-004",
    defaultDimensions: 768,
    maxInputChars: 16_000,
    maxBatchSize: 16,
    isLocalFree: false,
    requiresExplicitPaidApproval: true,
  },
  {
    providerId: "gemini",
    modelId: "gemini-embedding-001",
    displayName: "Google Gemini gemini-embedding-001",
    defaultDimensions: 3072,
    maxInputChars: 16_000,
    maxBatchSize: 16,
    isLocalFree: false,
    requiresExplicitPaidApproval: true,
  },
  {
    providerId: "nvidia",
    modelId: "nvidia/nv-embedqa-e5-v5",
    displayName: "NVIDIA NV-EmbedQA-E5-v5",
    defaultDimensions: 1024,
    maxInputChars: 4000,
    maxBatchSize: 16,
    isLocalFree: false,
    requiresExplicitPaidApproval: true,
  },
  {
    providerId: "mistral",
    modelId: "mistral-embed",
    displayName: "Mistral Embed",
    defaultDimensions: 1024,
    maxInputChars: 16_000,
    maxBatchSize: 16,
    isLocalFree: false,
    requiresExplicitPaidApproval: true,
  },
  {
    providerId: "together",
    modelId: "BAAI/bge-large-en-v1.5",
    displayName: "Together BGE-Large",
    defaultDimensions: 1024,
    maxInputChars: 4000,
    maxBatchSize: 16,
    isLocalFree: false,
    requiresExplicitPaidApproval: true,
  },
  {
    providerId: "ollama",
    modelId: "nomic-embed-text",
    displayName: "Remote Ollama nomic-embed-text",
    defaultDimensions: 768,
    maxInputChars: 8000,
    maxBatchSize: 16,
    isLocalFree: true,
    requiresExplicitPaidApproval: false,
  },
  {
    providerId: "lmstudio",
    modelId: "text-embedding-nomic-embed-text-v1.5",
    displayName: "Remote LM Studio Embedding",
    defaultDimensions: 768,
    maxInputChars: 8000,
    maxBatchSize: 16,
    isLocalFree: true,
    requiresExplicitPaidApproval: false,
  },
];

export const EMBEDDING_CAPABLE_PROVIDERS = new Set<ProviderId>([
  "openai",
  "gemini",
  "nvidia",
  "mistral",
  "huggingface",
  "together",
  "ollama",
  "lmstudio",
  "custom_openai",
]);

let testEmbeddingOverride: EmbeddingProviderOverride | null = null;

export function setEmbeddingProviderOverrideForTest(
  override: EmbeddingProviderOverride | null
): void {
  testEmbeddingOverride = override;
}

export function buildEmbeddingFingerprint(providerId: string, modelId: string): string {
  return `${providerId.trim().toLowerCase()}:${modelId.trim()}`;
}

/**
 * Unknown pricing MUST NEVER be assumed free.
 * Only explicitly non-commercial local runtimes bypass paid approval checks.
 */
export function isEmbeddingProviderPotentiallyBillable(providerId: ProviderId): boolean {
  const descriptor = PROVIDER_DESCRIPTORS[providerId];
  return !(descriptor?.isLocalProvider ?? false);
}

export function listSupportedEmbeddingModels() {
  return SUPPORTED_EMBEDDING_MODELS;
}

export function isEmbeddingConfiguredForActor(
  actor: AuthenticatedActor,
  providerId?: string,
  modelId?: string
): { configured: boolean; providerId?: ProviderId; modelId?: string; reason?: string } {
  if (testEmbeddingOverride && providerId && modelId) {
    return {
      configured: true,
      providerId: providerId as ProviderId,
      modelId,
    };
  }
  if (!providerId || !modelId) {
    return {
      configured: false,
      reason: "No embedding provider or model selected",
    };
  }
  if (!EMBEDDING_CAPABLE_PROVIDERS.has(providerId as ProviderId)) {
    return {
      configured: false,
      reason: `Provider '${providerId}' does not support embeddings`,
    };
  }

  const pid = providerId as ProviderId;
  const descriptor = PROVIDER_DESCRIPTORS[pid];
  const keys = new SqliteProviderConfigRepository().resolveExecutionApiKeys(actor);
  const key = keys.providerKeys?.[pid] ?? getEnvApiKeyForProvider(pid);
  const baseUrl = keys.providerBaseUrls?.[pid] ?? getEnvBaseUrlForProvider(pid) ?? descriptor.defaultBaseUrl;

  if (descriptor.requiresApiKey && (!key || !key.trim())) {
    return {
      configured: false,
      providerId: pid,
      modelId,
      reason: `Missing credentials for embedding provider '${descriptor.displayName}'`,
    };
  }
  if (!baseUrl) {
    return {
      configured: false,
      providerId: pid,
      modelId,
      reason: `Missing endpoint URL for '${descriptor.displayName}'`,
    };
  }
  return { configured: true, providerId: pid, modelId };
}

export async function generateEmbeddings(
  req: EmbeddingExecutionRequest
): Promise<EmbeddingExecutionResponse> {
  assertPermission(req.actor, "conversations:write");
  if (!EMBEDDING_CAPABLE_PROVIDERS.has(req.providerId)) {
    throw new ResearchError(
      `Provider '${req.providerId}' does not expose a supported embedding endpoint`,
      "invalid_request",
      { statusCode: 400, retryable: false }
    );
  }
  if (req.texts.length === 0) {
    throw new ResearchError("At least one input text is required for embeddings", "invalid_request", {
      statusCode: 400,
      retryable: false,
    });
  }

  const envCfg = getEngineEnvConfig();
  const billable = isEmbeddingProviderPotentiallyBillable(req.providerId);
  if (billable && !req.allowPaidEmbedding && !envCfg.allowPaidModelFallback) {
    throw new ResearchError(
      `Paid embedding execution for ${req.providerId}:${req.modelId} blocked unless explicitly approved by operator or RESEARCH_ALLOW_PAID_MODEL_FALLBACK=true`,
      "unauthorized",
      { statusCode: 403, retryable: false }
    );
  }

  const fingerprint = buildEmbeddingFingerprint(req.providerId, req.modelId);
  const boundedTexts = req.texts.slice(0, 32).map((t) => t.slice(0, 16_000));
  const startedAt = Date.now();

  if (testEmbeddingOverride) {
    const out = await testEmbeddingOverride.embed(boundedTexts, req.purpose);
    if (out.vectors.length !== boundedTexts.length) {
      throw new ResearchError(
        "Embedding provider returned mismatched vector count",
        "provider_unavailable"
      );
    }
    const dims = out.vectors[0]?.length ?? testEmbeddingOverride.dimensions;
    try {
      getUsageRepository().recordUsage(req.actor, {
        providerId: req.providerId,
        requestedModel: req.modelId,
        actualModel: req.modelId,
        taskCategory: "embedding",
        inputTokens: out.inputTokens ?? null,
        outputTokens: 0,
        reasoningTokens: 0,
        cachedTokens: 0,
        totalTokens: out.inputTokens ?? null,
        actualCostUsd: out.estimatedCostUsd ?? null,
        estimatedCostUsd: out.estimatedCostUsd ?? null,
        durationMs: Math.max(1, Date.now() - startedAt),
        status: "COMPLETED",
      });
    } catch {
      // Usage table may be omitted in minimal standalone DB unit harnesses
    }
    return {
      providerId: req.providerId,
      modelId: req.modelId,
      fingerprint: testEmbeddingOverride.fingerprint ?? fingerprint,
      dimensions: dims,
      vectors: out.vectors,
      inputTokens: out.inputTokens ?? null,
      estimatedCostUsd: out.estimatedCostUsd ?? null,
    };
  }

  const descriptor = PROVIDER_DESCRIPTORS[req.providerId];
  const keys = new SqliteProviderConfigRepository().resolveExecutionApiKeys(req.actor);
  const apiKey = keys.providerKeys?.[req.providerId] ?? getEnvApiKeyForProvider(req.providerId) ?? "";
  const rawBaseUrl =
    keys.providerBaseUrls?.[req.providerId] ??
    getEnvBaseUrlForProvider(req.providerId) ??
    descriptor.defaultBaseUrl;

  if (descriptor.requiresApiKey && !apiKey.trim()) {
    throw new ResearchError(
      `API key required for embedding provider '${descriptor.displayName}'`,
      "provider_auth",
      { statusCode: 400, retryable: false }
    );
  }

  const baseUrl = await validateProviderBaseUrl(req.providerId, rawBaseUrl);
  const timeoutSignal = AbortSignal.timeout(req.timeoutMs ?? 20_000);
  const signal =
    req.signal && typeof AbortSignal.any === "function"
      ? AbortSignal.any([timeoutSignal, req.signal])
      : timeoutSignal;

  let vectors: number[][] = [];
  let inputTokens: number | null = null;

  if (req.providerId === "gemini") {
    const normalizedModel = req.modelId.startsWith("models/")
      ? req.modelId
      : `models/${req.modelId}`;
    const url = `${baseUrl.replace(/\/+$/, "")}/${normalizedModel}:batchEmbedContents`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        requests: boundedTexts.map((text) => ({
          model: normalizedModel,
          taskType: req.purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
          content: { parts: [{ text }] },
        })),
      }),
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new ResearchError(
        `Gemini embedding error (${res.status}): ${errText.slice(0, 180)}`,
        "provider_unavailable",
        { statusCode: 502 }
      );
    }
    const json = (await res.json()) as {
      embeddings?: Array<{ values?: number[] }>;
    };
    vectors = (json.embeddings ?? []).map((e) => e.values ?? []);
  } else {
    const url = `${baseUrl.replace(/\/+$/, "")}/embeddings`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey.trim()) {
      headers.Authorization = `Bearer ${apiKey.trim()}`;
    }
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: req.modelId,
        input: boundedTexts,
        ...(req.providerId === "nvidia"
          ? { input_type: req.purpose === "query" ? "query" : "passage", encoding_format: "float" }
          : {}),
      }),
      signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new ResearchError(
        `${descriptor.displayName} embedding error (${res.status}): ${errText.slice(0, 180)}`,
        "provider_unavailable",
        { statusCode: 502 }
      );
    }
    const json = (await res.json()) as {
      data?: Array<{ index?: number; embedding?: number[] }>;
      usage?: { prompt_tokens?: number; total_tokens?: number };
    };
    const sorted = [...(json.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    vectors = sorted.map((d) => d.embedding ?? []);
    inputTokens = json.usage?.prompt_tokens ?? json.usage?.total_tokens ?? null;
  }

  if (vectors.length !== boundedTexts.length || vectors.some((v) => v.length === 0)) {
    throw new ResearchError("Embedding provider returned incomplete vector payload", "provider_unavailable", {
      statusCode: 502,
    });
  }

  try {
    getUsageRepository().recordUsage(req.actor, {
      providerId: req.providerId,
      requestedModel: req.modelId,
      actualModel: req.modelId,
      taskCategory: "embedding",
      inputTokens,
      outputTokens: 0,
      reasoningTokens: 0,
      cachedTokens: 0,
      totalTokens: inputTokens,
      actualCostUsd: null, // Unknown pricing is never fabricated as zero
      estimatedCostUsd: null,
      durationMs: Math.max(1, Date.now() - startedAt),
      status: "COMPLETED",
    });
  } catch {
    // non-fatal
  }

  return {
    providerId: req.providerId,
    modelId: req.modelId,
    fingerprint,
    dimensions: vectors[0].length,
    vectors,
    inputTokens,
    estimatedCostUsd: null,
  };
}
