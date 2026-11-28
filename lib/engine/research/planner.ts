import { z } from "zod";
import type {
  ApiKeys,
  BudgetLimits,
  ResearchIntent,
  ResearchPlan,
  ResearchQuestion,
} from "../types";
import type { ResearchBudgetManager } from "../budget/tracker";
import { completeStructuredJson } from "../providers";
import { PLANNING_SYSTEM_PROMPT } from "../prompts/research";
import { deduplicateQueries } from "../search/normalization";
import { sanitizeProposedSearchQuery } from "../security/prompt-defense";

const PlannerQuestionSchema = z.object({
  id: z.string().min(1),
  question: z.string().min(4),
  priority: z.number().int().min(1).max(10).default(1),
  required: z.boolean().default(true),
  queries: z.array(z.string().min(2)).min(1),
});

const PlannerOutputSchema = z.object({
  objective: z.string().min(3),
  scope: z.string().min(3),
  language: z.string().min(1).default("English"),
  sourcePreferences: z.array(z.string()).default(["official_docs", "academic"]),
  freshnessRequirement: z.string().nullable().optional(),
  reportSections: z
    .array(z.string())
    .default(["Executive Summary", "Key Findings", "Detailed Analysis", "Conclusion"]),
  completionCriteria: z.array(z.string()).default(["Verify key claims with primary sources"]),
  subQuestions: z.array(PlannerQuestionSchema).min(1),
});

export function buildDeterministicFallbackPlan(
  intent: ResearchIntent,
  limits: BudgetLimits,
  reason?: string
): ResearchPlan {
  const maxQ = Math.max(1, limits.maxQuestions);
  const subQuestions: ResearchQuestion[] = [];
  const currentYear = new Date().getFullYear();
  const dateSuffix =
    intent.freshnessRequirement || intent.researchKind === "current_info"
      ? ` ${intent.dateConstraints[0] ?? currentYear}`
      : "";

  if (intent.comparisons.length >= 2) {
    const [a, b] = intent.comparisons;
    subQuestions.push(
      {
        id: "q1",
        question: `What are the core architecture, capabilities, and official specifications of ${a}?`,
        priority: 1,
        required: true,
        queries: [
          `${a} official documentation architecture features${dateSuffix}`,
          `${a} release notes specifications limitations`,
        ],
      },
      {
        id: "q2",
        question: `What are the core architecture, capabilities, and official specifications of ${b}?`,
        priority: 1,
        required: true,
        queries: [
          `${b} official documentation architecture features${dateSuffix}`,
          `${b} release notes specifications limitations`,
        ],
      },
      {
        id: "q3",
        question: `How do ${a} and ${b} compare across performance, reliability, ecosystem, and operational trade-offs?`,
        priority: 2,
        required: true,
        queries: [
          `${a} vs ${b} benchmark performance comparison${dateSuffix}`,
          `${a} vs ${b} architecture trade-offs use cases`,
        ],
      },
      {
        id: "q4",
        question: `What documented constraints, incompatibilities, or migration caveats apply to ${a} and ${b}?`,
        priority: 3,
        required: false,
        queries: [`${a} ${b} limitations known issues caveats`],
      }
    );
  } else if (intent.researchKind === "academic" || intent.researchKind === "scientific") {
    subQuestions.push(
      {
        id: "q1",
        question: `What peer-reviewed studies or primary scientific findings establish the baseline for: ${intent.centralQuestion}?`,
        priority: 1,
        required: true,
        queries: [
          `${intent.centralQuestion} systematic review peer reviewed`,
          `${intent.centralQuestion} arxiv doi methodology`,
        ],
      },
      {
        id: "q2",
        question: `What empirical measurements, datasets, and methodologies support conclusions on ${intent.objective}?`,
        priority: 2,
        required: true,
        queries: [`${intent.centralQuestion} dataset quantitative results methodology`],
      },
      {
        id: "q3",
        question: `What competing hypotheses, replication failures, or methodological limitations exist?`,
        priority: 3,
        required: false,
        queries: [`${intent.centralQuestion} limitations conflicting results critique`],
      }
    );
  } else if (intent.researchKind === "technical") {
    subQuestions.push(
      {
        id: "q1",
        question: `What do official documentation and specifications state about ${intent.centralQuestion}?`,
        priority: 1,
        required: true,
        queries: [
          `${intent.centralQuestion} official documentation specification${dateSuffix}`,
          `${intent.centralQuestion} architecture reference guide`,
        ],
      },
      {
        id: "q2",
        question: `What implementation patterns, release changes, and benchmarks exist for ${intent.objective}?`,
        priority: 2,
        required: true,
        queries: [`${intent.centralQuestion} release notes benchmarks implementation${dateSuffix}`],
      },
      {
        id: "q3",
        question: `What security considerations, failure modes, or known limitations are documented?`,
        priority: 3,
        required: false,
        queries: [`${intent.centralQuestion} security limitations issues`],
      }
    );
  } else {
    subQuestions.push(
      {
        id: "q1",
        question: intent.centralQuestion,
        priority: 1,
        required: true,
        queries: [
          `${intent.centralQuestion}${dateSuffix}`,
          `${intent.centralQuestion} primary source official report`,
        ],
      },
      {
        id: "q2",
        question: `What authoritative primary data, official records, or verifiable statistics clarify ${intent.objective}?`,
        priority: 2,
        required: true,
        queries: [`${intent.centralQuestion} official statistics methodology data${dateSuffix}`],
      },
      {
        id: "q3",
        question: `What caveats, counter-evidence, or unresolved disagreements exist regarding ${intent.objective}?`,
        priority: 3,
        required: false,
        queries: [`${intent.centralQuestion} limitations criticism conflicting evidence`],
      }
    );
  }

  return {
    objective: intent.objective,
    scope: `Focused ${intent.requestedDepth} investigation in ${intent.language}`,
    language: intent.language,
    subQuestions: subQuestions.slice(0, maxQ),
    sourcePreferences:
      intent.researchKind === "academic" || intent.researchKind === "scientific"
        ? ["academic", "official_docs"]
        : ["official_docs", "academic", "government", "news"],
    freshnessRequirement: intent.freshnessRequirement,
    reportSections: [
      "Executive Summary",
      "Main Findings",
      intent.comparisons.length >= 2 ? "Comparative Analysis" : "Detailed Analysis",
      "Limitations & Methodology",
      "Conclusion",
    ],
    completionCriteria: [
      "All required sub-questions have verified supporting evidence",
      "Contradictions and evidence gaps are explicitly disclosed",
    ],
    isFallbackPlan: true,
    fallbackReason: reason,
  };
}

function normalizeAndCapPlan(
  raw: z.infer<typeof PlannerOutputSchema>,
  intent: ResearchIntent,
  limits: BudgetLimits
): ResearchPlan {
  const seenQuestions = new Set<string>();
  const subQuestions: ResearchQuestion[] = [];

  for (const q of raw.subQuestions) {
    const qKey = q.question.trim().toLowerCase();
    if (!qKey || seenQuestions.has(qKey)) continue;
    seenQuestions.add(qKey);

    const cleanedQueries = deduplicateQueries(
      q.queries
        .map((item) => sanitizeProposedSearchQuery(item))
        .filter((x): x is string => Boolean(x))
    ).slice(0, 3);

    if (cleanedQueries.length === 0) {
      cleanedQueries.push(q.question.slice(0, 140));
    }

    subQuestions.push({
      id: `q${subQuestions.length + 1}`,
      question: q.question.trim(),
      priority: q.priority,
      required: q.required,
      queries: cleanedQueries,
    });

    if (subQuestions.length >= limits.maxQuestions) break;
  }

  if (subQuestions.length === 0) {
    return buildDeterministicFallbackPlan(intent, limits, "Planner produced no valid sub-questions");
  }

  return {
    objective: raw.objective.trim(),
    scope: raw.scope.trim(),
    language: intent.language || raw.language,
    subQuestions,
    sourcePreferences: raw.sourcePreferences,
    freshnessRequirement: raw.freshnessRequirement ?? intent.freshnessRequirement,
    reportSections: raw.reportSections,
    completionCriteria: raw.completionCriteria,
    isFallbackPlan: false,
  };
}

export async function generateResearchPlan(params: {
  intent: ResearchIntent;
  limits: BudgetLimits;
  selectedModel?: string;
  apiKeys: ApiKeys;
  budget: ResearchBudgetManager;
  hasFiles: boolean;
  signal?: AbortSignal;
}): Promise<ResearchPlan> {
  if (!params.intent.requiresWebResearch && !params.hasFiles) {
    return buildDeterministicFallbackPlan(params.intent, params.limits, "No web research required");
  }

  const userPrompt = [
    `Central Question: ${params.intent.centralQuestion}`,
    `Research Kind: ${params.intent.researchKind}`,
    `Output Language: ${params.intent.language}`,
    `Max Sub-Questions: ${params.limits.maxQuestions}`,
    params.intent.comparisons.length > 0
      ? `Comparison Targets: ${params.intent.comparisons.join(" vs ")} (include explicit dimension-by-dimension comparison questions)`
      : "",
    params.intent.freshnessRequirement
      ? `Freshness Requirement: ${params.intent.freshnessRequirement} (include date-aware search terms)`
      : "",
    params.hasFiles ? "Note: User attached local documents that must also be corroborated." : "",
  ]
    .filter(Boolean)
    .join("\n");

  const aiPlan = await completeStructuredJson({
    stage: "planning",
    schema: PlannerOutputSchema,
    messages: [
      { role: "system", content: PLANNING_SYSTEM_PROMPT },
      { role: "user", content: userPrompt },
    ],
    selectedModel: params.selectedModel,
    intent: params.intent.intentType,
    apiKeys: params.apiKeys,
    budget: params.budget,
    maxTokens: 1400,
    temperature: 0.2,
    signal: params.signal,
  });

  if (!aiPlan) {
    return buildDeterministicFallbackPlan(
      params.intent,
      params.limits,
      "AI planner unavailable or returned invalid JSON; used deterministic fallback plan."
    );
  }

  return normalizeAndCapPlan(aiPlan.data, params.intent, params.limits);
}
