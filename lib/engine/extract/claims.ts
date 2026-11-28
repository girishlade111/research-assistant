import crypto from "node:crypto";
import type { CrawledDocument, Evidence, ResearchClaim } from "../types";

function normalizeClaimText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenJaccard(a: string, b: string): number {
  const setA = new Set(normalizeClaimText(a).split(" ").filter((t) => t.length > 2));
  const setB = new Set(normalizeClaimText(b).split(" ").filter((t) => t.length > 2));
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const t of setA) {
    if (setB.has(t)) intersection += 1;
  }
  return intersection / (setA.size + setB.size - intersection);
}

function extractContextMetadata(ev: Evidence): ResearchClaim["contextMetadata"] {
  const combined = `${ev.claimText} ${ev.surroundingContext ?? ""}`;
  const yearMatch = combined.match(/\b(19\d{2}|20[0-3]\d)\b/);
  const versionMatch = combined.match(/\bv?\d+\.\d+(?:\.\d+)?\b/i);
  const unitMatch = combined.match(/\b(ms|seconds?|minutes?|hours?|GB|MB|KB|TB|%|USD|\$|€|req\/s)\b/i);

  if (!yearMatch && !versionMatch && !unitMatch) return undefined;
  return {
    date: yearMatch?.[1],
    version: versionMatch?.[0],
    unit: unitMatch?.[0],
  };
}

/**
 * Aggregates extracted Evidence into a deduplicated ResearchClaim registry,
 * tracking multi-source corroboration and source independence via content hashes.
 */
export function buildClaimRegistry(
  evidenceList: Evidence[],
  documents: CrawledDocument[]
): ResearchClaim[] {
  const docById = new Map(documents.map((d) => [d.id, d]));
  const claims: ResearchClaim[] = [];

  for (const ev of evidenceList) {
    if (!ev.quoteVerified) continue;

    // Match against existing claims under same question or high Jaccard similarity
    const existing = claims.find(
      (c) =>
        c.researchQuestionId === ev.researchQuestionId &&
        tokenJaccard(c.text, ev.claimText) >= 0.72
    );

    if (existing) {
      if (!existing.supportingEvidenceIds.includes(ev.id)) {
        existing.supportingEvidenceIds.push(ev.id);
      }
      if (!existing.sourceIds.includes(ev.sourceId)) {
        existing.sourceIds.push(ev.sourceId);
      }
    } else {
      claims.push({
        id: `claim-${crypto.randomUUID().slice(0, 10)}`,
        text: ev.claimText,
        researchQuestionId: ev.researchQuestionId,
        supportingEvidenceIds: [ev.id],
        contradictingEvidenceIds: [],
        sourceIds: [ev.sourceId],
        independentSourceCount: 1,
        verificationStatus: ev.originKind === "snippet_fallback" ? "insufficient_evidence" : "unverified",
        contested: false,
        contextMetadata: extractContextMetadata(ev),
      });
    }
  }

  // Compute independent source count (syndicated/duplicate content hashes count once)
  for (const claim of claims) {
    const independentGroups = new Set<string>();
    for (const evId of claim.supportingEvidenceIds) {
      const ev = evidenceList.find((e) => e.id === evId);
      if (!ev) continue;
      const doc = docLookupByEvidence(ev, docById);
      const groupKey = doc ? `${doc.contentHash.slice(0, 16)}` : ev.sourceContentHash.slice(0, 16);
      independentGroups.add(groupKey);
    }
    claim.independentSourceCount = Math.max(1, independentGroups.size);
  }

  return claims;
}

function docLookupByEvidence(
  ev: Evidence,
  docById: Map<string, CrawledDocument>
): CrawledDocument | undefined {
  return docById.get(ev.documentId);
}
