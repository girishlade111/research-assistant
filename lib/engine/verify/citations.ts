import type {
  CitationValidationSummary,
  CrawledDocument,
  Evidence,
  ReportClaim,
  ResearchClaim,
  ResearchSource,
} from "../types";
import { verifyQuoteInText, verifyQuoteOffsets } from "../extract/evidence";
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
      if (doc.sourceId !== ev.sourceId) {
        structuralFailures.push(`Source mismatch: evidence ${evId} references ${ev.sourceId} but document belongs to ${doc.sourceId}`);
        continue;
      }
      if (doc.contentHash !== ev.sourceContentHash) {
        structuralFailures.push(`Content hash mismatch for evidence ${evId}`);
        continue;
      }
      const primaryBody = doc.text || doc.markdown;
      const offsetOk = verifyQuoteOffsets(
        ev.exactQuote,
        primaryBody,
        ev.startOffset,
        ev.endOffset
      );
      if (!offsetOk) {
        structuralFailures.push(`Character offset mismatch for evidence ${evId}`);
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

function splitMarkdownIntoSectionSentences(markdown: string): Array<{
  sectionId: string;
  line: string;
}> {
  const lines = markdown.split(/\r?\n/);
  let currentSection = "overview";
  const out: Array<{ sectionId: string; line: string }> = [];

  for (const line of lines) {
    const heading = line.match(/^#{1,4}\s+(.+)$/);
    if (heading) {
      currentSection = heading[1]
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "section";
    }
    out.push({ sectionId: currentSection, line });
  }
  return out;
}

function extractTopicTokens(text: string): string[] {
  const stop = new Set(["this", "that", "with", "from", "they", "their", "have", "were", "when", "where", "which", "about", "there", "these", "those", "into", "over", "also", "only", "been", "more", "some", "than", "then", "such", "reference"]);
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s-]/gi, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !stop.has(t));
}

function hasTopicalSupportForSentence(params: {
  sentence: string;
  citedSourceIds: string[];
  claims: ResearchClaim[];
  evidence: Evidence[];
  sources: ResearchSource[];
}): boolean {
  const sentTokens = extractTopicTokens(params.sentence);
  if (sentTokens.length < 2) return true;

  const citedTexts: string[] = [];
  for (const c of params.claims) {
    if (c.sourceIds.some((sid) => params.citedSourceIds.includes(sid))) {
      citedTexts.push(c.text);
    }
  }
  for (const e of params.evidence) {
    if (params.citedSourceIds.includes(e.sourceId)) {
      citedTexts.push(e.claimText, e.exactQuote);
    }
  }
  for (const s of params.sources) {
    if (params.citedSourceIds.includes(s.id)) {
      citedTexts.push(s.title, s.snippet);
    }
  }

  const corpus = citedTexts.join(" ").toLowerCase();
  if (!corpus.trim()) return params.claims.length === 0 && (params.evidence?.length ?? 0) === 0;
  return sentTokens.some((tok) => corpus.includes(tok));
}

/**
 * Validates all inline citation markers ([S1], [1], etc.) in a generated report
 * against the verified source bibliography, traces statements back to claims & evidence
 * (ReportClaim[]), and removes sentences that relied solely on fabricated citations
 * rather than leaving uncited fabricated assertions behind.
 */
export function validateAndNormalizeReportCitations(params: {
  reportMarkdown: string;
  sources: ResearchSource[];
  claims: ResearchClaim[];
  evidence?: Evidence[];
}): {
  normalizedMarkdown: string;
  citedSourceIndices: number[];
  validation: CitationValidationSummary;
} {
  const validCount = params.sources.length;
  const invalidCitationIds: string[] = [];
  const citedSet = new Set<number>();
  const reportClaims: ReportClaim[] = [];
  let totalInlineCitations = 0;
  let removedUnsupportedStatements = 0;
  let ungroundedMaterialAssertions = 0;

  const allowedUrls = new Set(params.sources.map((s) => s.url));
  const allowedCanonicals = new Set(
    params.sources.map((s) => s.canonicalUrl).filter((u): u is string => Boolean(u))
  );

  const sectionLines = splitMarkdownIntoSectionSentences(params.reportMarkdown);
  const processedLines: string[] = [];

  for (const { sectionId, line } of sectionLines) {
    // Headings & blank lines pass through directly
    if (!line.trim() || /^#{1,6}\s+/.test(line.trim())) {
      processedLines.push(line);
      continue;
    }

    const isMetaSection =
      sectionId === "verified-sources" ||
      sectionId === "research-limitations" ||
      line.trim().startsWith(">");

    // Split line into sentences, keeping trailing inline citations [1]/[S1] attached to their sentence
    const sentences = line.split(/(?<=[.!?])\s+(?=[A-Z0-9]|\[(?!\s*(?:S)?\d+\]))/);
    const keptSentences: string[] = [];

    for (const sentence of sentences) {
      let sentValidCites = 0;
      let sentInvalidCites = 0;
      const sentCitationIds: string[] = [];

      let rewritten = sentence.replace(
        /\[(?:S)?(\d+)\](?!\()/g,
        (fullMatch, numStr: string) => {
          totalInlineCitations += 1;
          const num = Number.parseInt(numStr, 10);
          if (num >= 1 && num <= validCount) {
            citedSet.add(num);
            sentValidCites += 1;
            sentCitationIds.push(`[${num}]`);
            return `[${num}]`;
          }
          invalidCitationIds.push(fullMatch);
          sentInvalidCites += 1;
          return "";
        }
      );

      // Strip fabricated external URL links not in source store
      rewritten = rewritten.replace(
        /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g,
        (full, label: string, url: string) => {
          if (allowedUrls.has(url) || allowedCanonicals.has(url)) {
            return full;
          }
          removedUnsupportedStatements += 1;
          sentInvalidCites += 1;
          return label;
        }
      );

      // If sentence ONLY had fabricated citation(s) and zero valid citations, drop the unsupported sentence
      if (sentInvalidCites > 0 && sentValidCites === 0) {
        removedUnsupportedStatements += 1;
        reportClaims.push({
          reportSectionId: sectionId,
          claimId: "unmapped",
          evidenceIds: [],
          citationIds: [],
          validationStatus: "removed",
          validationReason: "Statement relied solely on invalid or unregistered citation(s).",
        });
        continue;
      }

      if (sentValidCites > 0) {
        // Trace cited sources back to claims & evidence
        const citedSourceIds = sentCitationIds
          .map((cid) => Number.parseInt(cid.replace(/[^\d]/g, ""), 10))
          .map((idx) => params.sources[idx - 1]?.id)
          .filter((id): id is string => Boolean(id));

        const matchedClaim = params.claims.find((c) =>
          c.sourceIds.some((sid) => citedSourceIds.includes(sid))
        );
        const topicalOk = hasTopicalSupportForSentence({
          sentence: rewritten,
          citedSourceIds,
          claims: params.claims,
          evidence: params.evidence ?? [],
          sources: params.sources,
        });

        reportClaims.push({
          reportSectionId: sectionId,
          claimId: matchedClaim?.id ?? "source-linked",
          evidenceIds: matchedClaim?.supportingEvidenceIds ?? [],
          citationIds: Array.from(new Set(sentCitationIds)),
          validationStatus: !topicalOk
            ? "unverified"
            : matchedClaim
              ? matchedClaim.verificationStatus === "supported"
                ? "verified"
                : "partially_verified"
              : "unverified",
          validationReason: !topicalOk
            ? "Cited source lacks supporting claim or topical evidence matching this assertion."
            : matchedClaim
              ? `Linked to claim ${matchedClaim.id} (${matchedClaim.verificationStatus})`
              : "Cited source exists, but no extracted claim record matched this sentence.",
        });
      } else if (
        validCount > 0 &&
        !isMetaSection &&
        /(\d+(?:\.\d+)?\s*(?:%|percent|ms|seconds?|kb|mb|gb|tb|usd|eur|gbp|inr)|[$€£₹]\s*\d)/i.test(
          rewritten
        )
      ) {
        ungroundedMaterialAssertions += 1;
        reportClaims.push({
          reportSectionId: sectionId,
          claimId: "uncited-quantitative",
          evidenceIds: [],
          citationIds: [],
          validationStatus: "unverified",
          validationReason: "Quantitative factual assertion in report body has no inline citation.",
        });
      }

      keptSentences.push(rewritten.replace(/ {2,}/g, " ").trim());
    }

    const joinedLine = keptSentences.filter(Boolean).join(" ");
    if (joinedLine) processedLines.push(joinedLine);
  }

  const validCitations = totalInlineCitations - invalidCitationIds.length;
  const uncitedClaimCount =
    params.claims.filter(
      (c) => c.verificationStatus === "unverified" || c.verificationStatus === "insufficient_evidence"
    ).length + ungroundedMaterialAssertions;

  const notes: string[] = [];
  if (invalidCitationIds.length > 0) {
    notes.push(
      `Removed ${invalidCitationIds.length} invalid citation marker(s) and ${removedUnsupportedStatements} unsupported statement(s).`
    );
  }
  if (validCount > 0 && validCitations === 0) {
    notes.push("Report contained no valid inline citation markers despite retrieved sources.");
  }

  return {
    normalizedMarkdown: processedLines.join("\n").replace(/\n{3,}/g, "\n\n").trim(),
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
      reportClaims,
    },
  };
}
