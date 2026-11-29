import { z } from "zod";
import type {
  ApiKeys,
  IntentType,
  ResearchIntent,
  ResearchKind,
  SearchMode,
  WorkflowMode,
} from "../types";
import type { ResearchBudgetManager } from "../budget/tracker";
import { completeStructuredJson } from "../providers";
import { INTENT_ANALYSIS_PROMPT } from "../prompts/research";

const IntentSchema = z.object({
  centralQuestion: z.string().min(1),
  objective: z.string().min(1),
  entities: z.array(z.string()).default([]),
  geographicConstraints: z.array(z.string()).default([]),
  dateConstraints: z.array(z.string()).default([]),
  freshnessRequirement: z.enum(["day", "week", "month", "year"]).nullable().optional(),
  language: z.string().min(1).default("English"),
  outputFormat: z
    .enum(["report", "comparison", "summary", "technical_guide", "direct"])
    .default("report"),
  comparisons: z.array(z.string()).default([]),
  ambiguities: z.array(z.string()).default([]),
});

export function isSimpleGreeting(query: string): boolean {
  const trimmed = query.trim().toLowerCase();
  return /^(hi+|hello|hey|namaste|नमस्कार|नमस्ते|thanks|thank you|ok|okay|good morning|good evening|good night|bye)[\s!?.]*$/.test(
    trimmed
  );
}

export function inferIntentType(query: string): IntentType {
  const q = query.toLowerCase();
  if (
    /\b(code|debug|implement|typescript|javascript|python|react|next\.?js|sql|api|algorithm|function|framework|sdk)\b/.test(
      q
    )
  ) {
    return "coding";
  }
  if (/\b(compare|comparison|versus|vs\.?|difference between|pros and cons)\b/.test(q)) {
    return "comparison";
  }
  if (/\b(research|report|analysis|analyze|study|investigate|deep dive|trends|market|evaluate)\b/.test(q)) {
    return "research";
  }
  if (/\b(how|why|explain|what is|what are|overview)\b/.test(q)) {
    return "explanation";
  }
  return "general";
}

export function detectRequestedLanguage(query: string): string {
  const q = query.toLowerCase();
  if (/\b(in marathi|marathi|मराठी)\b/.test(q) || /[\u0900-\u097F]/.test(query) && /\b(आहे|कसे|करा|माहिती|मराठी)\b/.test(query)) {
    return "Marathi";
  }
  if (/\b(in hindi|hindi|हिंदी|हिन्दी)\b/.test(q) || (/[\u0900-\u097F]/.test(query) && /\b(है|और|कैसे|हिंदी|जानकारी)\b/.test(query))) {
    return "Hindi";
  }
  if (/[\u0900-\u097F]/.test(query)) {
    // Devanagari without explicit Hindi markers — check common Marathi/Hindi particles
    if (/(आहे|नाही|मध्ये|साठी|त्यामुळे)/.test(query)) return "Marathi";
    return "Hindi";
  }
  return "English";
}

function detectFreshness(query: string): ResearchIntent["freshnessRequirement"] {
  const q = query.toLowerCase();
  if (/\b(today|breaking|yesterday|past 24 hours)\b/.test(q)) return "day";
  if (/\b(this week|past week|recent release|latest release)\b/.test(q)) return "week";
  if (/\b(this month|recent|latest|current|2026|2025|new version)\b/.test(q)) return "month";
  if (/\b(this year|annual|trends)\b/.test(q)) return "year";
  return undefined;
}

function inferResearchKind(
  query: string,
  workflowMode: WorkflowMode,
  hasFiles: boolean,
  webSearchEnabled: boolean
): ResearchKind {
  if (isSimpleGreeting(query)) return "conversation";
  if (workflowMode === "planning") return "planning";
  if (!webSearchEnabled) return hasFiles ? "document" : "knowledge_only";

  const q = query.toLowerCase();
  if (hasFiles && /\b(document|file|pdf|uploaded|attachment|this report)\b/.test(q)) {
    return "document";
  }
  if (/\b(compare|versus|vs\.?|difference)\b/.test(q)) return "comparative";
  if (/\b(paper|study|journal|arxiv|scientific|clinical|peer-reviewed|meta-analysis)\b/.test(q)) {
    return "academic";
  }
  if (/\b(release|latest|current|2026|2025|today|announced|changelog)\b/.test(q)) {
    return "current_info";
  }
  if (/\b(framework|api|library|architecture|protocol|benchmark|typescript|python|docker)\b/.test(q)) {
    return "technical";
  }
  if (/\b(history|historical|origin|timeline|century)\b/.test(q)) return "historical";
  return "comprehensive";
}

function extractComparisonsDeterministic(query: string): string[] {
  const vsMatch = query.match(
    /([A-Za-z0-9.+-]+(?:\s+[A-Za-z0-9.+-]+)?)\s+(?:vs\.?|versus)\s+([A-Za-z0-9.+-]+(?:\s+[A-Za-z0-9.+-]+)?)/i
  );
  if (vsMatch) {
    return [vsMatch[1].trim(), vsMatch[2].trim()];
  }
  const cmpMatch = query.match(
    /\b(?:compare|comparison of|difference between)\s+([A-Za-z0-9.+-]+(?:\s+[A-Za-z0-9.+-]+)?)\s+(?:and|with|to)\s+([A-Za-z0-9.+-]+(?:\s+[A-Za-z0-9.+-]+)?)(?=\s+(?:for|in|on|regarding|when|with)\b|[.,?!]|$)/i
  );
  if (cmpMatch) {
    return [cmpMatch[1].trim(), cmpMatch[2].trim()];
  }
  return [];
}

function extractDateConstraints(query: string): string[] {
  const matches = query.match(/\b(19\d{2}|20[0-3]\d)\b/g);
  return matches ? Array.from(new Set(matches)) : [];
}

export function deterministicIntent(params: {
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  hasFiles: boolean;
  webSearchEnabled: boolean;
}): ResearchIntent {
  const intentType = inferIntentType(params.query);
  const researchKind = inferResearchKind(
    params.query,
    params.workflowMode,
    params.hasFiles,
    params.webSearchEnabled
  );
  const simple = isSimpleGreeting(params.query);
  const comparisons = extractComparisonsDeterministic(params.query);
  const freshness = detectFreshness(params.query);
  const language = detectRequestedLanguage(params.query);
  const requiresWebResearch =
    !simple &&
    params.webSearchEnabled &&
    params.mode !== "corpus" &&
    researchKind !== "knowledge_only";

  return {
    centralQuestion: params.query.trim(),
    objective: params.query.trim(),
    intentType,
    researchKind,
    requestedDepth: params.mode,
    entities: comparisons,
    geographicConstraints: [],
    dateConstraints: extractDateConstraints(params.query),
    freshnessRequirement: freshness,
    language,
    outputFormat:
      comparisons.length > 0 || intentType === "comparison"
        ? "comparison"
        : simple
          ? "direct"
          : intentType === "coding"
            ? "technical_guide"
            : "report",
    comparisons,
    ambiguities: [],
    isSimpleConversation: simple,
    requiresWebResearch,
  };
}

export async function analyzeResearchIntent(params: {
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  hasFiles: boolean;
  webSearchEnabled: boolean;
  selectedModel?: string;
  apiKeys: ApiKeys;
  budget?: ResearchBudgetManager;
  signal?: AbortSignal;
}): Promise<ResearchIntent> {
  const base = deterministicIntent(params);
  if (base.isSimpleConversation || params.query.trim().length < 24) {
    return base;
  }

  // Only spend a cheap AI call to enrich complex prompts when keys & budget allow
  if (!params.apiKeys.nvidiaKey && !params.apiKeys.openrouterKey) {
    return base;
  }

  const aiResult = await completeStructuredJson({
    stage: "intent",
    schema: IntentSchema,
    messages: [
      { role: "system", content: INTENT_ANALYSIS_PROMPT },
      { role: "user", content: params.query },
    ],
    selectedModel: params.selectedModel,
    intent: base.intentType,
    apiKeys: params.apiKeys,
    budget: params.budget,
    maxTokens: 600,
    temperature: 0.1,
    signal: params.signal,
  });

  if (!aiResult) return base;

  return {
    ...base,
    centralQuestion: aiResult.data.centralQuestion || base.centralQuestion,
    objective: aiResult.data.objective || base.objective,
    entities: aiResult.data.entities.length > 0 ? aiResult.data.entities : base.entities,
    geographicConstraints: aiResult.data.geographicConstraints,
    dateConstraints:
      aiResult.data.dateConstraints.length > 0
        ? aiResult.data.dateConstraints
        : base.dateConstraints,
    freshnessRequirement: aiResult.data.freshnessRequirement ?? base.freshnessRequirement,
    language:
      base.language !== "English" ? base.language : aiResult.data.language || base.language,
    outputFormat: aiResult.data.outputFormat ?? base.outputFormat,
    comparisons:
      aiResult.data.comparisons.length > 0 ? aiResult.data.comparisons : base.comparisons,
    ambiguities: aiResult.data.ambiguities,
  };
}
