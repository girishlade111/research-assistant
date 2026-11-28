import type { ResearchIntent, ResearchSearchResult, SourceCategory } from "../types";
import { rankAndDeduplicateSearchResults } from "../search/ranking";

/**
 * Selects top diverse candidate URLs to crawl, excluding already-attempted canonical URLs.
 */
export function selectCrawlTargets(params: {
  discovered: ResearchSearchResult[];
  alreadyCrawledUrls: Set<string>;
  intent: ResearchIntent;
  maxTargets: number;
}): ResearchSearchResult[] {
  const preferCategories: SourceCategory[] =
    params.intent.researchKind === "academic" || params.intent.researchKind === "scientific"
      ? ["academic", "official_docs", "government"]
      : params.intent.researchKind === "technical" || params.intent.researchKind === "comparative"
        ? ["official_docs", "repository", "academic"]
        : ["official_docs", "government", "academic", "news"];

  const unseen = params.discovered.filter((item) => {
    const key = item.canonicalUrl || item.url;
    return key && !params.alreadyCrawledUrls.has(key);
  });

  const ranked = rankAndDeduplicateSearchResults(unseen, {
    query: params.intent.centralQuestion,
    preferCategories,
    freshnessRequired: Boolean(params.intent.freshnessRequirement),
    maxPerDomain: 2,
  });

  return ranked.slice(0, params.maxTargets);
}
