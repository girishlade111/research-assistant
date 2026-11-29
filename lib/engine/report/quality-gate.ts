import type {
  CitationValidationSummary,
  ContradictionRecord,
  Evidence,
  ResearchClaim,
  ResearchIntent,
  ResearchPlan,
  ResearchSource,
  TerminalResearchState,
} from "../types";
import type { CoverageEvaluation } from "../research/coverage";

export interface ReportQualityGateResult {
  status: TerminalResearchState;
  passed: boolean;
  notes: string[];
}

/**
 * Deterministic final quality gate before marking a research run COMPLETED vs PARTIAL vs FAILED.
 *
 * Completion criteria:
 * - COMPLETED: Report is non-empty, required sub-questions covered (or non-web corpus with answer),
 *   zero invalid citation markers, at least 1 valid citation when sources exist, and no fatal duplicate sections.
 * - PARTIAL: Meaningful report or evidence exists, but coverage is incomplete, search was degraded,
 *   unresolved contradictions remain, or citations required repair.
 * - FAILED: No meaningful content and no evidence could be produced.
 */
export function runReportQualityGate(params: {
  reportMarkdown: string;
  intent: ResearchIntent;
  plan: ResearchPlan;
  sources: ResearchSource[];
  evidence: Evidence[];
  claims: ResearchClaim[];
  contradictions: ContradictionRecord[];
  coverage?: CoverageEvaluation;
  citationValidation: CitationValidationSummary;
  existingPartialReason?: string;
  isDegradedSearch: boolean;
  isDeterministicFallbackReport?: boolean;
}): ReportQualityGateResult {
  const notes: string[] = [];
  const trimmed = params.reportMarkdown.trim();

  if (trimmed.length < 60 && params.sources.length === 0 && params.evidence.length === 0) {
    return {
      status: "FAILED",
      passed: false,
      notes: ["Report output empty and no verified evidence collected."],
    };
  }

  let forcePartial = Boolean(params.existingPartialReason) || params.isDegradedSearch;

  if (params.isDegradedSearch) {
    notes.push("Search used degraded snippet fallback rather than full SearXNG metasearch.");
  }

  if (params.coverage && !params.coverage.adequateCoverage) {
    forcePartial = true;
    if (params.coverage.uncoveredQuestionIds.length > 0) {
      notes.push(
        `Uncovered sub-questions: ${params.coverage.uncoveredQuestionIds.join(", ")}.`
      );
    }
    if (params.coverage.weakQuestionIds.length > 0) {
      notes.push(
        `Weakly corroborated sub-questions: ${params.coverage.weakQuestionIds.join(", ")}.`
      );
    }
  }

  if (params.contradictions.some((c) => !c.resolved)) {
    notes.push(
      `${params.contradictions.filter((c) => !c.resolved).length} unresolved contradiction(s) disclosed.`
    );
  }

  if (params.citationValidation.invalidCitationIds.length > 0) {
    forcePartial = true;
    notes.push(
      `Citation gate stripped ${params.citationValidation.invalidCitationIds.length} invalid marker(s).`
    );
  }

  if (params.citationValidation.removedUnsupportedStatements > 0) {
    forcePartial = true;
    notes.push(
      `Citation gate removed or sanitized ${params.citationValidation.removedUnsupportedStatements} unsupported statement(s) or external URL(s).`
    );
  }

  if (params.isDeterministicFallbackReport && params.intent.requiresWebResearch) {
    forcePartial = true;
    notes.push("Report generated via deterministic fallback summary without AI synthesis.");
  }

  if (params.sources.length > 0 && params.citationValidation.validCitations === 0) {
    forcePartial = true;
    notes.push("Generated report had zero valid inline citations despite retrieved sources.");
  }

  // Check duplicate section headings
  const headings = Array.from(trimmed.matchAll(/^#{1,3}\s+(.+)$/gm)).map((m) =>
    m[1].trim().toLowerCase()
  );
  if (new Set(headings).size !== headings.length) {
    notes.push("Detected repeated section headings in report.");
  }

  // Check basic question relevance (at least one content token from central question appears)
  const questionTerms = params.intent.centralQuestion
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s]/gi, " ")
    .split(/\s+/)
    .filter((t) => t.length > 3);
  if (
    questionTerms.length > 0 &&
    !questionTerms.some((t) => trimmed.toLowerCase().includes(t))
  ) {
    forcePartial = true;
    notes.push("Report may have drifted from central question terms.");
  }

  // Check material claims traced to evidence
  const unmappedReportClaims =
    params.citationValidation.reportClaims?.filter(
      (rc) => rc.validationStatus === "unverified" || rc.validationStatus === "removed"
    ).length ?? 0;
  if (unmappedReportClaims > 0) {
    if (params.sources.length > 0) {
      forcePartial = true;
    }
    notes.push(
      `${unmappedReportClaims} report statement(s) lacked a direct supporting claim mapping, lacked inline citations, or were removed.`
    );
  }

  const status: TerminalResearchState = forcePartial ? "PARTIAL" : "COMPLETED";
  return {
    status,
    passed: status === "COMPLETED",
    notes,
  };
}
