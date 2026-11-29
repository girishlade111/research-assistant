import type { DatabaseSync } from "node:sqlite";
import type {
  AuthenticatedActor,
  CatalogModelRecord,
  ProviderConfigView,
} from "../../core/contracts";
import { MODEL_REGISTRY } from "../config";
import { ResearchError } from "../errors";
import { providerGateway } from "../providers/gateway";
import {
  PROVIDER_DESCRIPTORS,
} from "../providers/endpoints";
import { SqliteProviderConfigRepository } from "../providers/repository";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { SUPPORTED_PROVIDER_IDS, type ApiKeys, type ProviderId } from "../types";

const DEFAULT_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

function getCacheTtlMs(): number {
  const raw = Number.parseInt(process.env.RESEARCH_MODEL_CACHE_TTL_MS || "", 10);
  if (Number.isFinite(raw) && raw >= 30_000 && raw <= 7 * 24 * 3600_000) {
    return raw;
  }
  return DEFAULT_CACHE_TTL_MS;
}

const KNOWN_SEED_MODELS: Array<{
  id: string;
  provider: ProviderId;
  displayName: string;
  category: CatalogModelRecord["category"];
  contextWindow: number | null;
  maxOutputTokens: number | null;
  vision?: CatalogModelRecord["vision"];
  audio?: CatalogModelRecord["audio"];
  tools?: CatalogModelRecord["toolCalling"];
  structuredOutput?: CatalogModelRecord["structuredOutput"];
  reasoning?: CatalogModelRecord["reasoning"];
}> = [
  {
    id: "gpt-4o-mini",
    provider: "openai",
    displayName: "GPT-4o mini",
    category: "fast",
    contextWindow: 128000,
    maxOutputTokens: 16384,
    vision: "SUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "gpt-4.1",
    provider: "openai",
    displayName: "GPT-4.1",
    category: "balanced",
    contextWindow: 1047576,
    maxOutputTokens: 32768,
    vision: "SUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "claude-3-7-sonnet-latest",
    provider: "anthropic",
    displayName: "Claude 3.7 Sonnet",
    category: "reasoning",
    contextWindow: 200000,
    maxOutputTokens: 8192,
    vision: "SUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "UNSUPPORTED",
    reasoning: "SUPPORTED",
  },
  {
    id: "claude-3-5-haiku-latest",
    provider: "anthropic",
    displayName: "Claude 3.5 Haiku",
    category: "fast",
    contextWindow: 200000,
    maxOutputTokens: 8192,
    vision: "SUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "UNSUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "gemini-2.5-flash",
    provider: "gemini",
    displayName: "Gemini 2.5 Flash",
    category: "fast",
    contextWindow: 1048576,
    maxOutputTokens: 8192,
    vision: "SUPPORTED",
    audio: "SUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "SUPPORTED",
  },
  {
    id: "gemini-2.5-pro",
    provider: "gemini",
    displayName: "Gemini 2.5 Pro",
    category: "reasoning",
    contextWindow: 1048576,
    maxOutputTokens: 8192,
    vision: "SUPPORTED",
    audio: "SUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "SUPPORTED",
  },
  {
    id: "deepseek-chat",
    provider: "deepseek",
    displayName: "DeepSeek Chat",
    category: "balanced",
    contextWindow: 64000,
    maxOutputTokens: 8192,
    vision: "UNSUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "deepseek-reasoner",
    provider: "deepseek",
    displayName: "DeepSeek Reasoner",
    category: "reasoning",
    contextWindow: 64000,
    maxOutputTokens: 8192,
    vision: "UNSUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "UNKNOWN",
    reasoning: "SUPPORTED",
  },
  {
    id: "llama-3.3-70b-versatile",
    provider: "groq",
    displayName: "Llama 3.3 70B Versatile",
    category: "fast",
    contextWindow: 128000,
    maxOutputTokens: 8192,
    vision: "UNSUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "mistral-large-latest",
    provider: "mistral",
    displayName: "Mistral Large",
    category: "balanced",
    contextWindow: 128000,
    maxOutputTokens: 8192,
    vision: "UNSUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "meta-llama/Llama-3.3-70B-Instruct-Turbo",
    provider: "together",
    displayName: "Llama 3.3 70B Turbo",
    category: "fast",
    contextWindow: 131072,
    maxOutputTokens: 4096,
    vision: "UNSUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "grok-3-mini",
    provider: "xai",
    displayName: "Grok 3 Mini",
    category: "reasoning",
    contextWindow: 131072,
    maxOutputTokens: 8192,
    vision: "UNSUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "SUPPORTED",
  },
  {
    id: "llama-3.3-70b",
    provider: "cerebras",
    displayName: "Llama 3.3 70B (Cerebras)",
    category: "fast",
    contextWindow: null,
    maxOutputTokens: null,
    vision: "UNSUPPORTED",
    tools: "SUPPORTED",
    structuredOutput: "SUPPORTED",
    reasoning: "UNSUPPORTED",
  },
  {
    id: "Qwen/Qwen2.5-72B-Instruct",
    provider: "huggingface",
    displayName: "Qwen 2.5 72B Instruct",
    category: "balanced",
    contextWindow: null,
    maxOutputTokens: null,
    vision: "UNKNOWN",
    tools: "SUPPORTED",
    structuredOutput: "UNKNOWN",
    reasoning: "UNKNOWN",
  },
];

export function buildSeedCatalog(): CatalogModelRecord[] {
  const now = new Date().toISOString();
  const list: CatalogModelRecord[] = [];

  for (const m of [...MODEL_REGISTRY.openrouter, ...MODEL_REGISTRY.nvidia]) {
    const isVerifiedZeroCost =
      m.tier === "free" &&
      m.cost_per_1m_input === 0 &&
      m.cost_per_1m_output === 0;
    const pricingUnknown = m.cost_per_1m_input == null || m.cost_per_1m_output == null;
    const isVl = m.id.includes("-vl");

    list.push({
      id: m.id,
      provider: m.provider,
      displayName: m.displayName,
      category: m.type,
      contextWindow: m.context_length ?? null,
      maxOutputTokens: m.max_output_tokens ?? null,
      inputModalities: isVl ? ["text", "image"] : ["text"],
      outputModalities: m.supports_json_mode ? ["text", "json"] : ["text"],
      streaming: "SUPPORTED",
      reasoning: m.type === "reasoning" ? "SUPPORTED" : "UNKNOWN",
      toolCalling: "UNKNOWN",
      structuredOutput: m.supports_json_mode ? "SUPPORTED" : "UNSUPPORTED",
      vision: isVl ? "SUPPORTED" : "UNKNOWN",
      audio: "UNSUPPORTED",
      video: "UNSUPPORTED",
      embeddings: "UNSUPPORTED",
      pricing: {
        inputPer1MUsd: m.cost_per_1m_input ?? null,
        outputPer1MUsd: m.cost_per_1m_output ?? null,
        tier: isVerifiedZeroCost ? "free" : pricingUnknown ? "unknown" : "paid",
        currency: pricingUnknown ? "UNKNOWN" : "USD",
      },
      isFreeVerified: isVerifiedZeroCost,
      availability: "available",
      metadataSource: "seed_catalog",
      lastUpdatedAt: now,
    });
  }

  for (const s of KNOWN_SEED_MODELS) {
    list.push({
      id: s.id,
      provider: s.provider,
      displayName: s.displayName,
      category: s.category,
      contextWindow: s.contextWindow,
      maxOutputTokens: s.maxOutputTokens,
      inputModalities: [
        "text",
        ...(s.vision === "SUPPORTED" ? (["image"] as const) : []),
        ...(s.audio === "SUPPORTED" ? (["audio"] as const) : []),
      ],
      outputModalities:
        s.structuredOutput === "SUPPORTED" ? ["text", "json"] : ["text"],
      streaming: "SUPPORTED",
      reasoning: s.reasoning ?? "UNKNOWN",
      toolCalling: s.tools ?? "UNKNOWN",
      structuredOutput: s.structuredOutput ?? "UNKNOWN",
      vision: s.vision ?? "UNKNOWN",
      audio: s.audio ?? "UNSUPPORTED",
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
      metadataSource: "seed_catalog",
      lastUpdatedAt: now,
    });
  }

  return list;
}

export class ModelCatalogService {
  private readonly db: DatabaseSync;
  private readonly providerRepo: SqliteProviderConfigRepository;

  constructor(db?: DatabaseSync) {
    if (db) {
      this.db = db;
    } else {
      const repo = getResearchRepository() as unknown as {
        getDatabaseHandle?: () => DatabaseSync;
      };
      if (typeof repo?.getDatabaseHandle !== "function") {
        throw new ResearchError("SQLite repository unavailable", "persistence_failure");
      }
      this.db = repo.getDatabaseHandle();
    }
    this.providerRepo = new SqliteProviderConfigRepository(this.db);
  }

  private getCachedModels(ownerScope: string): Map<ProviderId, CatalogModelRecord[]> {
    const rows = this.db
      .prepare(
        "SELECT provider_id, models_json, expires_at FROM model_catalog_cache WHERE owner_scope = ?"
      )
      .all(ownerScope) as Array<{
      provider_id: string;
      models_json: string;
      expires_at: string;
    }>;

    const map = new Map<ProviderId, CatalogModelRecord[]>();
    const nowMs = Date.now();
    for (const row of rows) {
      if (Date.parse(row.expires_at) < nowMs) continue;
      try {
        const parsed = JSON.parse(row.models_json) as CatalogModelRecord[];
        if (Array.isArray(parsed)) {
          map.set(row.provider_id as ProviderId, parsed);
        }
      } catch {
        // ignore corrupted cache row
      }
    }
    return map;
  }

  private saveCachedModels(
    ownerScope: string,
    providerId: ProviderId,
    models: CatalogModelRecord[],
    source: string
  ): void {
    const now = new Date();
    const expires = new Date(now.getTime() + getCacheTtlMs());
    const cacheKey = `${ownerScope}:${providerId}`;
    this.db
      .prepare(
        `INSERT INTO model_catalog_cache (
          cache_key, owner_scope, provider_id, models_json, source, fetched_at, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(cache_key) DO UPDATE SET
          models_json = excluded.models_json,
          source = excluded.source,
          fetched_at = excluded.fetched_at,
          expires_at = excluded.expires_at`
      )
      .run(
        cacheKey,
        ownerScope,
        providerId,
        JSON.stringify(models),
        source,
        now.toISOString(),
        expires.toISOString()
      );
  }

  listCatalog(
    actor: AuthenticatedActor,
    filters?: {
      provider?: ProviderId;
      search?: string;
      freeOnly?: boolean;
      requiresVision?: boolean;
      requiresTools?: boolean;
      onlyConfigured?: boolean;
    }
  ): {
    models: CatalogModelRecord[];
    providers: ProviderConfigView[];
  } {
    assertPermission(actor, "settings:read");
    const providers = this.providerRepo.listProviders(actor);
    const providerMap = new Map<ProviderId, ProviderConfigView>();
    for (const p of providers) providerMap.set(p.providerId, p);

    const seed = buildSeedCatalog();
    const cachedByProvider = this.getCachedModels(actor.ownerScope);
    const mergedByKey = new Map<string, CatalogModelRecord>();

    const applyAvailability = (model: CatalogModelRecord): CatalogModelRecord => {
      const pView = providerMap.get(model.provider);
      let availability: CatalogModelRecord["availability"] = "available";
      if (!pView || !pView.enabled) {
        availability = "disabled_provider";
      } else if (pView.status !== "configured") {
        availability = "unconfigured_provider";
      }
      return {
        ...model,
        availability,
      };
    };

    for (const model of seed) {
      mergedByKey.set(`${model.provider}:${model.id}`, applyAvailability(model));
    }

    for (const [providerId, cachedModels] of cachedByProvider.entries()) {
      for (const m of cachedModels) {
        const key = `${providerId}:${m.id}`;
        const existing = mergedByKey.get(key);
        // Merge seed enrichment when live API omits capabilities, never overwrite verified pricing falsely
        mergedByKey.set(
          key,
          applyAvailability(
            existing
              ? {
                  ...existing,
                  ...m,
                  contextWindow: m.contextWindow ?? existing.contextWindow,
                  maxOutputTokens: m.maxOutputTokens ?? existing.maxOutputTokens,
                  category: m.category !== "unknown" ? m.category : existing.category,
                  vision: m.vision !== "UNKNOWN" ? m.vision : existing.vision,
                  toolCalling: m.toolCalling !== "UNKNOWN" ? m.toolCalling : existing.toolCalling,
                  structuredOutput:
                    m.structuredOutput !== "UNKNOWN" ? m.structuredOutput : existing.structuredOutput,
                  reasoning: m.reasoning !== "UNKNOWN" ? m.reasoning : existing.reasoning,
                  isFreeVerified:
                    m.metadataSource === "provider_api" &&
                    m.pricing.currency === "USD"
                      ? m.isFreeVerified
                      : existing.isFreeVerified,
                  pricing:
                    m.pricing.currency === "USD" ? m.pricing : existing.pricing,
                }
              : m
          )
        );
      }
    }

    // Add user-registered custom models
    const now = new Date().toISOString();
    for (const p of providers) {
      for (const customId of p.customModels) {
        const key = `${p.providerId}:${customId}`;
        if (!mergedByKey.has(key)) {
          mergedByKey.set(
            key,
            applyAvailability({
              id: customId,
              provider: p.providerId,
              displayName: customId,
              category: "unknown",
              contextWindow: null,
              maxOutputTokens: null,
              inputModalities: ["text"],
              outputModalities: ["text"],
              streaming: "SUPPORTED",
              reasoning: "UNKNOWN",
              toolCalling: "UNKNOWN",
              structuredOutput: "UNKNOWN",
              vision: "UNKNOWN",
              audio: "UNKNOWN",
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
              metadataSource: "user_custom",
              isCustom: true,
              lastUpdatedAt: p.updatedAt || now,
            })
          );
        }
      }
    }

    let items = Array.from(mergedByKey.values());
    if (filters?.provider) {
      items = items.filter((m) => m.provider === filters.provider);
    }
    if (filters?.onlyConfigured) {
      items = items.filter((m) => m.availability === "available");
    }
    if (filters?.freeOnly) {
      items = items.filter((m) => m.isFreeVerified);
    }
    if (filters?.requiresVision) {
      items = items.filter((m) => m.vision === "SUPPORTED");
    }
    if (filters?.requiresTools) {
      items = items.filter((m) => m.toolCalling === "SUPPORTED");
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      items = items.filter(
        (m) =>
          m.id.toLowerCase().includes(q) ||
          m.displayName.toLowerCase().includes(q) ||
          m.provider.toLowerCase().includes(q)
      );
    }

    return { models: items, providers };
  }

  async refreshCatalog(
    actor: AuthenticatedActor,
    options?: { providerId?: ProviderId; apiKeys?: ApiKeys; signal?: AbortSignal }
  ): Promise<{ refreshedProviders: ProviderId[]; errors: Record<string, string>; count: number }> {
    assertPermission(actor, "settings:write");
    const executionKeys = options?.apiKeys ?? this.providerRepo.resolveExecutionApiKeys(actor);
    const targets: ProviderId[] = options?.providerId
      ? [options.providerId]
      : SUPPORTED_PROVIDER_IDS.filter((id) => PROVIDER_DESCRIPTORS[id].supportsModelDiscovery);

    const refreshedProviders: ProviderId[] = [];
    const errors: Record<string, string> = {};
    let totalCount = 0;

    for (const providerId of targets) {
      try {
        const discovered = await providerGateway.discoverModels({
          providerId,
          apiKeys: executionKeys,
          signal: options?.signal,
        });
        if (discovered.length > 0) {
          this.saveCachedModels(actor.ownerScope, providerId, discovered, "provider_api");
          refreshedProviders.push(providerId);
          totalCount += discovered.length;
        }
      } catch (err) {
        errors[providerId] = err instanceof Error ? err.message : String(err);
      }
    }

    return { refreshedProviders, errors, count: totalCount };
  }

  async registerCustomModel(
    actor: AuthenticatedActor,
    input: {
      providerId: ProviderId;
      modelId: string;
      displayName?: string;
      contextWindow?: number | null;
      maxOutputTokens?: number | null;
      supportsVision?: boolean;
      supportsTools?: boolean;
      supportsJson?: boolean;
      supportsReasoning?: boolean;
    }
  ): Promise<CatalogModelRecord> {
    assertPermission(actor, "settings:write");
    const providers = this.providerRepo.listProviders(actor);
    const current = providers.find((p) => p.providerId === input.providerId);
    const customModels = Array.from(
      new Set([...(current?.customModels ?? []), input.modelId.trim()])
    );
    await this.providerRepo.upsertProviderConfig(actor, {
      providerId: input.providerId,
      customModels,
    });

    const now = new Date().toISOString();
    const record: CatalogModelRecord = {
      id: input.modelId.trim(),
      provider: input.providerId,
      displayName: input.displayName?.trim() || input.modelId.trim(),
      category: input.supportsReasoning ? "reasoning" : "unknown",
      contextWindow: input.contextWindow ?? null,
      maxOutputTokens: input.maxOutputTokens ?? null,
      inputModalities: [
        "text",
        ...(input.supportsVision ? (["image"] as const) : []),
      ],
      outputModalities: input.supportsJson ? ["text", "json"] : ["text"],
      streaming: "SUPPORTED",
      reasoning: input.supportsReasoning === undefined ? "UNKNOWN" : input.supportsReasoning ? "SUPPORTED" : "UNSUPPORTED",
      toolCalling: input.supportsTools === undefined ? "UNKNOWN" : input.supportsTools ? "SUPPORTED" : "UNSUPPORTED",
      structuredOutput: input.supportsJson === undefined ? "UNKNOWN" : input.supportsJson ? "SUPPORTED" : "UNSUPPORTED",
      vision: input.supportsVision === undefined ? "UNKNOWN" : input.supportsVision ? "SUPPORTED" : "UNSUPPORTED",
      audio: "UNKNOWN",
      video: "UNSUPPORTED",
      embeddings: "UNSUPPORTED",
      pricing: {
        inputPer1MUsd: null,
        outputPer1MUsd: null,
        tier: "unknown",
        currency: "UNKNOWN",
      },
      isFreeVerified: false,
      availability: current?.status === "configured" ? "available" : "unconfigured_provider",
      metadataSource: "user_custom",
      isCustom: true,
      lastUpdatedAt: now,
    };

    const existingCached = this.getCachedModels(actor.ownerScope).get(input.providerId) ?? [];
    const updatedCache = [
      record,
      ...existingCached.filter((m) => m.id !== record.id),
    ];
    this.saveCachedModels(actor.ownerScope, input.providerId, updatedCache, "user_custom");
    return record;
  }
}

export function getModelCatalogService(): ModelCatalogService {
  return new ModelCatalogService();
}
