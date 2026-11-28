import crypto from "node:crypto";
import type { CrawledDocument, Evidence, ResearchClaim } from "../types";
import { extractQuantities } from "../verify/numerical";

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

/**
 * Computes 5-word shingle Jaccard similarity to detect syndicated, reposted,
 * or lightly edited mirror documents without requiring exact SHA-256 matches.
 */
export function computeDocumentShingleSimilarity(textA: string, textB: string): number {
  const buildShingles = (text: string): Set<string> => {
    const words = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 600);
    const shingles = new Set<string>();
    if (words.length < 5) {
      if (words.length > 0) shingles.add(words.join(" "));
      return shingles;
    }
    for (let i = 0; i <= words.length - 5; i++) {
      shingles.add(words.slice(i, i + 5).join(" "));
    }
    return shingles;
  };

  const setA = buildShingles(textA);
  const setB = buildShingles(textB);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const s of setA) {
    if (setB.has(s)) shared += 1;
  }
  return shared / (setA.size + setB.size - shared);
}

/**
 * Clusters retrieved documents into independent origin groups using:
 * 1. Exact contentHash matches
 * 2. High 5-gram shingle overlap (>= 0.60 -> syndicated/mirrored article)
 * 3. Shared normalized root domain (distinguishes distinct publishers)
 */
export function buildDocumentIndependenceGroups(
  documents: CrawledDocument[]
): Map<string, string> {
  const groupByDocId = new Map<string, string>();
  const representatives: Array<{ doc: CrawledDocument; groupId: string }> = [];

  for (const doc of documents) {
    let matchedGroup: string | undefined;

    for (const rep of representatives) {
      if (rep.doc.contentHash === doc.contentHash) {
        matchedGroup = rep.groupId;
        break;
      }
      if (rep.doc.domain && doc.domain && rep.doc.domain === doc.domain) {
        matchedGroup = rep.groupId;
        break;
      }
      if (
        rep.doc.text.length > 150 &&
        doc.text.length > 150 &&
        computeDocumentShingleSimilarity(rep.doc.text, doc.text) >= 0.6
      ) {
        matchedGroup = rep.groupId;
        break;
      }
    }

    const groupId = matchedGroup ?? `grp-${doc.sourceId}`;
    groupByDocId.set(doc.id, groupId);
    if (!matchedGroup) {
      representatives.push({ doc, groupId });
    }
  }

  return groupByDocId;
}

function extractContextMetadata(ev: Evidence): ResearchClaim["contextMetadata"] {
  const combined = `${ev.claimText} ${ev.surroundingContext ?? ""}`;
  const yearMatch = combined.match(/\b(19\d{2}|20[0-3]\d)\b/);
  const versionMatch = combined.match(/\bv?\d+\.\d+(?:\.\d+)?\b/i);
  const unitMatch = combined.match(
    /\b(ms|seconds?|minutes?|hours?|GB|MB|KB|TB|%|USD|EUR|GBP|INR|\$|€|£|₹|req\/s)\b/i
  );

  if (!yearMatch && !versionMatch && !unitMatch) return undefined;
  return {
    date: yearMatch?.[1],
    version: versionMatch?.[0],
    unit: unitMatch?.[0],
  };
}

/**
 * Aggregates extracted Evidence into a deduplicated ResearchClaim registry,
 * tracking multi-source corroboration and source independence via content hashes,
 * domain clustering, and 5-gram shingle similarity.
 */
function haveIncompatibleNumbers(a: string, b: string): boolean {
  const numsA = extractQuantities(a);
  const numsB = extractQuantities(b);
  for (const na of numsA) {
    const matchB = numsB.find((nb) => nb.normalizedUnit === na.normalizedUnit);
    if (matchB && Math.abs(na.normalizedValue - matchB.normalizedValue) > 1e-6) {
      return true;
    }
  }
  return false;
}

export function buildClaimRegistry(
  evidenceList: Evidence[],
  documents: CrawledDocument[]
): ResearchClaim[] {
  const docById = new Map(documents.map((d) => [d.id, d]));
  const docGroups = buildDocumentIndependenceGroups(documents);
  const claims: ResearchClaim[] = [];

  for (const ev of evidenceList) {
    if (!ev.quoteVerified) continue;

    const existing = claims.find(
      (c) =>
        c.researchQuestionId === ev.researchQuestionId &&
        tokenJaccard(c.text, ev.claimText) >= 0.72 &&
        !haveIncompatibleNumbers(c.text, ev.claimText)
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
        verificationStatus:
          ev.originKind === "snippet_fallback" ? "insufficient_evidence" : "unverified",
        contested: false,
        contextMetadata: extractContextMetadata(ev),
      });
    }
  }

  for (const claim of claims) {
    const independentGroups = new Set<string>();
    for (const evId of claim.supportingEvidenceIds) {
      const ev = evidenceList.find((e) => e.id === evId);
      if (!ev) continue;
      const doc = docById.get(ev.documentId);
      const groupKey = doc
        ? docGroups.get(doc.id) ?? doc.contentHash.slice(0, 16)
        : ev.sourceContentHash.slice(0, 16);
      independentGroups.add(groupKey);
    }
    claim.independentSourceCount = Math.max(1, independentGroups.size);
  }

  return claims;
}
