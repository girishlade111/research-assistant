import { z } from "zod";
import type {
  ApiKeys,
  ContradictionRecord,
  Evidence,
  IntentType,
  PlannedSearchQuery,
  ResearchClaim,
  ResearchPlan,
  SourceCredibility,
} from "../types";
import type { ResearchBudgetManager } from "../budget/tracker";
import { completeStructuredJson } from "../providers";
import { GAP_REFLECTION_PROMPT } from "../prompts/research";
import { normalizeQueryText } from "../search/normalization";

const ReflectionSchema = z.object({
  shouldContinue: z.boolean(),
  missingTopics: z.array(z.string()).default([]),
  followUpQueries: z
    .array(
      z.object({
        questionId: z.string().min(1),
        query: z.string().min(3),
        purpose: z.string().min(3),
      })
    )
    .default([]),
});

export interface CoverageEvaluation {
  requiredQuestionsTotal: number;
  requiredQuestionsCovered: number;
  uncoveredQuestionIds: string[];
  weakQuestionIds: string[];
  unresolvedContradictions: ContradictionRecord[];
  primarySourcesCount: number;
  adequateCoverage: boolean;
}

/**
 * Evaluates research coverage without treating a single snippet or unverified quote
 * as sufficient, while accepting a single definitive primary source when verified.
 */
export function evaluateResearchCoverage(params: {
  plan: ResearchPlan;
  evidence: Evidence[];
  claims: ResearchClaim[];
  contradictions: ContradictionRecord[];
  credibilities?: SourceCredibility[];
}): CoverageEvaluation {
  const requiredQuestions = params.plan.subQuestions.filter((q) => q.required);
  const uncoveredQuestionIds: string[] = [];
  const weakQuestionIds: string[] = [];
  const credBySource = new Map((params.credibilities ?? []).map((c) => [c.sourceId, c]));

  const primarySourcesCount = (params.credibilities ?? []).filter(
    (c) => c.primarySourceProximity === "primary" && c.category === "strong_supporting"
  ).length;

  for (const q of params.plan.subQuestions) {
    const qEvidence = params.evidence.filter(
      (e) =>
        e.researchQuestionId === q.id &&
        e.quoteVerified &&
        e.originKind !== "snippet_fallback"
    );
    const qClaims = params.claims.filter(
      (c) =>
        c.researchQuestionId === q.id &&
        (c.verificationStatus === "supported" || c.verificationStatus === "partially_supported")
    );

    if (qEvidence.length === 0) {
      uncoveredQuestionIds.push(q.id);
      continue;
    }

    const hasPrimarySupporting = qClaims.some((c) =>
      c.sourceIds.some((sid) => {
        const cred = credBySource.get(sid);
        return cred?.primarySourceProximity === "primary" && cred.category === "strong_supporting";
      })
    );
    const maxIndependent = Math.max(0, ...qClaims.map((c) => c.independentSourceCount));

    // Either 1 definitive primary source OR >= 2 independent sources OR semantically supported claim
    const hasSemanticallySupported = qClaims.some((c) => c.verificationStatus === "supported");
    if (qClaims.length === 0 || (!hasPrimarySupporting && maxIndependent < 2 && !hasSemanticallySupported)) {
      weakQuestionIds.push(q.id);
    }
  }

  const requiredUncovered = requiredQuestions.filter((q) =>
    uncoveredQuestionIds.includes(q.id)
  ).length;
  const requiredWeak = requiredQuestions.filter((q) => weakQuestionIds.includes(q.id)).length;
  const requiredCovered = requiredQuestions.length - requiredUncovered;
  const unresolvedContradictions = params.contradictions.filter((c) => !c.resolved);

  return {
    requiredQuestionsTotal: requiredQuestions.length,
    requiredQuestionsCovered: requiredCovered,
    uncoveredQuestionIds,
    weakQuestionIds,
    unresolvedContradictions,
    primarySourcesCount,
    adequateCoverage:
      requiredUncovered === 0 &&
      requiredWeak === 0 &&
      unresolvedContradictions.length === 0,
  };
}

export async function decideNextResearchRound(params: {
  round: number;
  newEvidenceInLastRound: number;
  plan: ResearchPlan;
  coverage: CoverageEvaluation;
  executedQueries: PlannedSearchQuery[];
  selectedModel?: string;
  intentType: IntentType;
  apiKeys: ApiKeys;
  budget: ResearchBudgetManager;
  signal?: AbortSignal;
}): Promise<{
  shouldContinue: boolean;
  stopReason?: string;
  followUpProposals: Array<{ questionId: string; query: string; purpose: string }>;
}> {
  if (params.coverage.adequateCoverage) {
    return {
      shouldContinue: false,
      stopReason: "All required research questions have verified evidence coverage.",
      followUpProposals: [],
    };
  }

  if (params.round > 1 && params.newEvidenceInLastRound === 0) {
    return {
      shouldContinue: false,
      stopReason: "No new verified evidence discovered in the latest round.",
      followUpProposals: [],
    };
  }

  const roundCheck = params.budget.canStartRound(params.round + 1);
  if (!roundCheck.allowed) {
    return {
      shouldContinue: false,
      stopReason: roundCheck.reason || "Budget limit reached.",
      followUpProposals: [],
    };
  }

  const executedSet = new Set(params.executedQueries.map((q) => normalizeQueryText(q.query)));
  const deterministicProposals: Array<{ questionId: string; query: string; purpose: string }> = [];

  for (const qId of params.coverage.uncoveredQuestionIds) {
    const q = params.plan.subQuestions.find((item) => item.id === qId);
    if (!q) continue;
    const altQuery = `${q.question.replace(/[?]+$/, "")} official documentation data`;
    if (!executedSet.has(normalizeQueryText(altQuery))) {
      deterministicProposals.push({
        questionId: q.id,
        query: altQuery.slice(0, 140),
        purpose: `Fill missing evidence for ${q.id}`,
      });
    }
  }

  for (const qId of params.coverage.weakQuestionIds.slice(0, 2)) {
    const q = params.plan.subQuestions.find((item) => item.id === qId);
    if (!q) continue;
    const corroborationQuery = `${q.question.replace(/[?]+$/, "")} primary specification benchmark`;
    if (!executedSet.has(normalizeQueryText(corroborationQuery))) {
      deterministicProposals.push({
        questionId: q.id,
        query: corroborationQuery.slice(0, 140),
        purpose: `Strengthen primary/independent evidence for ${q.id}`,
      });
    }
  }

  for (const contra of params.coverage.unresolvedContradictions.slice(0, 2)) {
    const verifyQuery = `${contra.subject.slice(0, 90)} primary source specification`;
    if (!executedSet.has(normalizeQueryText(verifyQuery))) {
      deterministicProposals.push({
        questionId: params.plan.subQuestions[0]?.id ?? "q1",
        query: verifyQuery,
        purpose: `Resolve contradiction: ${contra.reason}`,
      });
    }
  }

  const summary = [
    `Round completed: ${params.round}`,
    `Uncovered questions: ${params.coverage.uncoveredQuestionIds.join(", ") || "none"}`,
    `Weak questions: ${params.coverage.weakQuestionIds.join(", ") || "none"}`,
    `Unresolved contradictions: ${params.coverage.unresolvedContradictions.map((c) => c.reason).join("; ") || "none"}`,
    `Already executed queries:\n${params.executedQueries.map((q) => `- ${q.query}`).join("\n")}`,
  ].join("\n\n");

  const aiReflection = await completeStructuredJson({
    stage: "reflection",
    schema: ReflectionSchema,
    messages: [
      { role: "system", content: GAP_REFLECTION_PROMPT },
      { role: "user", content: summary },
    ],
    selectedModel: params.selectedModel,
    intent: params.intentType,
    apiKeys: params.apiKeys,
    budget: params.budget,
    maxTokens: 700,
    temperature: 0.2,
    signal: params.signal,
  });

  if (aiReflection && aiReflection.data.followUpQueries.length > 0) {
    const novel = aiReflection.data.followUpQueries.filter(
      (p) => !executedSet.has(normalizeQueryText(p.query))
    );
    if (novel.length > 0) {
      return {
        shouldContinue: aiReflection.data.shouldContinue,
        stopReason: aiReflection.data.shouldContinue
          ? undefined
          : "Reflection determined existing evidence is sufficient.",
        followUpProposals: novel,
      };
    }
  }

  if (deterministicProposals.length === 0) {
    return {
      shouldContinue: false,
      stopReason: "No novel follow-up queries remain.",
      followUpProposals: [],
    };
  }

  return {
    shouldContinue: true,
    followUpProposals: deterministicProposals,
  };
}
