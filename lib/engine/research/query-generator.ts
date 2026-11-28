import crypto from "node:crypto";
import type {
  PlannedSearchQuery,
  ResearchIntent,
  ResearchPlan,
} from "../types";
import { normalizeQueryText } from "../search/normalization";
import { sanitizeProposedSearchQuery } from "../security/prompt-defense";

function chooseCategories(intent: ResearchIntent): string[] | undefined {
  if (intent.researchKind === "academic" || intent.researchKind === "scientific") {
    return ["science", "general"];
  }
  if (intent.researchKind === "technical") {
    return ["it", "general"];
  }
  if (intent.researchKind === "current_info") {
    return ["news", "general"];
  }
  return undefined;
}

function chooseLanguageCode(language: string): string | undefined {
  const l = language.toLowerCase();
  if (l === "marathi") return "mr";
  if (l === "hindi") return "hi";
  if (l === "english") return "en";
  return undefined;
}

function inferStrategy(
  query: string,
  intent: ResearchIntent
): PlannedSearchQuery["strategy"] {
  const q = query.toLowerCase();
  if (/\b(vs|versus|compare|comparison)\b/.test(q)) return "comparative";
  if (/\b(official|docs|documentation|spec|specification|release notes)\b/.test(q)) {
    return "technical_docs";
  }
  if (/\b(paper|arxiv|study|journal|doi)\b/.test(q)) return "academic";
  if (/\b(contradict|criticism|limitation|debunk|verify)\b/.test(q)) return "contradiction";
  if (intent.freshnessRequirement === "day" || intent.freshnessRequirement === "week") {
    return "news";
  }
  return query.split(/\s+/).length > 6 ? "natural" : "keyword";
}

/**
 * Generates normalized, deduplicated multi-strategy search queries tied to plan sub-questions.
 */
export function buildInitialSearchQueries(
  plan: ResearchPlan,
  intent: ResearchIntent,
  maxQueries: number,
  alreadyExecuted: PlannedSearchQuery[] = []
): PlannedSearchQuery[] {
  const seen = new Set(alreadyExecuted.map((q) => normalizeQueryText(q.query)));
  const candidates: PlannedSearchQuery[] = [];
  const categories = chooseCategories(intent);
  const langCode = chooseLanguageCode(intent.language);

  const sortedQuestions = [...plan.subQuestions].sort((a, b) => a.priority - b.priority);

  // Pass 1: Take primary query for each sub-question first so every question gets coverage
  for (const question of sortedQuestions) {
    for (const rawQ of question.queries) {
      const cleaned = sanitizeProposedSearchQuery(rawQ);
      if (!cleaned) continue;
      const norm = normalizeQueryText(cleaned);
      if (seen.has(norm)) continue;
      seen.add(norm);

      candidates.push({
        id: crypto.randomUUID().slice(0, 12),
        questionId: question.id,
        query: cleaned,
        strategy: inferStrategy(cleaned, intent),
        round: 1,
        purpose: `Initial evidence retrieval for ${question.id}: ${question.question.slice(0, 80)}`,
        language: langCode,
        freshness: intent.freshnessRequirement,
        categories,
      });
      if (candidates.length >= maxQueries) return candidates;
      break;
    }
  }

  // Pass 2: Add remaining secondary queries per question
  for (const question of sortedQuestions) {
    for (const rawQ of question.queries.slice(1)) {
      const cleaned = sanitizeProposedSearchQuery(rawQ);
      if (!cleaned) continue;
      const norm = normalizeQueryText(cleaned);
      if (seen.has(norm)) continue;
      seen.add(norm);

      candidates.push({
        id: crypto.randomUUID().slice(0, 12),
        questionId: question.id,
        query: cleaned,
        strategy: inferStrategy(cleaned, intent),
        round: 1,
        purpose: `Secondary query for ${question.id}`,
        language: langCode,
        freshness: intent.freshnessRequirement,
        categories,
      });
      if (candidates.length >= maxQueries) return candidates;
    }
  }

  return candidates;
}

export function buildFollowUpQueries(
  proposals: Array<{ questionId: string; query: string; purpose: string }>,
  intent: ResearchIntent,
  round: number,
  maxQueries: number,
  alreadyExecuted: PlannedSearchQuery[]
): PlannedSearchQuery[] {
  const seen = new Set(alreadyExecuted.map((q) => normalizeQueryText(q.query)));
  const out: PlannedSearchQuery[] = [];
  const categories = chooseCategories(intent);
  const langCode = chooseLanguageCode(intent.language);

  for (const item of proposals) {
    const cleaned = sanitizeProposedSearchQuery(item.query);
    if (!cleaned) continue;
    const norm = normalizeQueryText(cleaned);
    if (seen.has(norm)) continue;
    seen.add(norm);

    out.push({
      id: crypto.randomUUID().slice(0, 12),
      questionId: item.questionId || "q1",
      query: cleaned,
      strategy: item.purpose.toLowerCase().includes("contradict")
        ? "contradiction"
        : "verification",
      round,
      purpose: item.purpose,
      language: langCode,
      freshness: intent.freshnessRequirement,
      categories,
    });
    if (out.length >= maxQueries) break;
  }

  return out;
}
