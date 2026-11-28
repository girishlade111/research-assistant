import crypto from "node:crypto";
import type { ContradictionRecord, ResearchClaim } from "../types";
import { extractQuantities } from "./numerical";

function keyTerms(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 3)
  );
}

function sharedTopicRatio(a: string, b: string): number {
  const sA = keyTerms(a);
  const sB = keyTerms(b);
  if (sA.size === 0 || sB.size === 0) return 0;
  let shared = 0;
  for (const t of sA) {
    if (sB.has(t)) shared += 1;
  }
  return shared / Math.min(sA.size, sB.size);
}

function extractTimeframeScope(text: string): string | null {
  const m = text.toLowerCase().match(/\b(daily|weekly|monthly|quarterly|annual|yearly|per\s+year|per\s+month|per\s+capita|total|median|average)\b/);
  return m ? m[1] : null;
}

function isEstimateVsActual(a: string, b: string): boolean {
  const estRe = /\b(estimate|estimated|projected|forecast|approx|approximately|around)\b/i;
  const actRe = /\b(actual|measured|reported|recorded|audited|final)\b/i;
  return (estRe.test(a) && actRe.test(b)) || (estRe.test(b) && actRe.test(a));
}

function haveDifferentContext(a: ResearchClaim, b: ResearchClaim): boolean {
  if (
    a.contextMetadata?.date &&
    b.contextMetadata?.date &&
    a.contextMetadata.date !== b.contextMetadata.date
  ) {
    return true;
  }
  if (
    a.contextMetadata?.version &&
    b.contextMetadata?.version &&
    a.contextMetadata.version !== b.contextMetadata.version
  ) {
    return true;
  }
  if (
    a.contextMetadata?.geography &&
    b.contextMetadata?.geography &&
    a.contextMetadata.geography.toLowerCase() !== b.contextMetadata.geography.toLowerCase()
  ) {
    return true;
  }
  const scopeA = extractTimeframeScope(a.text);
  const scopeB = extractTimeframeScope(b.text);
  if (scopeA && scopeB && scopeA !== scopeB) {
    return true;
  }
  return false;
}

function hasNegationContrast(a: string, b: string): boolean {
  const negRe = /\b(not|no|never|cannot|doesn't|does not|isn't|is not|failed|lack|without|false)\b/i;
  return negRe.test(a) !== negRe.test(b);
}

/**
 * Context-aware contradiction detection across claims.
 * Normalizes comparable units and currencies, avoids false contradictions
 * across differing dates, versions, denominators, geographies, currencies,
 * or estimate-vs-actual figures, and flags genuine same-context conflicts
 * without relying solely on a coarse 10% threshold.
 */
export function detectContradictions(claims: ResearchClaim[]): {
  contradictions: ContradictionRecord[];
  claims: ResearchClaim[];
} {
  const contradictions: ContradictionRecord[] = [];
  const contestedClaimIds = new Set<string>();

  for (let i = 0; i < claims.length; i++) {
    for (let j = i + 1; j < claims.length; j++) {
      const a = claims[i];
      const b = claims[j];
      if (a.researchQuestionId !== b.researchQuestionId) continue;

      const overlap = sharedTopicRatio(a.text, b.text);
      if (overlap < 0.45) continue;
      if (haveDifferentContext(a, b)) continue;

      const numsA = extractQuantities(a.text);
      const numsB = extractQuantities(b.text);
      let numericalConflict: string | null = null;
      const estimateGap = isEstimateVsActual(a.text, b.text);

      for (const na of numsA) {
        const matchB = numsB.find((nb) => nb.normalizedUnit === na.normalizedUnit);
        if (!matchB) continue;
        // Do not compare relative % directly against non-% counts
        if (na.isRelativePercent !== matchB.isRelativePercent) continue;

        const diff = Math.abs(na.normalizedValue - matchB.normalizedValue);
        const maxVal = Math.max(Math.abs(na.normalizedValue), Math.abs(matchB.normalizedValue), 1e-6);
        const relDiff = diff / maxVal;

        // Even small differences (>2%) conflict on identical measured units unless one is an estimate within 15%
        const threshold = estimateGap ? 0.15 : 0.02;
        if (relDiff > threshold) {
          numericalConflict = `Conflicting ${na.normalizedUnit} values (${na.raw} vs ${matchB.raw})`;
          break;
        }
      }

      if (numericalConflict) {
        contestedClaimIds.add(a.id);
        contestedClaimIds.add(b.id);
        contradictions.push({
          id: `contra-${crypto.randomUUID().slice(0, 8)}`,
          subject: a.text.slice(0, 120),
          claimIds: [a.id, b.id],
          sourceIds: Array.from(new Set([...a.sourceIds, ...b.sourceIds])),
          reason: numericalConflict,
          kind: "numerical",
          resolved: false,
        });
        continue;
      }

      if (overlap >= 0.6 && hasNegationContrast(a.text, b.text)) {
        contestedClaimIds.add(a.id);
        contestedClaimIds.add(b.id);
        contradictions.push({
          id: `contra-${crypto.randomUUID().slice(0, 8)}`,
          subject: a.text.slice(0, 120),
          claimIds: [a.id, b.id],
          sourceIds: Array.from(new Set([...a.sourceIds, ...b.sourceIds])),
          reason: "Claims express opposing conclusions on the same subject.",
          kind: "conclusion",
          resolved: false,
        });
      }
    }
  }

  for (const c of claims) {
    if (c.verificationStatus === "contradicted" && !contestedClaimIds.has(c.id)) {
      contestedClaimIds.add(c.id);
      contradictions.push({
        id: `contra-${crypto.randomUUID().slice(0, 8)}`,
        subject: c.text.slice(0, 120),
        claimIds: [c.id],
        sourceIds: c.sourceIds,
        reason: c.verificationReason || "Semantic verification found conflicting evidence.",
        kind: "conclusion",
        resolved: false,
      });
    }
  }

  const updatedClaims = claims.map((c) =>
    contestedClaimIds.has(c.id) ? { ...c, contested: true } : c
  );

  return { contradictions, claims: updatedClaims };
}
