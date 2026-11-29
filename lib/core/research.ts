import type {
  CitationValidationSummary,
  PipelineTaskStage,
  SearchMode,
} from "../engine/types";

export const RESEARCH_PRESET_IDS = [
  "quick",
  "standard",
  "deep",
  "exhaustive",
  "academic",
  "technical",
  "document",
  "comparative",
  "custom",
] as const;

export type ResearchPresetId = (typeof RESEARCH_PRESET_IDS)[number];

export const RESEARCH_REPORT_FORMATS = [
  "research_summary",
  "detailed_report",
  "academic_review",
  "technical_report",
  "comparative_analysis",
  "business_report",
  "market_report",
  "competitive_analysis",
  "case_study",
  "evidence_review",
  "executive_briefing",
  "custom",
] as const;

export type ResearchReportFormat = (typeof RESEARCH_REPORT_FORMATS)[number];

export const CITATION_FORMAT_STYLES = [
  "numbered",
  "apa",
  "mla",
  "chicago",
  "ieee",
] as const;

export type CitationFormatStyle = (typeof CITATION_FORMAT_STYLES)[number];

export type SourceMode = "web" | "documents" | "hybrid";

export interface ResearchRunConfig {
  preset: ResearchPresetId;
  searchMode: SearchMode;
  sourceMode: SourceMode;
  maxRounds: number;
  maxSearchQueries: number;
  maxCrawlAttempts: number;
  maxSelectedSources: number;
  maxSourcesPerDomain: number;
  maxModelCalls: number;
  maxTokenBudget: number;
  maxDurationMs: number;
  crawlConcurrency: number;
  reportFormat: ResearchReportFormat;
  reportLength: "concise" | "standard" | "comprehensive";
  citationStyle: CitationFormatStyle;
  sourceQualityPreference: "balanced" | "primary_first" | "academic_only";
  language: string;
  geographicFocus?: string;
  dateFrom?: string;
  dateTo?: string;
  preferredDomains: string[];
  excludedDomains: string[];
  includeAcademicSources: boolean;
  stageModels?: Partial<Record<PipelineTaskStage, string>>;
}

export interface ResearchPresetDefinition {
  id: ResearchPresetId;
  label: string;
  description: string;
  requiresDockerWeb: boolean;
  config: Omit<ResearchRunConfig, "preferredDomains" | "excludedDomains">;
}

export const RESEARCH_PRESETS: Record<ResearchPresetId, ResearchPresetDefinition> = {
  quick: {
    id: "quick",
    label: "Quick Research",
    description: "Small source budget for fast evidence-backed answers.",
    requiresDockerWeb: true,
    config: {
      preset: "quick",
      searchMode: "deep",
      sourceMode: "hybrid",
      maxRounds: 1,
      maxSearchQueries: 4,
      maxCrawlAttempts: 6,
      maxSelectedSources: 5,
      maxSourcesPerDomain: 2,
      maxModelCalls: 6,
      maxTokenBudget: 48_000,
      maxDurationMs: 90_000,
      crawlConcurrency: 2,
      reportFormat: "research_summary",
      reportLength: "concise",
      citationStyle: "numbered",
      sourceQualityPreference: "balanced",
      language: "auto",
      includeAcademicSources: false,
    },
  },
  standard: {
    id: "standard",
    label: "Standard Research",
    description: "Balanced web search, crawling, and structured report synthesis.",
    requiresDockerWeb: true,
    config: {
      preset: "standard",
      searchMode: "deep",
      sourceMode: "hybrid",
      maxRounds: 2,
      maxSearchQueries: 8,
      maxCrawlAttempts: 16,
      maxSelectedSources: 12,
      maxSourcesPerDomain: 3,
      maxModelCalls: 12,
      maxTokenBudget: 120_000,
      maxDurationMs: 180_000,
      crawlConcurrency: 2,
      reportFormat: "detailed_report",
      reportLength: "standard",
      citationStyle: "numbered",
      sourceQualityPreference: "balanced",
      language: "auto",
      includeAcademicSources: true,
    },
  },
  deep: {
    id: "deep",
    label: "Deep Research",
    description: "Iterative multi-round investigation with full verification and contradiction checks.",
    requiresDockerWeb: true,
    config: {
      preset: "deep",
      searchMode: "pro",
      sourceMode: "hybrid",
      maxRounds: 3,
      maxSearchQueries: 18,
      maxCrawlAttempts: 36,
      maxSelectedSources: 24,
      maxSourcesPerDomain: 3,
      maxModelCalls: 22,
      maxTokenBudget: 180_000,
      maxDurationMs: 360_000,
      crawlConcurrency: 2,
      reportFormat: "detailed_report",
      reportLength: "comprehensive",
      citationStyle: "numbered",
      sourceQualityPreference: "primary_first",
      language: "auto",
      includeAcademicSources: true,
    },
  },
  exhaustive: {
    id: "exhaustive",
    label: "Exhaustive Research",
    description: "Maximum bounded source coverage and cross-verification within server caps.",
    requiresDockerWeb: true,
    config: {
      preset: "exhaustive",
      searchMode: "pro",
      sourceMode: "hybrid",
      maxRounds: 3,
      maxSearchQueries: 20,
      maxCrawlAttempts: 45,
      maxSelectedSources: 30,
      maxSourcesPerDomain: 3,
      maxModelCalls: 25,
      maxTokenBudget: 180_000,
      maxDurationMs: 420_000,
      crawlConcurrency: 2,
      reportFormat: "detailed_report",
      reportLength: "comprehensive",
      citationStyle: "numbered",
      sourceQualityPreference: "primary_first",
      language: "auto",
      includeAcademicSources: true,
    },
  },
  academic: {
    id: "academic",
    label: "Academic Research",
    description: "Prioritizes arXiv, Crossref, OpenAlex, and peer-reviewed sources with APA/IEEE citations.",
    requiresDockerWeb: false,
    config: {
      preset: "academic",
      searchMode: "pro",
      sourceMode: "hybrid",
      maxRounds: 2,
      maxSearchQueries: 12,
      maxCrawlAttempts: 24,
      maxSelectedSources: 18,
      maxSourcesPerDomain: 4,
      maxModelCalls: 16,
      maxTokenBudget: 150_000,
      maxDurationMs: 300_000,
      crawlConcurrency: 2,
      reportFormat: "academic_review",
      reportLength: "comprehensive",
      citationStyle: "apa",
      sourceQualityPreference: "academic_only",
      language: "auto",
      includeAcademicSources: true,
    },
  },
  technical: {
    id: "technical",
    label: "Technical Research",
    description: "Prioritizes official docs, RFCs, specifications, and engineering repositories.",
    requiresDockerWeb: true,
    config: {
      preset: "technical",
      searchMode: "pro",
      sourceMode: "hybrid",
      maxRounds: 2,
      maxSearchQueries: 14,
      maxCrawlAttempts: 24,
      maxSelectedSources: 18,
      maxSourcesPerDomain: 4,
      maxModelCalls: 16,
      maxTokenBudget: 150_000,
      maxDurationMs: 300_000,
      crawlConcurrency: 2,
      reportFormat: "technical_report",
      reportLength: "standard",
      citationStyle: "ieee",
      sourceQualityPreference: "primary_first",
      language: "auto",
      includeAcademicSources: false,
    },
  },
  document: {
    id: "document",
    label: "Document Research",
    description: "Analyzes uploaded attachments locally as primary corpus without requiring Docker.",
    requiresDockerWeb: false,
    config: {
      preset: "document",
      searchMode: "corpus",
      sourceMode: "documents",
      maxRounds: 1,
      maxSearchQueries: 0,
      maxCrawlAttempts: 0,
      maxSelectedSources: 0,
      maxSourcesPerDomain: 10,
      maxModelCalls: 8,
      maxTokenBudget: 120_000,
      maxDurationMs: 180_000,
      crawlConcurrency: 0,
      reportFormat: "evidence_review",
      reportLength: "standard",
      citationStyle: "numbered",
      sourceQualityPreference: "primary_first",
      language: "auto",
      includeAcademicSources: false,
    },
  },
  comparative: {
    id: "comparative",
    label: "Comparative Research",
    description: "Structured side-by-side comparison across subjects, criteria, and cited evidence.",
    requiresDockerWeb: true,
    config: {
      preset: "comparative",
      searchMode: "pro",
      sourceMode: "hybrid",
      maxRounds: 2,
      maxSearchQueries: 14,
      maxCrawlAttempts: 24,
      maxSelectedSources: 18,
      maxSourcesPerDomain: 3,
      maxModelCalls: 16,
      maxTokenBudget: 150_000,
      maxDurationMs: 300_000,
      crawlConcurrency: 2,
      reportFormat: "comparative_analysis",
      reportLength: "standard",
      citationStyle: "numbered",
      sourceQualityPreference: "primary_first",
      language: "auto",
      includeAcademicSources: true,
    },
  },
  custom: {
    id: "custom",
    label: "Custom Research",
    description: "Custom depth, domain filters, and budget settings bounded by server policy.",
    requiresDockerWeb: true,
    config: {
      preset: "custom",
      searchMode: "deep",
      sourceMode: "hybrid",
      maxRounds: 2,
      maxSearchQueries: 10,
      maxCrawlAttempts: 18,
      maxSelectedSources: 14,
      maxSourcesPerDomain: 3,
      maxModelCalls: 14,
      maxTokenBudget: 140_000,
      maxDurationMs: 240_000,
      crawlConcurrency: 2,
      reportFormat: "detailed_report",
      reportLength: "standard",
      citationStyle: "numbered",
      sourceQualityPreference: "balanced",
      language: "auto",
      includeAcademicSources: true,
    },
  },
};

export function buildConfigForPreset(
  preset: ResearchPresetId,
  overrides?: Partial<ResearchRunConfig>
): ResearchRunConfig {
  const base = RESEARCH_PRESETS[preset]?.config ?? RESEARCH_PRESETS.standard.config;
  const merged: ResearchRunConfig = {
    ...base,
    preferredDomains: [],
    excludedDomains: [],
    ...overrides,
    preset,
  };
  // Enforce non-negative bounded invariants cleanly
  return {
    ...merged,
    maxRounds: Math.max(1, Math.min(3, Math.round(merged.maxRounds))),
    maxSearchQueries:
      merged.sourceMode === "documents"
        ? 0
        : Math.max(1, Math.min(20, Math.round(merged.maxSearchQueries))),
    maxCrawlAttempts:
      merged.sourceMode === "documents"
        ? 0
        : Math.max(0, Math.min(45, Math.round(merged.maxCrawlAttempts))),
    maxSelectedSources:
      merged.sourceMode === "documents"
        ? 0
        : Math.max(0, Math.min(30, Math.round(merged.maxSelectedSources))),
    maxSourcesPerDomain: Math.max(1, Math.min(10, Math.round(merged.maxSourcesPerDomain))),
    maxModelCalls: Math.max(2, Math.min(25, Math.round(merged.maxModelCalls))),
    maxTokenBudget: Math.max(8192, Math.min(240_000, Math.round(merged.maxTokenBudget))),
    maxDurationMs: Math.max(30_000, Math.min(420_000, Math.round(merged.maxDurationMs))),
    crawlConcurrency: Math.max(0, Math.min(4, Math.round(merged.crawlConcurrency))),
    preferredDomains: Array.from(
      new Set((merged.preferredDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean))
    ),
    excludedDomains: Array.from(
      new Set((merged.excludedDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean))
    ),
  };
}

// ── Intake, Clarification & Plan Drafts ────────────────────────

export interface ClarificationQuestion {
  id: string;
  question: string;
  rationale: string;
  options?: string[];
  required?: boolean;
}

export interface ResearchIntakeRequest {
  title?: string;
  question: string;
  objective?: string;
  scope?: string;
  constraints?: string[];
  audience?: string;
  outputLanguage?: string;
  reportFormat?: ResearchReportFormat;
  geographicFocus?: string;
  dateFrom?: string;
  dateTo?: string;
  preset: ResearchPresetId;
  sourceMode?: SourceMode;
  preferredDomains?: string[];
  excludedDomains?: string[];
  manualUrls?: string[];
  attachmentIds?: string[];
  instructions?: string;
  clarificationAnswers?: Record<string, string>;
  skippedClarification?: boolean;
  configOverrides?: Partial<ResearchRunConfig>;
}

export interface IntakeAssessment {
  needsClarification: boolean;
  clarityReason: string;
  questions: ClarificationQuestion[];
  suggestedTitle: string;
  suggestedPreset: ResearchPresetId;
}

export type PlanDraftStatus =
  | "DRAFT"
  | "AWAITING_APPROVAL"
  | "APPROVED"
  | "EXECUTING"
  | "COMPLETED"
  | "CANCELLED"
  | "SUPERSEDED";

export interface ResearchPlanTaskDraft {
  id: string;
  title: string;
  description: string;
  taskType: "search" | "document" | "verification" | "synthesis" | "follow_up";
  questionId?: string;
  expectedSourceTypes: string[];
  dependsOn: string[];
  queries: string[];
  priority: number;
}

export interface EditableResearchPlan {
  objective: string;
  scope: string;
  methodology: string;
  language: string;
  constraints: string[];
  expectedDeliverables: string[];
  reportSections: string[];
  completionCriteria: string[];
  sourcePreferences: string[];
  subQuestions: Array<{
    id: string;
    question: string;
    priority: number;
    required: boolean;
    queries: string[];
  }>;
  tasks: ResearchPlanTaskDraft[];
  config: ResearchRunConfig;
}

export interface ResearchPlanDraftRecord {
  id: string;
  ownerScope: string;
  workspaceId?: string;
  projectId?: string;
  conversationId?: string;
  parentPlanId?: string;
  title: string;
  status: PlanDraftStatus;
  version: number;
  intake: ResearchIntakeRequest;
  plan: EditableResearchPlan;
  approvedSnapshot?: EditableResearchPlan;
  approvedAt?: string;
  researchId?: string;
  estimatedWorkload: {
    taskCount: number;
    maxRounds: number;
    maxSearchQueries: number;
    maxSources: number;
    estimatedDurationRange: string;
    estimatedCostNote: string;
  };
  createdAt: string;
  updatedAt: string;
}

// ── Executable Task Graph ──────────────────────────────────────

export type ResearchTaskStatus =
  | "PENDING"
  | "READY"
  | "RUNNING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED"
  | "SKIPPED"
  | "CANCELLED";

export interface ResearchTaskRecord {
  id: string;
  researchId: string;
  planTaskId: string;
  ownerScope: string;
  title: string;
  description: string;
  taskType: "search" | "document" | "verification" | "synthesis" | "follow_up";
  dependsOn: string[];
  status: ResearchTaskStatus;
  attemptCount: number;
  sourceIds: string[];
  evidenceIds: string[];
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

// ── Annotations, Bookmarks & Report Versioning ─────────────────

export interface ResearchAnnotationRecord {
  id: string;
  ownerScope: string;
  researchId: string;
  targetType: "run" | "source" | "evidence" | "claim";
  targetId: string;
  bookmarked: boolean;
  inclusionState?: "included" | "excluded";
  note?: string;
  updatedAt: string;
}

export interface ResearchReportVersionRecord {
  id: string;
  researchId: string;
  ownerScope: string;
  versionNumber: number;
  authorKind: "ai" | "user";
  title: string;
  markdown: string;
  reportFormat: ResearchReportFormat;
  needsReview: boolean;
  citationValidation?: CitationValidationSummary;
  changeNote?: string;
  createdAt: string;
}
