import type {
  CitationValidationSummary,
  CrawledDocument,
  Evidence,
  ResearchClaim,
  ResearchSource,
} from "../types";
import { verifyQuoteInText } from "../extract/evidence";
import { doClaimNumbersMatchQuote } from "./numerical";

/**
 * Layer 1 + Layer 2 deterministic verification of evidence and claims:
 * - Source exists and succeeded (or is an uploaded document / explicit degraded snippet)
 * - Document hash matches evidence record
 * - Exact quote is contained in retrieved document text
 * - Comparable numbers/units align
 */
export function runDeterministicVerification(params: {
  claims: ResearchClaim[];
  evidence: Evidence[];
  documents: CrawledDocument[];
  sources: ResearchSource[];
}): {
  claims: ResearchClaim[];
  structuralFailures: string[];
} {
  const docById = new Map(params.documents.map((d) => [d.id, d]));
  const sourceIds = new Set(params.sources.map((s) => s.id));
  const evById = new Map(params.evidence.map((e) => [e.id, e]));
  const structuralFailures: string[] = [];

  const updatedClaims = params.claims.map((claim) => {
    const validEvidence: Evidence[] = [];

    for (const evId of claim.supportingEvidenceIds) {
      const ev = evById.get(evId);
      if (!ev) {
        structuralFailures.push(`Missing evidence ${evId} for claim ${claim.id}`);
        continue;
      }
      if (!sourceIds.has(ev.sourceId)) {
        structuralFailures.push(`Missing source ${ev.sourceId} for evidence ${evId}`);
        continue;
      }
      const doc = docById.get(ev.documentId);
      if (!doc || doc.status !== "success") {
        structuralFailures.push(`Source document ${ev.documentId} was not successfully retrieved`);
        continue;
      }
      if (doc.contentHash !== ev.sourceContentHash) {
        structuralFailures.push(`Content hash mismatch for evidence ${evId}`);
        continue;
      }
      const quoteOk = verifyQuoteInText(ev.exactQuote, `${doc.markdown}\n${doc.text}`);
      const numbersOk = doClaimNumbersMatchQuote(claim.text, ev.exactQuote);
      if (quoteOk && numbersOk) {
        validEvidence.push(ev);
      } else {
        structuralFailures.push(`Quote/number containment failed for evidence ${evId}`);
      }
    }

    const nextStatus =
      validEvidence.length === 0
        ? "insufficient_evidence"
        : claim.verificationStatus === "unverified"
          ? validEvidence.some((e) => e.originKind === "snippet_fallback")
            ? "insufficient_evidence"
            : "partially_supported"
          : claim.verificationStatus;

    return {
      ...claim,
      supportingEvidenceIds: validEvidence.map((e) => e.id),
      sourceIds: Array.from(new Set(validEvidence.map((e) => e.sourceId))),
      verificationStatus: nextStatus,
      verificationReason:
        validEvidence.length === 0
          ? "Failed Layer 1/2 structural or quote containment check"
          : claim.verificationReason,
    };
  });

  return { claims: updatedClaims, structuralFailures };
}

/**
 * Validates all inline citation markers ([S1], [1], etc.) in a generated report
 * against the verified source bibliography. Normalizes [S1] -> [1] for existing UI
 * compatibility and removes/flags any hallucinated citation markers.
 */
export function validateAndNormalizeReportCitations(params: {
  reportMarkdown: string;
  sources: ResearchSource[];
  claims: ResearchClaim[];
}): {
  normalizedMarkdown: string;
  citedSourceIndices: number[];
  validation: CitationValidationSummary;
} {
  const validCount = params.sources.length;
  const invalidCitationIds: string[] = [];
  const citedSet = new Set<number>();
  let totalInlineCitations = 0;

  // Match [S1], [S12], or [1], [12] when not immediately followed by '(' (markdown link)
  const normalizedMarkdown = params.reportMarkdown.replace(
    /\[(?:S)?(\d+)\](?!\()/g,
    (fullMatch, numStr: string) => {
      totalInlineCitations += 1;
      const num = Number.parseInt(numStr, 10);
      if (num >= 1 && num <= validCount) {
        citedSet.add(num);
        return `[${num}]`;
      }
      invalidCitationIds.push(fullMatch);
      return "";
    }
  );

  // Strip any fabricated URLs in markdown links that are not in the retrieved source list or file://
  const allowedUrls = new Set(params.sources.map((s) => s.url));
  const allowedCanonicals = new Set(
    params.sources.map((s) => s.canonicalUrl).filter((u): u is string => Boolean(u))
  );

  let removedUnsupportedStatements = invalidCitationIds.length;
  const sanitizedReport = normalizedMarkdown.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
    (full, label: string, url: string) => {
      if (allowedUrls.has(url) || allowedCanonicals.has(url)) {
        return full;
      }
      removedUnsupportedStatements += 1;
      return label;
    }
  );

  const validCitations = totalInlineCitations - invalidCitationIds.length;
  const uncitedClaimCount = params.claims.filter(
    (c) => c.verificationStatus === "unverified" || c.verificationStatus === "insufficient_evidence"
  ).length;

  const notes: string[] = [];
  if (invalidCitationIds.length > 0) {
    notes.push(`Removed ${invalidCitationIds.length} invalid/unregistered citation marker(s).`);
  }
  if (validCount > 0 && validCitations === 0) {
    notes.push("Report contained no valid inline citation markers despite retrieved sources.");
  }

  return {
    normalizedMarkdown: sanitizedReport.replace(/ {2,}/g, " ").trim(),
    citedSourceIndices: Array.from(citedSet).sort((a, b) => a - b),
    validation: {
      totalInlineCitations,
      validCitations,
      invalidCitationIds,
      uncitedClaimCount,
      removedUnsupportedStatements,
      verified:
        invalidCitationIds.length === 0 &&
        (validCount === 0 || validCitations > 0),
      notes,
    },
  };
}
