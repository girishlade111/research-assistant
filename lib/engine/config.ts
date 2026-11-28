import type { ApiKeys, IntentType, ResolvedModel } from "./types";

// ── API Endpoints ──────────────────────────────────────────────

export const NVIDIA_BASE_URL = "https://integrate.api.nvidia.com/v1";
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

// ── Retry Configuration ────────────────────────────────────────

export const RETRY_CONFIG = {
  maxRetries: 1,
  baseDelayMs: 500,
  maxDelayMs: 2000,
} as const;

// ── Token Limits ───────────────────────────────────────────────

export const TOKEN_LIMITS = {
  contextWindow: 131072,
  maxResponseTokens: 16384,
  agentMaxTokens: 8192,
  wordsToTokenRatio: 1.3,
} as const;

// ── Mode Configuration ─────────────────────────────────────────

export const MODE_CONFIG = {
  corpus: {
    maxSources: 0,
    description: "Fast answer using model knowledge without web search.",
  },
  deep: {
    maxSources: 6,
    description: "Balanced research with web and academic sources.",
  },
  pro: {
    maxSources: 10,
    description: "Comprehensive step-by-step research with source verification.",
  },
} as const;

// ── Model Registry ─────────────────────────────────────────────

export const MODEL_REGISTRY: Record<"nvidia" | "openrouter", ResolvedModel[]> = {
  nvidia: [
    {
      id: "moonshotai/kimi-k2-thinking",
      provider: "nvidia",
      type: "reasoning",
      context_length: 32768,
      cost_priority: 2,
      displayName: "Kimi K2 Thinking",
    },
    {
      id: "deepseek-ai/deepseek-v3.2",
      provider: "nvidia",
      type: "reasoning",
      context_length: 32768,
      cost_priority: 3,
      displayName: "DeepSeek V3.2",
    },
    {
      id: "mistralai/mistral-large-3-675b-instruct-2512",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      cost_priority: 3,
      displayName: "Mistral Large 3",
    },
    {
      id: "qwen/qwen3-coder-480b-a35b-instruct",
      provider: "nvidia",
      type: "coding",
      context_length: 32768,
      cost_priority: 3,
      displayName: "Qwen 3 Coder 480B",
    },
    {
      id: "abacusai/dracarys-llama-3.1-70b-instruct",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      cost_priority: 2,
      displayName: "Dracarys Llama 3.1 70B",
    },
    {
      id: "nvidia/nemotron-3-super-120b-a12b",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      cost_priority: 2,
      displayName: "Nemotron 3 Super 120B",
    },
    {
      id: "z-ai/glm4.7",
      provider: "nvidia",
      type: "balanced",
      context_length: 32768,
      cost_priority: 2,
      displayName: "GLM 4.7",
    },
    {
      id: "minimaxai/minimax-m2.7",
      provider: "nvidia",
      type: "fast",
      context_length: 32768,
      cost_priority: 1,
      displayName: "MiniMax M2.7",
    },
  ],
  openrouter: [
    {
      id: "nvidia/nemotron-3-super-120b-a12b:free",
      provider: "openrouter",
      type: "balanced",
      context_length: 32768,
      cost_priority: 1,
      displayName: "Nemotron 3 Super (Free)",
    },
    {
      id: "meta-llama/llama-3.3-70b-instruct:free",
      provider: "openrouter",
      type: "balanced",
      context_length: 131072,
      cost_priority: 1,
      displayName: "Llama 3.3 70B (Free)",
    },
    {
      id: "openai/gpt-oss-120b:free",
      provider: "openrouter",
      type: "reasoning",
      context_length: 32768,
      cost_priority: 1,
      displayName: "GPT-OSS 120B (Free)",
    },
    {
      id: "qwen/qwen3-coder:free",
      provider: "openrouter",
      type: "coding",
      context_length: 32768,
      cost_priority: 1,
      displayName: "Qwen 3 Coder (Free)",
    },
    {
      id: "google/gemma-4-31b-it:free",
      provider: "openrouter",
      type: "fast",
      context_length: 32768,
      cost_priority: 1,
      displayName: "Gemma 4 31B (Free)",
    },
    {
      id: "z-ai/glm-4.5-air:free",
      provider: "openrouter",
      type: "fast",
      context_length: 32768,
      cost_priority: 1,
      displayName: "GLM 4.5 Air (Free)",
    },
    {
      id: "minimax/minimax-m2.5:free",
      provider: "openrouter",
      type: "fast",
      context_length: 32768,
      cost_priority: 1,
      displayName: "MiniMax M2.5 (Free)",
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
        : findModel("qwen/qwen3-coder:free")) ?? ALL_MODELS[0];
  } else if (intent === "research" || intent === "comparison") {
    preferred =
      (hasNvidia
        ? findModel("moonshotai/kimi-k2-thinking")
        : findModel("openai/gpt-oss-120b:free")) ?? ALL_MODELS[0];
  } else {
    preferred =
      (hasNvidia
        ? findModel("abacusai/dracarys-llama-3.1-70b-instruct")
        : findModel("meta-llama/llama-3.3-70b-instruct:free")) ?? ALL_MODELS[0];
  }

  // Ensure primary matches available API key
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
