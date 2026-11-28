import { z } from "zod";
import type {
  ApiKeys,
  Evidence,
  IntentType,
  ResearchClaim,
  SearchMode,
  SemanticVerificationResult,
} from "../types";
import type { ResearchBudgetManager } from "../budget/tracker";
import { completeStructuredJson } from "../providers";
import { SEMANTIC_VERIFICATION_PROMPT } from "../prompts/research";
import { wrapUntrustedSource } from "../security/prompt-defense";

const SemanticVerdictSchema = z.object({
  verdicts: z
    .array(
      z.object({
        claimId: z.string().min(1),
        verdict: z.enum([
          "supported",
          "partially_supported",
          "contradicted",
          "insufficient_evidence",
        ]),
        evidenceIds: z.array(z.string()).default([]),
        explanation: z.string().default(""),
      })
    )
    .default([]),
});

/**
 * Layer 3 semantic claim verification using a low-cost AI call within budget.
 * Prioritizes numerical, contested, or multi-source claims; in Pro mode evaluates more claims.
 */
export async function runSemanticVerification(params: {
  claims: ResearchClaim[];
  evidence: Evidence[];
  mode: SearchMode;
  selectedModel?: string;
  intentType: IntentType;
  apiKeys: ApiKeys;
  budget: ResearchBudgetManager;
  signal?: AbortSignal;
}): Promise<{
  claims: ResearchClaim[];
  results: SemanticVerificationResult[];
}> {
  const candidates = params.claims
    .filter((c) => c.supportingEvidenceIds.length > 0)
    .sort((a, b) => {
      // Prioritize contested, numerical, or multi-source claims
      const score = (c: ResearchClaim) =>
        (c.contested ? 4 : 0) +
        (/\d/.test(c.text) ? 2 : 0) +
        Math.min(2, c.independentSourceCount);
      return score(b) - score(a);
    })
    .slice(0, params.mode === "pro" ? 14 : 6);

  if (candidates.length === 0) {
    return { claims: params.claims, results: [] };
  }

  const evById = new Map(params.evidence.map((e) => [e.id, e]));
  const itemsText = candidates
    .map((claim) => {
      const quotes = claim.supportingEvidenceIds
        .map((id) => evById.get(id))
        .filter((e): e is Evidence => Boolean(e))
        .map((e) =>
          wrapUntrustedSource({
            sourceId: e.id,
            title: e.sourceLocation || e.sourceId,
            domain: e.originKind,
            originKind: e.originKind,
            content: e.exactQuote,
          })
        )
        .join("\n");
      return `CLAIM [${claim.id}]: ${claim.text}\nLINKED QUOTES:\n${quotes}`;
    })
    .join("\n\n---\n\n");

  const aiOut = await completeStructuredJson({
    stage: "verification",
    schema: SemanticVerdictSchema,
    messages: [
      { role: "system", content: SEMANTIC_VERIFICATION_PROMPT },
      { role: "user", content: itemsText },
    ],
    selectedModel: params.selectedModel,
    intent: params.intentType,
    apiKeys: params.apiKeys,
    budget: params.budget,
    maxTokens: 1200,
    temperature: 0.1,
    signal: params.signal,
  });

  if (!aiOut) {
    return { claims: params.claims, results: [] };
  }

  const verdictMap = new Map(aiOut.data.verdicts.map((v) => [v.claimId, v]));
  const updatedClaims = params.claims.map((claim) => {
    const verdict = verdictMap.get(claim.id);
    if (!verdict) return claim;

    // Only accept "supported" if deterministic Layer 1/2 already confirmed valid non-snippet evidence
    const hasFullSourceEvidence = claim.supportingEvidenceIds.some((id) => {
      const ev = evById.get(id);
      return ev && ev.quoteVerified && ev.originKind !== "snippet_fallback";
    });

    const finalStatus =
      verdict.verdict === "supported" && !hasFullSourceEvidence
        ? "insufficient_evidence"
        : verdict.verdict;

    return {
      ...claim,
      verificationStatus: finalStatus,
      verificationReason: verdict.explanation || claim.verificationReason,
      contested: claim.contested || finalStatus === "contradicted",
    };
  });

  return {
    claims: updatedClaims,
    results: aiOut.data.verdicts,
  };
}
