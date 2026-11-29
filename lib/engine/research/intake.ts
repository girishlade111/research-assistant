import {
  buildConfigForPreset,
  type ClarificationQuestion,
  type EditableResearchPlan,
  type IntakeAssessment,
  type ResearchIntakeRequest,
  type ResearchPlanDraftRecord,
  type ResearchPlanTaskDraft,
  type ResearchPresetId,
  type ResearchReportFormat,
  type ResearchRunConfig,
} from "../../core/research";
import type { EngineEnvConfig } from "../config";

const FORMAT_SECTIONS: Record<ResearchReportFormat, string[]> = {
  research_summary: [
    "Direct Answer",
    "Key Findings",
    "Evidence & Caveats",
    "References",
  ],
  detailed_report: [
    "Executive Summary",
    "Scope & Methodology",
    "Core Findings",
    "Cross-Source Verification & Contradictions",
    "Knowledge Gaps & Limitations",
    "References",
  ],
  academic_review: [
    "Abstract",
    "Research Questions",
    "Search & Inclusion Methodology",
    "Synthesis of Literature",
    "Contradictions, Bias & Methodological Limits",
    "Future Research Gaps",
    "References",
  ],
  technical_report: [
    "Summary & Architectural Verdict",
    "Specifications & Primary Documentation",
    "Implementation Trade-offs & Constraints",
    "Failure Modes & Security Considerations",
    "Verification Summary",
    "References",
  ],
  comparative_analysis: [
    "Executive Summary",
    "Comparison Criteria",
    "Option-by-Option Evidence",
    "Side-by-Side Comparison Matrix",
    "Trade-offs & Contextual Fit",
    "References",
  ],
  business_report: [
    "Executive Summary",
    "Key Findings & Drivers",
    "Risks, Constraints & Assumptions",
    "Actionable Implications",
    "References",
  ],
  market_report: [
    "Market Overview",
    "Demand & Adoption Signals",
    "Key Players & Landscape",
    "Risks & Regulatory Constraints",
    "References",
  ],
  competitive_analysis: [
    "Executive Summary",
    "Evaluation Dimensions",
    "Competitor Evidence Profiles",
    "Differentiation & Gaps",
    "References",
  ],
  case_study: [
    "Context & Background",
    "Approach & Implementation",
    "Observed Outcomes & Evidence",
    "Lessons & Limitations",
    "References",
  ],
  evidence_review: [
    "Review Scope",
    "Verified Evidence Summary",
    "Unsupported or Contested Claims",
    "Source Credibility Breakdown",
    "References",
  ],
  executive_briefing: [
    "Bottom Line Up Front",
    "Critical Evidence",
    "Risks & Open Questions",
    "Next Actions",
    "References",
  ],
  custom: [
    "Executive Summary",
    "Findings",
    "Verification & Limitations",
    "References",
  ],
};

export function suggestTitleFromQuestion(question: string, providedTitle?: string): string {
  const trimmedProvided = providedTitle?.trim();
  if (trimmedProvided) return trimmedProvided.slice(0, 140);
  const cleaned = question.replace(/\s+/g, " ").trim();
  const firstSentence = cleaned.split(/[.?!]\s+/)[0] || cleaned;
  return firstSentence.slice(0, 90) || "Untitled Research";
}

export function inferSuggestedPreset(intake: ResearchIntakeRequest): ResearchPresetId {
  if (intake.sourceMode === "documents" || (intake.attachmentIds?.length && !intake.manualUrls?.length)) {
    if (intake.preset === "custom" || intake.preset === "document") return intake.preset;
    return "document";
  }
  const q = intake.question.toLowerCase();
  if (intake.preset && intake.preset !== "standard") return intake.preset;
  if (/\b(vs\.?|versus|compare|comparison|trade[\s-]?off)\b/.test(q)) return "comparative";
  if (/\b(paper|arxiv|doi|peer[\s-]?reviewed|literature|meta[\s-]?analysis|study)\b/.test(q)) {
    return "academic";
  }
  if (/\b(rfc|spec|architecture|benchmark|sdk|api|protocol|kernel|cve)\b/.test(q)) {
    return "technical";
  }
  if (q.split(/\s+/).length <= 5) return "quick";
  return intake.preset || "standard";
}

export function assessResearchIntake(intake: ResearchIntakeRequest): IntakeAssessment {
  const suggestedTitle = suggestTitleFromQuestion(intake.question, intake.title);
  const suggestedPreset = inferSuggestedPreset(intake);

  if (
    intake.skippedClarification ||
    (intake.clarificationAnswers && Object.keys(intake.clarificationAnswers).length > 0)
  ) {
    return {
      needsClarification: false,
      clarityReason: intake.skippedClarification
        ? "Clarification skipped by user; proceeding with intake configuration."
        : "Clarification responses received.",
      questions: [],
      suggestedTitle,
      suggestedPreset,
    };
  }

  const trimmed = intake.question.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const hasComparativeCue = /\b(compare|vs\.?|versus|best|better|which)\b/i.test(trimmed);
  const hasTimeCue = /\b(202\d|latest|recent|current|history|since|between)\b/i.test(trimmed) ||
    Boolean(intake.dateFrom || intake.dateTo);
  const questions: ClarificationQuestion[] = [];

  if (wordCount < 6 && !intake.scope && !intake.objective) {
    questions.push({
      id: "scope",
      question: "What specific scope or outcome should this investigation prioritize?",
      rationale: "Short prompts often span multiple domains or depth levels.",
      options: [
        "Core factual overview",
        "Technical architecture & benchmarks",
        "Decision-oriented comparison",
      ],
      required: false,
    });
  }

  if (hasComparativeCue && (!intake.constraints || intake.constraints.length === 0)) {
    questions.push({
      id: "criteria",
      question: "Which evaluation criteria matter most for the comparison?",
      rationale: "Clear comparison axes keep retrieval focused on verified metrics.",
      options: ["Performance & cost", "Security & reliability", "Developer experience & ecosystem"],
      required: false,
    });
  }

  if (!hasTimeCue && suggestedPreset !== "document") {
    questions.push({
      id: "timeframe",
      question: "Should evidence focus on recent releases or include historical context?",
      rationale: "Time bounds prevent mixing outdated versions with current facts.",
      options: ["Recent / current state only", "Include historical evolution"],
      required: false,
    });
  }

  const needsClarification = questions.length > 0;
  return {
    needsClarification,
    clarityReason: needsClarification
      ? "Optional clarification questions can sharpen scope, criteria, or time bounds."
      : "Research question provides sufficient objective and constraints.",
    questions: questions.slice(0, 3),
    suggestedTitle,
    suggestedPreset,
  };
}

export function clampConfigToServerPolicy(
  config: ResearchRunConfig,
  env?: Partial<EngineEnvConfig>
): ResearchRunConfig {
  const maxSearchConcurrency = Math.max(1, env?.maxSearchConcurrency ?? 2);
  const maxCrawlConcurrency = Math.max(1, env?.maxCrawlConcurrency ?? 2);
  const maxTokenCap = Math.min(
    240_000,
    Math.max(8192, (env?.maxTotalInputTokens ?? 180_000) + (env?.maxTotalOutputTokens ?? 60_000))
  );

  return {
    ...config,
    crawlConcurrency:
      config.sourceMode === "documents"
        ? 0
        : Math.max(1, Math.min(maxCrawlConcurrency, config.crawlConcurrency)),
    maxSearchQueries:
      config.sourceMode === "documents"
        ? 0
        : Math.max(1, Math.min(20, Math.max(maxSearchConcurrency, config.maxSearchQueries))),
    maxTokenBudget: Math.min(config.maxTokenBudget, maxTokenCap),
  };
}

function buildSearchSubQuestions(
  intake: ResearchIntakeRequest,
  config: ResearchRunConfig
): EditableResearchPlan["subQuestions"] {
  const answersText = intake.clarificationAnswers
    ? Object.entries(intake.clarificationAnswers)
        .filter(([, v]) => v.trim().length > 0)
        .map(([k, v]) => `${k}: ${v.trim()}`)
        .join("; ")
    : "";

  const baseQuestion = intake.question.trim();
  const focusSuffix = intake.geographicFocus ? ` (${intake.geographicFocus})` : "";
  const timeSuffix =
    intake.dateFrom || intake.dateTo
      ? ` [${intake.dateFrom ?? "start"} to ${intake.dateTo ?? "present"}]`
      : "";

  const items: EditableResearchPlan["subQuestions"] = [
    {
      id: "sq-1",
      question: `Core evidence & definitions for: ${baseQuestion}${focusSuffix}${timeSuffix}`,
      priority: 1,
      required: true,
      queries: [baseQuestion, `${baseQuestion} primary sources documentation`].slice(0, 2),
    },
  ];

  if (config.sourceMode !== "documents" && config.maxRounds >= 2) {
    items.push({
      id: "sq-2",
      question:
        intake.preset === "comparative" || config.reportFormat === "comparative_analysis"
          ? `Key evaluation metrics, trade-offs, and verified benchmarks for: ${baseQuestion}`
          : `Supporting data, recent updates, and independent corroboration for: ${baseQuestion}`,
      priority: 2,
      required: true,
      queries: [
        `${baseQuestion} benchmarks analysis trade-offs`,
        `${baseQuestion} independent review evidence`,
      ],
    });
  }

  if (answersText) {
    items.push({
      id: "sq-3",
      question: `Targeted investigation addressing operator clarifications (${answersText})`,
      priority: 3,
      required: false,
      queries: [`${baseQuestion} ${answersText}`.slice(0, 220)],
    });
  } else if (config.maxSelectedSources >= 12) {
    items.push({
      id: "sq-3",
      question: `Contradictions, limitations, and edge cases around: ${baseQuestion}`,
      priority: 3,
      required: false,
      queries: [`${baseQuestion} limitations criticism issues`],
    });
  }

  return items;
}

export function buildPlanDraftFromIntake(
  intake: ResearchIntakeRequest,
  serverEnv?: Partial<EngineEnvConfig>
): {
  title: string;
  plan: EditableResearchPlan;
  estimatedWorkload: ResearchPlanDraftRecord["estimatedWorkload"];
} {
  const title = suggestTitleFromQuestion(intake.question, intake.title);
  const rawConfig = buildConfigForPreset(intake.preset ?? "standard", {
    ...intake.configOverrides,
    ...(intake.reportFormat ? { reportFormat: intake.reportFormat } : {}),
    ...(intake.outputLanguage ? { language: intake.outputLanguage } : {}),
    ...(intake.sourceMode ? { sourceMode: intake.sourceMode } : {}),
    ...(intake.geographicFocus ? { geographicFocus: intake.geographicFocus } : {}),
    ...(intake.dateFrom ? { dateFrom: intake.dateFrom } : {}),
    ...(intake.dateTo ? { dateTo: intake.dateTo } : {}),
    ...(intake.preferredDomains ? { preferredDomains: intake.preferredDomains } : {}),
    ...(intake.excludedDomains ? { excludedDomains: intake.excludedDomains } : {}),
  });

  const config = clampConfigToServerPolicy(rawConfig, serverEnv);
  const subQuestions = buildSearchSubQuestions(intake, config);

  const tasks: ResearchPlanTaskDraft[] = [];
  const docTaskIds: string[] = [];

  if ((intake.attachmentIds?.length ?? 0) > 0 || (intake.manualUrls?.length ?? 0) > 0 || config.sourceMode === "documents") {
    const docTaskId = "task-doc-1";
    docTaskIds.push(docTaskId);
    tasks.push({
      id: docTaskId,
      title: "Ingest & index attached documents / manual URLs",
      description:
        "Extract grounded text chunks from user attachments and SSRF-validated manual URLs.",
      taskType: "document",
      expectedSourceTypes: ["uploaded_document", "manual_url"],
      dependsOn: [],
      queries: intake.manualUrls ?? [],
      priority: 10,
    });
  }

  const searchTaskIds: string[] = [];
  if (config.sourceMode !== "documents") {
    for (const [idx, sq] of subQuestions.entries()) {
      const taskId = `task-search-${idx + 1}`;
      searchTaskIds.push(taskId);
      tasks.push({
        id: taskId,
        title: `Discover & crawl sources for ${sq.id.toUpperCase()}`,
        description: sq.question,
        taskType: "search",
        questionId: sq.id,
        expectedSourceTypes: config.includeAcademicSources
          ? ["official_docs", "academic", "web"]
          : ["official_docs", "web"],
        dependsOn: docTaskIds,
        queries: sq.queries,
        priority: 20 + idx * 5,
      });
    }
  }

  const verifyDependsOn = [...docTaskIds, ...searchTaskIds];
  tasks.push({
    id: "task-verify-1",
    title: "Extract evidence quotes, verify claims & check contradictions",
    description:
      "Run exact-quote containment checks, independent source counting, credibility categorization, and contradiction analysis.",
    taskType: "verification",
    expectedSourceTypes: ["evidence"],
    dependsOn: verifyDependsOn,
    queries: [],
    priority: 80,
  });

  tasks.push({
    id: "task-synth-1",
    title: "Synthesize citation-validated final report",
    description: `Draft ${config.reportFormat} with ${config.citationStyle} citations and fail-closed verification gate.`,
    taskType: "synthesis",
    expectedSourceTypes: ["verified_claims"],
    dependsOn: ["task-verify-1"],
    queries: [],
    priority: 95,
  });

  const constraints = [...(intake.constraints ?? [])];
  if (intake.dateFrom || intake.dateTo) {
    constraints.push(`Date range: ${intake.dateFrom ?? "any"} to ${intake.dateTo ?? "present"}`);
  }
  if (intake.geographicFocus) {
    constraints.push(`Geography: ${intake.geographicFocus}`);
  }
  if (intake.instructions?.trim()) {
    constraints.push(`Operator instructions: ${intake.instructions.trim()}`);
  }
  if (config.excludedDomains.length > 0) {
    constraints.push(`Excluded domains: ${config.excludedDomains.join(", ")}`);
  }

  const sourcePreferences: string[] = [];
  if (config.preferredDomains.length > 0) {
    sourcePreferences.push(`Prefer domains: ${config.preferredDomains.join(", ")}`);
  }
  if (config.includeAcademicSources) {
    sourcePreferences.push("Include academic search adapters (arXiv, Crossref, OpenAlex)");
  }
  sourcePreferences.push(`Source quality preference: ${config.sourceQualityPreference}`);
  sourcePreferences.push(`Source mode: ${config.sourceMode}`);

  const plan: EditableResearchPlan = {
    objective:
      intake.objective?.trim() ||
      `Investigate "${intake.question.trim()}" using verifiable, cited primary and secondary sources.`,
    scope:
      intake.scope?.trim() ||
      `Preset=${config.preset}, rounds<=${config.maxRounds}, selectedSources<=${config.maxSelectedSources}, mode=${config.sourceMode}.`,
    methodology:
      config.sourceMode === "documents"
        ? "Corpus-only analysis from attached files and manual sources with exact quote verification."
        : "Bounded multi-round search -> SSRF-safe crawl -> deterministic quote & claim verification -> citation-checked report synthesis.",
    language: config.language,
    constraints,
    expectedDeliverables: [
      `${config.reportFormat} (${config.reportLength})`,
      `Bibliography styled as ${config.citationStyle}`,
      "Verified evidence ledger, claim statuses, and contradiction notes",
    ],
    reportSections: FORMAT_SECTIONS[config.reportFormat] ?? FORMAT_SECTIONS.detailed_report,
    completionCriteria: [
      "Answer required sub-questions with verified quotes",
      "Surface contradictions and explicit knowledge gaps",
      "Pass fail-closed citation validation before marking COMPLETED",
    ],
    sourcePreferences,
    subQuestions,
    tasks,
    config,
  };

  const secLow = Math.max(15, Math.round((config.maxDurationMs / 1000) * 0.25));
  const secHigh = Math.round(config.maxDurationMs / 1000);
  const estimatedDurationRange =
    secHigh < 120
      ? `Approx. ${secLow}-${secHigh} seconds (upper bound ${secHigh}s)`
      : `Approx. ${Math.max(1, Math.round(secLow / 60))}-${Math.max(1, Math.round(secHigh / 60))} minutes (hard cap ${secHigh}s)`;

  return {
    title,
    plan,
    estimatedWorkload: {
      taskCount: tasks.length,
      maxRounds: config.maxRounds,
      maxSearchQueries: config.maxSearchQueries,
      maxSources: config.maxSelectedSources,
      estimatedDurationRange,
      estimatedCostNote: `Bounded by maxModelCalls=${config.maxModelCalls} and maxTokenBudget=${config.maxTokenBudget}; actual usage depends on provider pricing and is logged per call.`,
    },
  };
}
