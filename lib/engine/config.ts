import type {
  ApiKeys,
  BudgetLimits,
  IntentType,
  PipelineTaskStage,
  ResolvedModel,
  SearchMode,
} from "./types";

// ── API Endpoints ──────────────────────────────────────────────

export const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

// ── Retry Configuration ────────────────────────────────────────

export const RETRY_CONFIG = {
  maxRetries: 2,
  baseDelayMs: 600,
  maxDelayMs: 4000,
} as const;

// ── Token Limits ───────────────────────────────────────────────

export const TOKEN_LIMITS = {
  contextWindow: 32768,
  maxResponseTokens: 8192,
  agentMaxTokens: 4096,
  wordsToTokenRatio: 1.35,
  charsPerTokenConservative: 3.5,
} as const;

// ── Environment Configuration (Server-Side) ────────────────────

export interface EngineEnvConfig {
  searxngUrl: string;
  searxngApiToken?: string;
  crawl4aiUrl: string;
  crawl4aiApiToken?: string;
  crawl4aiAllowDeepCrawl: boolean;
  crawlRequireEgressProxy: boolean;
  egressProxyUrl?: string;
  allowDirectCrawlDev: boolean;
  databasePath: string;
  retentionDays: number;
  accessSecret?: string;
  devAllowUnauthenticated: boolean;
  trustProxyHeaders: boolean;
  maxConcurrentRuns: number;
  maxSearchConcurrency: number;
  maxCrawlConcurrency: number;
  dailyLlmCallCap: number;
  dailyCrawlCap: number;
  maxTotalInputTokens: number;
  maxTotalOutputTokens: number;
  maxEstimatedCostUsd: number;
  llmTimeoutMs: number;
  searchTimeoutMs: number;
  crawlTimeoutMs: number;
  allowPaidModelFallback: boolean;
  enableWeb: boolean;
  logLevel: "debug" | "info" | "warn" | "error";
}

function parseIntEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function parseFloatEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function parseBoolEnv(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === "true" || raw === "1" || raw === "yes") return true;
  if (raw === "false" || raw === "0" || raw === "no") return false;
  return fallback;
}

export function getEngineEnvConfig(): EngineEnvConfig {
  const levelRaw = (process.env.RESEARCH_LOG_LEVEL || "info").toLowerCase();
  const logLevel: EngineEnvConfig["logLevel"] =
    levelRaw === "debug" || levelRaw === "warn" || levelRaw === "error"
      ? levelRaw
      : "info";

  return {
    searxngUrl: (process.env.SEARXNG_URL || "http://127.0.0.1:8080").replace(/\/+$/, ""),
    searxngApiToken: process.env.SEARXNG_API_TOKEN || undefined,
    crawl4aiUrl: (process.env.CRAWL4AI_URL || "http://127.0.0.1:11235").replace(/\/+$/, ""),
    crawl4aiApiToken: process.env.CRAWL4AI_API_TOKEN || undefined,
    crawl4aiAllowDeepCrawl: parseBoolEnv("CRAWL4AI_ALLOW_DEEP_CRAWL", false),
    crawlRequireEgressProxy: parseBoolEnv("RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY", true),
    egressProxyUrl: process.env.RESEARCH_EGRESS_PROXY_URL || undefined,
    allowDirectCrawlDev: parseBoolEnv("RESEARCH_ALLOW_DIRECT_CRAWL_DEV", false),
    databasePath: process.env.RESEARCH_DATABASE_PATH || "./data/resagent.db",
    retentionDays: parseIntEnv("RESEARCH_RETENTION_DAYS", 30, 1, 3650),
    accessSecret: process.env.RESEARCH_ACCESS_SECRET || undefined,
    devAllowUnauthenticated: parseBoolEnv(
      "RESEARCH_DEV_ALLOW_UNAUTHENTICATED",
      process.env.NODE_ENV !== "production"
    ),
    trustProxyHeaders: parseBoolEnv("RESEARCH_TRUST_PROXY_HEADERS", false),
    maxConcurrentRuns: parseIntEnv("RESEARCH_MAX_CONCURRENT_RUNS", 1, 1, 16),
    maxSearchConcurrency: parseIntEnv("RESEARCH_MAX_SEARCH_CONCURRENCY", 2, 1, 10),
    maxCrawlConcurrency: parseIntEnv("RESEARCH_MAX_CRAWL_CONCURRENCY", 1, 1, 12),
    dailyLlmCallCap: parseIntEnv("RESEARCH_DAILY_LLM_CALL_CAP", 250, 1, 100_000),
    dailyCrawlCap: parseIntEnv("RESEARCH_DAILY_CRAWL_CAP", 200, 1, 100_000),
    maxTotalInputTokens: parseIntEnv("RESEARCH_MAX_TOTAL_INPUT_TOKENS", 180_000, 4096, 5_000_000),
    maxTotalOutputTokens: parseIntEnv("RESEARCH_MAX_TOTAL_OUTPUT_TOKENS", 32_000, 1024, 1_000_000),
    maxEstimatedCostUsd: parseFloatEnv("RESEARCH_MAX_ESTIMATED_COST", 0.5, 0.01, 100),
    llmTimeoutMs: parseIntEnv("RESEARCH_LLM_TIMEOUT_MS", 60_000, 5000, 240_000),
    searchTimeoutMs: parseIntEnv("RESEARCH_SEARCH_TIMEOUT_MS", 10_000, 1000, 60_000),
    crawlTimeoutMs: parseIntEnv("RESEARCH_CRAWL_TIMEOUT_MS", 25_000, 2000, 120_000),
    allowPaidModelFallback: parseBoolEnv("RESEARCH_ALLOW_PAID_MODEL_FALLBACK", false),
    enableWeb: parseBoolEnv("RESEARCH_ENABLE_WEB", true),
    logLevel,
  };
}

// ── Mode Configuration ─────────────────────────────────────────

export const MODE_CONFIG = {
  corpus: {
    maxSources: 0,
    description: "Fast answer using model knowledge and uploaded documents without web search.",
  },
  deep: {
    maxSources: 12,
    description: "Balanced iterative research with SearXNG search, Crawl4AI extraction, and verification.",
  },
  pro: {
    maxSources: 30,
    description: "Comprehensive iterative deep research with broader coverage and claim verification.",
  },
} as const;

export function getBudgetLimitsForMode(mode: SearchMode, env = getEngineEnvConfig()): BudgetLimits {
  if (mode === "corpus") {
    return {
      maxQuestions: 2,
      maxSearchQueries: 0,
      maxSelectedCrawls: 0,
      maxCrawlAttempts: 0,
      maxRounds: 1,
      maxModelCalls: 4,
      maxDurationMs: 120_000,
      maxConcurrentCrawls: 0,
      maxInputTokens: Math.min(env.maxTotalInputTokens, 60_000),
      maxOutputTokens: Math.min(env.maxTotalOutputTokens, 12_000),
      maxEstimatedCostUsd: env.maxEstimatedCostUsd,
      reservedSynthesisCalls: 1,
      reservedSynthesisOutputTokens: 4096,
    };
  }
  if (mode === "deep") {
    return {
      maxQuestions: 4,
      maxSearchQueries: 8,
      maxSelectedCrawls: 12,
      maxCrawlAttempts: 18,
      maxRounds: 2,
      maxModelCalls: 12,
      maxDurationMs: 180_000,
      maxConcurrentCrawls: Math.min(2, env.maxCrawlConcurrency),
      maxInputTokens: Math.min(env.maxTotalInputTokens, 120_000),
      maxOutputTokens: Math.min(env.maxTotalOutputTokens, 20_000),
      maxEstimatedCostUsd: env.maxEstimatedCostUsd,
      reservedSynthesisCalls: 2,
      reservedSynthesisOutputTokens: 6144,
    };
  }
  return {
    maxQuestions: 8,
    maxSearchQueries: 20,
    maxSelectedCrawls: 30,
    maxCrawlAttempts: 45,
    maxRounds: 3,
    maxModelCalls: 25,
    maxDurationMs: 420_000,
    maxConcurrentCrawls: Math.min(2, env.maxCrawlConcurrency),
    maxInputTokens: env.maxTotalInputTokens,
    maxOutputTokens: env.maxTotalOutputTokens,
    maxEstimatedCostUsd: env.maxEstimatedCostUsd,
    reservedSynthesisCalls: 2,
    reservedSynthesisOutputTokens: 8192,
  };
}

// ── Model Registry ─────────────────────────────────────────────
// Pricing is marked null where provider pricing varies or is not statically known.

export const MODEL_REGISTRY: Record<"nvidia" | "openrouter", ResolvedModel[]> = {
  nvidia: [
    {
      id: "moonshotai/kimi-k2-thinking",
      provider: "nvidia",
      type: "reasoning",
      context_length: 32768,
      max_output_tokens: 8192,
      supports_json_mode: false,
      tier: "low_cost",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 2,
      displayName: "Kimi K2 Thinking",
    },
    {
      id: "deepseek-ai/deepseek-v3.2",
      provider: "nvidia",
      type: "reasoning",
      context_length: 32768,
      max_output_tokens: 8192,
      supports_json_mode: true,
      tier: "standard",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 3,
      displayName: "DeepSeek V3.2",
    },
    {
      id: "mistralai/mistral-large-3-675b-instruct-2512",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      max_output_tokens: 8192,
      supports_json_mode: true,
      tier: "standard",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 3,
      displayName: "Mistral Large 3",
    },
    {
      id: "qwen/qwen3-coder-480b-a35b-instruct",
      provider: "nvidia",
      type: "coding",
      context_length: 32768,
      max_output_tokens: 8192,
      supports_json_mode: true,
      tier: "standard",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 3,
      displayName: "Qwen 3 Coder 480B",
    },
    {
      id: "abacusai/dracarys-llama-3.1-70b-instruct",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      max_output_tokens: 4096,
      supports_json_mode: false,
      tier: "low_cost",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 2,
      displayName: "Dracarys Llama 3.1 70B",
    },
    {
      id: "nvidia/nemotron-3-super-120b-a12b",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      max_output_tokens: 8192,
      supports_json_mode: true,
      tier: "low_cost",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 2,
      displayName: "Nemotron 3 Super 120B",
    },
    {
      id: "z-ai/glm4.7",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      max_output_tokens: 4096,
      supports_json_mode: true,
      tier: "low_cost",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 2,
      displayName: "GLM 4.7",
    },
    {
      id: "minimaxai/minimax-m2.7",
      provider: "nvidia",
      type: "fast",
      context_length: 32768,
      max_output_tokens: 4096,
      supports_json_mode: false,
      tier: "low_cost",
      cost_per_1m_input: null,
      cost_per_1m_output: null,
      cost_priority: 1,
      displayName: "MiniMax M2.7",
    },
  ],
  openrouter: [
    {
      id: "openrouter/free",
      provider: "openrouter",
      type: "balanced",
      context_length: 200000,
      max_output_tokens: 8192,
      supports_json_mode: true,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "Free Models Router",
    },
    {
      id: "google/gemma-4-31b-it:free",
      provider: "openrouter",
      type: "balanced",
      context_length: 262144,
      max_output_tokens: 32768,
      supports_json_mode: true,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "Gemma 4 31B (Free)",
    },
    {
      id: "google/gemma-4-26b-a4b-it:free",
      provider: "openrouter",
      type: "fast",
      context_length: 262144,
      max_output_tokens: 32768,
      supports_json_mode: true,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "Gemma 4 26B A4B (Free)",
    },
    {
      id: "nvidia/nemotron-3.5-super-vl:free",
      provider: "openrouter",
      type: "coding",
      context_length: 1000000,
      max_output_tokens: 16384,
      supports_json_mode: true,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "Nemotron 3.5 Super VL (Free)",
    },
    {
      id: "nvidia/nemotron-3.5-lightning:free",
      provider: "openrouter",
      type: "fast",
      context_length: 1000000,
      max_output_tokens: 16384,
      supports_json_mode: false,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "Nemotron 3.5 Lightning (Free)",
    },
    {
      id: "nvidia/nemotron-3-ultra-550b-a55b:free",
      provider: "openrouter",
      type: "reasoning",
      context_length: 1000000,
      max_output_tokens: 16384,
      supports_json_mode: false,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "Nemotron 3 Ultra (Free)",
    },
    {
      id: "baidu/ernie-5.5-flash-preview:free",
      provider: "openrouter",
      type: "fast",
      context_length: 1024000,
      max_output_tokens: 16384,
      supports_json_mode: true,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "ERNIE 5.5 Flash (Free)",
    },
    {
      id: "recursive/flint-v1.0:free",
      provider: "openrouter",
      type: "balanced",
      context_length: 262144,
      max_output_tokens: 16384,
      supports_json_mode: true,
      tier: "free",
      cost_per_1m_input: 0,
      cost_per_1m_output: 0,
      cost_priority: 1,
      displayName: "Flint v1.0 (Free)",
    },
  ],
};

export const ALL_MODELS: ResolvedModel[] = [
  ...MODEL_REGISTRY.nvidia,
  ...MODEL_REGISTRY.openrouter,
];

export function findModel(id: string): ResolvedModel | undefined {
  return ALL_MODELS.find((m) => m.id === id || m.id === `${id}:free`);
}

export function resolveModelChain(
  selectedModelId: string | undefined,
  intent: IntentType,
  apiKeys: ApiKeys
): { primary: ResolvedModel; fallbacks: ResolvedModel[] } {
  const hasNvidia = Boolean(apiKeys.nvidiaKey);
  const hasOpenRouter = Boolean(apiKeys.openrouterKey);

  const explicit =
    selectedModelId && selectedModelId !== "auto"
      ? findModel(selectedModelId)
      : undefined;

  let preferred: ResolvedModel;
  if (explicit) {
    preferred = explicit;
  } else if (intent === "coding") {
    preferred =
      (hasNvidia
        ? findModel("qwen/qwen3-coder-480b-a35b-instruct")
        : findModel("nvidia/nemotron-3.5-super-vl:free")) ?? ALL_MODELS[0];
  } else if (intent === "research" || intent === "comparison") {
    preferred =
      (hasNvidia
        ? findModel("moonshotai/kimi-k2-thinking")
        : findModel("openrouter/free")) ?? ALL_MODELS[0];
  } else {
    preferred =
      (hasNvidia
        ? findModel("abacusai/dracarys-llama-3.1-70b-instruct")
        : findModel("openrouter/free")) ?? ALL_MODELS[0];
  }

  const usable = (m: ResolvedModel) =>
    (m.provider === "nvidia" && hasNvidia) ||
    (m.provider === "openrouter" && hasOpenRouter);

  const candidates = [
    preferred,
    ...MODEL_REGISTRY.nvidia.filter((m) => m.type === preferred.type),
    ...MODEL_REGISTRY.openrouter.filter((m) => m.type === preferred.type),
    ...ALL_MODELS,
  ].filter((m, idx, arr) => usable(m) && arr.findIndex((x) => x.id === m.id) === idx);

  const primary = candidates[0] ?? preferred;
  const fallbacks = candidates.slice(1, 5);
  return { primary, fallbacks };
}

/**
 * Capability- and cost-aware model selection per pipeline stage.
 * Never silently escalates from a free/low-cost selection to a higher-cost standard tier
 * unless `allowPaidFallback` is explicitly enabled.
 */
export function resolveStageModelChain(
  stage: PipelineTaskStage,
  selectedModelId: string | undefined,
  intent: IntentType,
  apiKeys: ApiKeys,
  allowPaidFallback: boolean = false
): { primary: ResolvedModel; fallbacks: ResolvedModel[] } {
  const hasNvidia = Boolean(apiKeys.nvidiaKey);
  const hasOpenRouter = Boolean(apiKeys.openrouterKey);
  const usable = (m: ResolvedModel) =>
    (m.provider === "nvidia" && hasNvidia) ||
    (m.provider === "openrouter" && hasOpenRouter);

  const explicit =
    selectedModelId && selectedModelId !== "auto"
      ? findModel(selectedModelId)
      : undefined;

  const isLightweightStage =
    stage === "intent" ||
    stage === "query_generation" ||
    stage === "extraction" ||
    stage === "reflection" ||
    stage === "verification";

  let stagePreferred: ResolvedModel | undefined;

  if (explicit && usable(explicit)) {
    // Respect explicit user selection for synthesis/planning, or use it everywhere if single-model mode
    stagePreferred = explicit;
  } else if (isLightweightStage) {
    // Prefer low-cost / fast models for lightweight stages
    stagePreferred = hasOpenRouter
      ? findModel("openrouter/free") ??
        findModel("baidu/ernie-5.5-flash-preview:free")
      : findModel("minimaxai/minimax-m2.7") ??
        findModel("z-ai/glm4.7");
  } else if (stage === "planning") {
    stagePreferred = hasOpenRouter
      ? findModel("openrouter/free")
      : findModel("nvidia/nemotron-3-super-120b-a12b");
  }

  const baseChain = resolveModelChain(selectedModelId, intent, apiKeys);
  const ordered = [
    ...(stagePreferred ? [stagePreferred] : []),
    baseChain.primary,
    ...baseChain.fallbacks,
    ...MODEL_REGISTRY.openrouter,
    ...MODEL_REGISTRY.nvidia,
  ].filter((m, idx, arr) => usable(m) && arr.findIndex((x) => x.id === m.id) === idx);

  const filtered = allowPaidFallback
    ? ordered
    : ordered.filter((m) => m.tier !== "standard" || m.id === explicit?.id);

  // Never silently escalate to paid/standard models when allowPaidFallback is false
  const finalCandidates =
    filtered.length > 0
      ? filtered
      : allowPaidFallback
        ? ordered
        : [];
  const primary = finalCandidates[0] ?? baseChain.primary;
  return {
    primary,
    fallbacks: finalCandidates.slice(1, 5),
  };
}
