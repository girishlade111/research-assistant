import type { ResearchSearchResult, SourceCategory } from "../types";

/**
 * Classifies source type heuristically by URL structure and domain suffix.
 * Does NOT equate category with truthfulness; used only for primary-source discovery ranking.
 */
export function classifySourceCategory(url: string, domain: string): SourceCategory {
  const lowerUrl = url.toLowerCase();
  const lowerDomain = domain.toLowerCase();

  if (
    lowerDomain.endsWith(".gov") ||
    lowerDomain.endsWith(".gov.uk") ||
    lowerDomain.endsWith(".gov.in") ||
    lowerDomain.endsWith(".mil") ||
    lowerDomain.includes(".europa.eu")
  ) {
    return "government";
  }

  if (
    lowerDomain === "arxiv.org" ||
    lowerDomain.endsWith(".edu") ||
    lowerDomain.endsWith(".ac.uk") ||
    lowerDomain.includes("scholar.google") ||
    lowerDomain.includes("pubmed") ||
    lowerDomain.includes("doi.org") ||
    lowerDomain.includes("acm.org") ||
    lowerDomain.includes("ieee.org") ||
    lowerDomain.includes("nature.com") ||
    lowerDomain.includes("sciencedirect.com")
  ) {
    return "academic";
  }

  if (
    lowerDomain === "github.com" ||
    lowerDomain === "gitlab.com" ||
    lowerDomain === "bitbucket.org"
  ) {
    return "repository";
  }

  if (
    lowerDomain.startsWith("docs.") ||
    lowerDomain.startsWith("developer.") ||
    lowerUrl.includes("/docs/") ||
    lowerUrl.includes("/documentation") ||
    lowerUrl.includes("/spec") ||
    lowerUrl.includes("/releases") ||
    lowerDomain === "developer.mozilla.org" ||
    lowerDomain === "datatracker.ietf.org" ||
    lowerDomain === "w3.org"
  ) {
    return "official_docs";
  }

  if (lowerDomain.includes("wikipedia.org") || lowerDomain.includes("britannica.com")) {
    return "reference";
  }

  if (lowerUrl.includes("/news/") || lowerUrl.includes("/blog/") || lowerDomain.includes("reuters") || lowerDomain.includes("apnews")) {
    return "news";
  }

  return "general";
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s-]/gi, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

function overlapScore(terms: string[], targetText: string): number {
  if (terms.length === 0 || !targetText) return 0;
  const lower = targetText.toLowerCase();
  let hits = 0;
  for (const term of terms) {
    if (lower.includes(term)) hits += 1;
  }
  return hits / terms.length;
}

export interface RankingOptions {
  query: string;
  preferCategories?: SourceCategory[];
  freshnessRequired?: boolean;
  maxPerDomain?: number;
}

/**
 * Deterministic first-pass source ranking.
 * Computes relevanceScore distinctly from search engine rank and factual credibility.
 */
export function rankAndDeduplicateSearchResults(
  results: ResearchSearchResult[],
  options: RankingOptions
): ResearchSearchResult[] {
  const queryTerms = tokenize(options.query);
  const preferSet = new Set(options.preferCategories ?? []);
  const maxPerDomain = options.maxPerDomain ?? 3;

  // Deduplicate by canonicalUrl while merging engine tags
  const byCanonical = new Map<string, ResearchSearchResult>();
  for (const item of results) {
    const key = item.canonicalUrl || item.url;
    if (!key) continue;
    const category = item.sourceCategory ?? classifySourceCategory(item.url, item.domain);
    const existing = byCanonical.get(key);
    if (!existing) {
      byCanonical.set(key, {
        ...item,
        sourceCategory: category,
      });
    } else {
      const mergedEngines = Array.from(new Set([...existing.engines, ...item.engines]));
      byCanonical.set(key, {
        ...existing,
        engines: mergedEngines,
        snippet: existing.snippet.length >= item.snippet.length ? existing.snippet : item.snippet,
        rank: Math.min(existing.rank, item.rank),
      });
    }
  }

  const scored = Array.from(byCanonical.values()).map((item) => {
    const titleMatch = overlapScore(queryTerms, item.title);
    const snippetMatch = overlapScore(queryTerms, item.snippet);
    const engineRankScore = 1 / (1 + Math.max(0, item.rank - 1) * 0.25);
    const multiEngineBoost = Math.min(0.12, Math.max(0, item.engines.length - 1) * 0.04);
    const snippetQuality = Math.min(0.1, item.snippet.length / 1500);

    let categoryBoost = 0;
    if (item.sourceCategory && preferSet.has(item.sourceCategory)) {
      categoryBoost += 0.14;
    } else if (
      item.sourceCategory === "official_docs" ||
      item.sourceCategory === "academic" ||
      item.sourceCategory === "government"
    ) {
      categoryBoost += 0.08;
    }

    let freshnessBoost = 0;
    if (options.freshnessRequired && item.publishedAt) {
      const ageDays = (Date.now() - Date.parse(item.publishedAt)) / (1000 * 60 * 60 * 24);
      if (Number.isFinite(ageDays) && ageDays >= 0 && ageDays <= 90) {
        freshnessBoost = 0.08;
      }
    }

    // Penalize obvious low-signal URLs (login, search, tag pages)
    const lowerUrl = item.url.toLowerCase();
    const lowSignalPenalty =
      /\/(login|signin|signup|register|tag|tags|search)\b/.test(lowerUrl) ? -0.18 : 0;

    const relevanceScore = Math.max(
      0,
      Math.min(
        1,
        Number(
          (
            0.35 * titleMatch +
            0.25 * snippetMatch +
            0.22 * engineRankScore +
            multiEngineBoost +
            snippetQuality +
            categoryBoost +
            freshnessBoost +
            lowSignalPenalty
          ).toFixed(4)
        )
      )
    );

    return { ...item, relevanceScore };
  });

  scored.sort((a, b) => (b.relevanceScore ?? 0) - (a.relevanceScore ?? 0));

  // Enforce domain diversity cap
  const domainCounts = new Map<string, number>();
  const diverse: ResearchSearchResult[] = [];
  const overflow: ResearchSearchResult[] = [];

  for (const item of scored) {
    const count = domainCounts.get(item.domain) ?? 0;
    if (count < maxPerDomain) {
      domainCounts.set(item.domain, count + 1);
      diverse.push(item);
    } else {
      overflow.push(item);
    }
  }

  return [...diverse, ...overflow];
}
