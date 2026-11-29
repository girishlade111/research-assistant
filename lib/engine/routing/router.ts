import type {
  AuthenticatedActor,
  CatalogModelRecord,
  RoutingDecision,
  RoutingStrategy,
  TaskCategory,
} from "../../core/contracts";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { ModelCatalogService, buildSeedCatalog } from "../models/registry";
import type { ApiKeys, ProviderId } from "../types";
import { resolveProviderCredentialFromKeys } from "../providers/gateway";
import { SUPPORTED_PROVIDER_IDS } from "../types";

export interface RouteModelInput {
  requestedModel?: string;
  preferredProvider?: "auto" | ProviderId;
  strategy: RoutingStrategy;
  taskCategory: TaskCategory;
  requiresVision?: boolean;
  requiresAudio?: boolean;
  requiresTools?: boolean;
  requiresStructuredOutput?: boolean;
  estimatedInputTokens?: number;
  allowPaidModelFallback?: boolean;
  actor?: AuthenticatedActor;
  catalog?: CatalogModelRecord[];
  apiKeys?: ApiKeys;
}

function isModelPaidProtected(
  model: CatalogModelRecord,
  explicitlyRequested: boolean,
  allowPaidModelFallback: boolean
): boolean {
  if (allowPaidModelFallback) return true;
  if (model.isFreeVerified) return true;
  // Paid models or unknown-cost third-party models must NOT be picked automatically without explicit opt-in,
  // except when explicitly selected by the user and paid fallback isn't strictly blocking manual free-only mode.
  if (model.pricing.tier === "paid") return explicitlyRequested;
  if (model.provider === "nvidia" && model.pricing.tier === "unknown") {
    return true;
  }
  if (explicitlyRequested && (model.metadataSource === "user_custom" || model.provider === "ollama" || model.provider === "lmstudio")) {
    return true;
  }
  return explicitlyRequested;
}

function matchesRequirements(
  model: CatalogModelRecord,
  req: {
    requiresVision?: boolean;
    requiresAudio?: boolean;
    requiresTools?: boolean;
    requiresStructuredOutput?: boolean;
    estimatedInputTokens?: number;
    strategy: RoutingStrategy;
  }
): { ok: boolean; reason?: string } {
  if (req.requiresVision && model.vision !== "SUPPORTED") {
    return { ok: false, reason: `${model.displayName} does not support native vision input` };
  }
  if (req.requiresAudio && model.audio !== "SUPPORTED") {
    return { ok: false, reason: `${model.displayName} does not support audio input` };
  }
  if (req.requiresTools && model.toolCalling === "UNSUPPORTED") {
    return { ok: false, reason: `${model.displayName} does not support tool calling` };
  }
  if (req.requiresStructuredOutput && model.structuredOutput === "UNSUPPORTED") {
    return { ok: false, reason: `${model.displayName} does not support structured JSON output` };
  }
  if (
    typeof req.estimatedInputTokens === "number" &&
    typeof model.contextWindow === "number" &&
    req.estimatedInputTokens > Math.floor(model.contextWindow * 0.9)
  ) {
    return {
      ok: false,
      reason: `${model.displayName} context window (${model.contextWindow}) too small for ~${req.estimatedInputTokens} tokens`,
    };
  }
  if (req.strategy === "free_only" && !model.isFreeVerified) {
    return { ok: false, reason: `${model.displayName} is not verified free` };
  }
  return { ok: true };
}

function scoreCandidate(
  model: CatalogModelRecord,
  input: RouteModelInput
): number {
  let score = 0;

  if (input.preferredProvider && input.preferredProvider !== "auto" && model.provider === input.preferredProvider) {
    score += 40;
  }
  if (model.isFreeVerified) {
    score += 20;
  }
  if (input.strategy === "fast" || input.taskCategory === "normal_chat") {
    if (model.category === "fast") score += 25;
    if (model.category === "balanced") score += 15;
  }
  if (
    input.strategy === "reasoning" ||
    input.taskCategory === "deep_research" ||
    input.taskCategory === "research_planning"
  ) {
    if (model.category === "reasoning" || model.reasoning === "SUPPORTED") score += 30;
    if (model.category === "balanced") score += 15;
  }
  if (input.strategy === "balanced" || input.strategy === "auto") {
    if (model.category === "balanced") score += 20;
    if (model.category === "fast") score += 14;
  }
  if (input.requiresVision && model.vision === "SUPPORTED") score += 25;
  if (input.requiresAudio && model.audio === "SUPPORTED") score += 25;
  if (input.requiresTools && model.toolCalling === "SUPPORTED") score += 15;
  if (model.id === "openrouter/free") score += 12;

  return score;
}

export function routeModelForTask(input: RouteModelInput): RoutingDecision {
  const env = getEngineEnvConfig();
  // Security/Cost invariant: server policy overrides client when allowPaidModelFallback env is false
  const allowPaidFallback = env.allowPaidModelFallback && (input.allowPaidModelFallback ?? true);
  const requestedModel = input.requestedModel?.trim() || "auto";
  const warnings: string[] = [];
  const blockedReasons: string[] = [];

  let catalog: CatalogModelRecord[];
  if (input.catalog) {
    catalog = input.catalog;
  } else if (input.actor) {
    catalog = new ModelCatalogService().listCatalog(input.actor).models;
  } else {
    const keys = input.apiKeys ?? {};
    const enabledSet = new Set(
      SUPPORTED_PROVIDER_IDS.filter((id) => resolveProviderCredentialFromKeys(id, keys).configured)
    );
    catalog = buildSeedCatalog().map((m) => ({
      ...m,
      availability: enabledSet.has(m.provider) ? "available" : "unconfigured_provider",
    }));
  }

  const configuredModels = catalog.filter((m) => m.availability === "available");
  if (configuredModels.length === 0) {
    return {
      requestedModel,
      selectedModel: null,
      fallbackModels: [],
      strategy: input.strategy,
      taskCategory: input.taskCategory,
      reason: "No configured and enabled AI provider is available",
      blockedReasons: ["NO_CONFIGURED_PROVIDER"],
      warnings: ["Configure at least one provider API key before executing generations."],
    };
  }

  const isExplicit = requestedModel !== "auto" && input.strategy !== "free_only";
  const explicitMatch =
    requestedModel !== "auto"
      ? configuredModels.find((m) => m.id === requestedModel)
      : undefined;

  if (requestedModel !== "auto" && !explicitMatch) {
    const unconfiguredHit = catalog.find((m) => m.id === requestedModel);
    if (unconfiguredHit) {
      warnings.push(
        `Requested model "${requestedModel}" belongs to unconfigured or disabled provider "${unconfiguredHit.provider}".`
      );
      blockedReasons.push("REQUESTED_PROVIDER_UNCONFIGURED");
    } else {
      warnings.push(`Requested model "${requestedModel}" was not found in available catalog.`);
      blockedReasons.push("REQUESTED_MODEL_NOT_FOUND");
    }
  }

  if (explicitMatch) {
    const check = matchesRequirements(explicitMatch, {
      requiresVision: input.requiresVision,
      requiresAudio: input.requiresAudio,
      requiresTools: input.requiresTools,
      requiresStructuredOutput: input.requiresStructuredOutput,
      estimatedInputTokens: input.estimatedInputTokens,
      strategy: input.strategy,
    });
    if (!check.ok) {
      blockedReasons.push(check.reason || "MODEL_INCOMPATIBLE");
      warnings.push(check.reason || `Model "${explicitMatch.displayName}" is incompatible with this request.`);
      if (input.strategy === "manual") {
        // Explicit manual incompatible model must fail transparently rather than silently dropping multimodal inputs
        return {
          requestedModel,
          selectedModel: null,
          fallbackModels: configuredModels
            .filter((m) =>
              matchesRequirements(m, {
                requiresVision: input.requiresVision,
                requiresAudio: input.requiresAudio,
                requiresTools: input.requiresTools,
                requiresStructuredOutput: input.requiresStructuredOutput,
                strategy: allowPaidFallback ? "auto" : "free_only",
              }).ok
            )
            .slice(0, 4),
          strategy: input.strategy,
          taskCategory: input.taskCategory,
          reason: check.reason || "Selected model does not satisfy required request capabilities.",
          blockedReasons,
          warnings,
        };
      }
    } else {
      // Explicit match is compatible! Only compatible fallbacks under paid-protection rules
      const fallbacks = configuredModels
        .filter((m) => {
          if (m.id === explicitMatch.id) return false;
          if (!isModelPaidProtected(m, false, allowPaidFallback)) return false;
          return matchesRequirements(m, {
            requiresVision: input.requiresVision,
            requiresAudio: input.requiresAudio,
            requiresTools: input.requiresTools,
            requiresStructuredOutput: input.requiresStructuredOutput,
            strategy: allowPaidFallback ? input.strategy : "free_only",
          }).ok;
        })
        .sort((a, b) => scoreCandidate(b, input) - scoreCandidate(a, input))
        .slice(0, 4);

      return {
        requestedModel,
        selectedModel: explicitMatch,
        fallbackModels: fallbacks,
        strategy: input.strategy,
        taskCategory: input.taskCategory,
        reason: `Selected explicitly requested model ${explicitMatch.displayName} (${explicitMatch.provider})`,
        blockedReasons,
        warnings,
      };
    }
  }

  // Automatic / capability-filtered routing
  const eligible = configuredModels
    .filter((m) => {
      if (!isModelPaidProtected(m, false, allowPaidFallback)) {
        return false;
      }
      const reqCheck = matchesRequirements(m, {
        requiresVision: input.requiresVision,
        requiresAudio: input.requiresAudio,
        requiresTools: input.requiresTools,
        requiresStructuredOutput: input.requiresStructuredOutput,
        estimatedInputTokens: input.estimatedInputTokens,
        strategy: input.strategy,
      });
      return reqCheck.ok;
    })
    .sort((a, b) => scoreCandidate(b, input) - scoreCandidate(a, input));

  if (eligible.length === 0) {
    if (isExplicit && input.strategy === "free_only") {
      blockedReasons.push("FREE_ONLY_POLICY");
    }
    return {
      requestedModel,
      selectedModel: null,
      fallbackModels: [],
      strategy: input.strategy,
      taskCategory: input.taskCategory,
      reason:
        input.requiresVision
          ? "No configured model supports native vision under current cost/routing policy"
          : input.requiresAudio
            ? "No configured model supports native audio input under current cost/routing policy"
            : "No configured model satisfies the requested constraints and server free-model policy",
      blockedReasons,
      warnings,
    };
  }

  const [selectedModel, ...rest] = eligible;
  return {
    requestedModel,
    selectedModel,
    fallbackModels: rest.slice(0, 4),
    strategy: input.strategy,
    taskCategory: input.taskCategory,
    reason: `Routed to ${selectedModel.displayName} via ${input.strategy} strategy for ${input.taskCategory}`,
    blockedReasons,
    warnings,
  };
}

export function assertRoutingDecision(decision: RoutingDecision): CatalogModelRecord {
  if (!decision.selectedModel) {
    throw new ResearchError(
      decision.reason || "No compatible model available",
      "invalid_request",
      {
        providerCode: "MODEL_NOT_SUPPORTED",
        statusCode: 400,
        retryable: false,
      }
    );
  }
  return decision.selectedModel;
}
