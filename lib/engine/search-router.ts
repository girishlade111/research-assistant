import crypto from "node:crypto";
import type {
  ResearchSearchResult,
  SearchOptions,
  SearchProvider,
  SearchResult,
} from "./types";
import { getEngineEnvConfig } from "./config";
import { logWarn } from "./logger";
import { searchSearxng } from "./search/searxng";
import { extractDomain, normalizeUrl, stripHtmlEntities } from "./search/normalization";
import { rankAndDeduplicateSearchResults } from "./search/ranking";
import { searchCrossrefWorks, searchOpenAlexWorks } from "./search/academic";

const FALLBACK_SEARCH_TIMEOUT_MS = 6000;

async function searchArxiv(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<ResearchSearchResult[]> {
  try {
    const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
      query
    )}&start=0&max_results=${limit}`;
    const timeoutSignal = AbortSignal.timeout(FALLBACK_SEARCH_TIMEOUT_MS);
    const res = await fetch(url, {
      headers: { "User-Agent": "ResAgent/2.0 (https://ladestack.in)" },
      signal:
        signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([timeoutSignal, signal])
          : timeoutSignal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const entries = xml.split("<entry>").slice(1);
    const results: ResearchSearchResult[] = [];
    const now = new Date().toISOString();

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      const idMatch = entry.match(/<id>([\s\S]*?)<\/id>/);
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
      const publishedMatch = entry.match(/<published>([\s\S]*?)<\/published>/);
      if (idMatch && titleMatch) {
        const entryUrl = idMatch[1].trim();
        const canonicalUrl = normalizeUrl(entryUrl) || entryUrl;
        results.push({
          id: crypto.createHash("sha256").update(canonicalUrl).digest("hex").slice(0, 16),
          title: stripHtmlEntities(titleMatch[1]),
          url: entryUrl,
          canonicalUrl,
          snippet: summaryMatch ? stripHtmlEntities(summaryMatch[1]).slice(0, 500) : "",
          domain: "arxiv.org",
          engines: ["arxiv"],
          query,
          rank: i + 1,
          discoveredAt: now,
          publishedAt: publishedMatch ? publishedMatch[1].trim() : undefined,
          sourceCategory: "academic",
        });
      }
    }
    return results.slice(0, limit);
  } catch {
    return [];
  }
}

async function searchWikipediaFallback(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<ResearchSearchResult[]> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=${limit}&utf8=&format=json`;
    const timeoutSignal = AbortSignal.timeout(FALLBACK_SEARCH_TIMEOUT_MS);
    const res = await fetch(url, {
      headers: { "User-Agent": "ResAgent/2.0 (https://ladestack.in)" },
      signal:
        signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([timeoutSignal, signal])
          : timeoutSignal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const items = (data?.query?.search ?? []) as Array<{
      title: string;
      snippet: string;
      timestamp?: string;
    }>;
    const now = new Date().toISOString();

    return items.map((item, idx) => {
      const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
        item.title.replace(/\s+/g, "_")
      )}`;
      const canonicalUrl = normalizeUrl(pageUrl) || pageUrl;
      return {
        id: crypto.createHash("sha256").update(canonicalUrl).digest("hex").slice(0, 16),
        title: item.title,
        url: pageUrl,
        canonicalUrl,
        snippet: stripHtmlEntities(item.snippet),
        domain: "en.wikipedia.org",
        engines: ["wikipedia"],
        query,
        rank: idx + 1,
        discoveredAt: now,
        publishedAt: item.timestamp,
        sourceCategory: "reference",
      };
    });
  } catch {
    return [];
  }
}

async function searchDuckDuckGoFallback(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<ResearchSearchResult[]> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
      query
    )}&format=json&no_html=1&skip_disambig=1`;
    const timeoutSignal = AbortSignal.timeout(FALLBACK_SEARCH_TIMEOUT_MS);
    const res = await fetch(url, {
      headers: { "User-Agent": "ResAgent/2.0" },
      signal:
        signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([timeoutSignal, signal])
          : timeoutSignal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const results: ResearchSearchResult[] = [];
    const now = new Date().toISOString();

    if (data.AbstractText && data.AbstractURL) {
      const canonicalUrl = normalizeUrl(data.AbstractURL) || data.AbstractURL;
      results.push({
        id: crypto.createHash("sha256").update(canonicalUrl).digest("hex").slice(0, 16),
        title: data.Heading || query,
        url: data.AbstractURL,
        canonicalUrl,
        snippet: String(data.AbstractText).slice(0, 320),
        domain: extractDomain(data.AbstractURL),
        engines: ["duckduckgo"],
        query,
        rank: 1,
        discoveredAt: now,
        sourceCategory: "reference",
      });
    }

    const related = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
    for (const item of related) {
      if (results.length >= limit) break;
      const target = item.FirstURL && item.Text ? item : null;
      if (target) {
        const canonicalUrl = normalizeUrl(target.FirstURL) || target.FirstURL;
        results.push({
          id: crypto.createHash("sha256").update(canonicalUrl).digest("hex").slice(0, 16),
          title: String(target.Text).split(" - ")[0].slice(0, 90),
          url: target.FirstURL,
          canonicalUrl,
          snippet: String(target.Text).slice(0, 300),
          domain: extractDomain(target.FirstURL),
          engines: ["duckduckgo"],
          query,
          rank: results.length + 1,
          discoveredAt: now,
        });
      }
    }

    return results.slice(0, limit);
  } catch {
    return [];
  }
}

export interface DeepSearchExecutionOutcome {
  results: ResearchSearchResult[];
  provider: SearchProvider;
  isDegradedFallback: boolean;
  warnings: string[];
}

function applyDomainFilters(
  items: ResearchSearchResult[],
  includeDomains?: string[],
  excludeDomains?: string[]
): ResearchSearchResult[] {
  const excluded = (excludeDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);
  const included = (includeDomains ?? []).map((d) => d.trim().toLowerCase()).filter(Boolean);

  const filtered = excluded.length
    ? items.filter((item) => {
        const domain = item.domain.toLowerCase();
        return !excluded.some((ex) => domain === ex || domain.endsWith(`.${ex}`));
      })
    : items;

  if (included.length === 0) return filtered;

  return [...filtered].sort((a, b) => {
    const aPreferred = included.some(
      (inc) => a.domain.toLowerCase() === inc || a.domain.toLowerCase().endsWith(`.${inc}`)
    );
    const bPreferred = included.some(
      (inc) => b.domain.toLowerCase() === inc || b.domain.toLowerCase().endsWith(`.${inc}`)
    );
    if (aPreferred === bPreferred) return 0;
    return aPreferred ? -1 : 1;
  });
}

/**
 * Primary Deep Research search transport.
 * Uses SearXNG first, optionally augments with arXiv for academic/scientific queries,
 * and falls back to explicit degraded mode ONLY when SearXNG is unreachable.
 */
export async function executeDeepSearch(
  options: SearchOptions & { questionId?: string; includeArxiv?: boolean; fetchFn?: typeof fetch },
  signal?: AbortSignal
): Promise<DeepSearchExecutionOutcome> {
  const env = getEngineEnvConfig();
  if (options.mode === "corpus" || options.maxResults <= 0 || !env.enableWeb) {
    return {
      results: [],
      provider: "none",
      isDegradedFallback: false,
      warnings: [],
    };
  }

  const effectiveQuery = options.searchTerms?.[0] || options.query;
  const warnings: string[] = [];
  let searxResults: ResearchSearchResult[] = [];
  let searxFailed = false;

  try {
    const res = await searchSearxng({
      query: effectiveQuery,
      categories: options.categories,
      language: options.language,
      freshness: options.freshness,
      includeDomains: options.includeDomains,
      excludeDomains: options.excludeDomains,
      maxResults: options.maxResults,
      questionId: options.questionId,
      signal,
      fetchFn: options.fetchFn,
    });
    searxResults = res.results;
  } catch (err) {
    searxFailed = true;
    const msg = err instanceof Error ? err.message : String(err);
    warnings.push(`SearXNG unavailable (${msg}); using explicit degraded snippet fallback.`);
    logWarn("Falling back from SearXNG to degraded search", { error: msg });
  }

  let academicResults: ResearchSearchResult[] = [];
  if (options.includeArxiv && !options.fetchFn) {
    const [arxiv, crossref, openalex] = await Promise.all([
      searchArxiv(effectiveQuery, 3, signal),
      searchCrossrefWorks(effectiveQuery, 3, signal),
      searchOpenAlexWorks(effectiveQuery, 3, signal),
    ]);
    academicResults = [...arxiv, ...crossref, ...openalex];
  }

  if (!searxFailed) {
    const merged = applyDomainFilters(
      rankAndDeduplicateSearchResults([...searxResults, ...academicResults], {
        query: effectiveQuery,
        freshnessRequired: Boolean(options.freshness),
      }),
      options.includeDomains,
      options.excludeDomains
    );
    return {
      results: merged.slice(0, options.maxResults),
      provider: "searxng",
      isDegradedFallback: false,
      warnings,
    };
  }

  // Degraded snippet-only fallback (never masked as full deep search)
  const [wiki, ddg] = await Promise.all([
    searchWikipediaFallback(effectiveQuery, Math.ceil(options.maxResults / 2), signal),
    searchDuckDuckGoFallback(effectiveQuery, Math.ceil(options.maxResults / 2), signal),
  ]);

  const fallbackMerged = applyDomainFilters(
    rankAndDeduplicateSearchResults([...ddg, ...wiki, ...academicResults], {
      query: effectiveQuery,
      freshnessRequired: Boolean(options.freshness),
    }),
    options.includeDomains,
    options.excludeDomains
  );

  const fallbackProvider: SearchProvider =
    ddg.length > 0 ? "duckduckgo" : wiki.length > 0 ? "wikipedia" : academicResults.length > 0 ? "arxiv" : "none";

  return {
    results: fallbackMerged.slice(0, options.maxResults),
    provider: fallbackProvider,
    isDegradedFallback: true,
    warnings,
  };
}

/**
 * Legacy compatibility wrapper preserved for existing callers.
 */
export async function searchWeb(
  options: SearchOptions,
  signal?: AbortSignal
): Promise<{ results: SearchResult[]; provider: SearchProvider; isDegradedFallback?: boolean }> {
  const outcome = await executeDeepSearch(options, signal);
  return {
    results: outcome.results.map((r) => ({
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      domain: r.domain,
      relevanceScore: r.relevanceScore ?? 0.5,
    })),
    provider: outcome.provider,
    isDegradedFallback: outcome.isDegradedFallback,
  };
}
