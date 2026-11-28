import type { SearchOptions, SearchProvider, SearchResult } from "./types";

const SEARCH_TIMEOUT_MS = 6000;

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function searchWikipedia(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<SearchResult[]> {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=${limit}&utf8=&format=json`;
    const timeoutSignal = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
    const res = await fetch(url, {
      headers: { "User-Agent": "ResAgent/1.0 (https://ladestack.in)" },
      signal: signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([timeoutSignal, signal])
        : timeoutSignal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const items = (data?.query?.search ?? []) as Array<{
      title: string;
      snippet: string;
      pageid: number;
    }>;

    return items.map((item, idx) => {
      const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
        item.title.replace(/\s+/g, "_")
      )}`;
      return {
        title: item.title,
        url: pageUrl,
        snippet: stripHtml(item.snippet),
        domain: "en.wikipedia.org",
        relevanceScore: Math.max(0.4, 0.92 - idx * 0.08),
      };
    });
  } catch {
    return [];
  }
}

async function searchDuckDuckGo(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<SearchResult[]> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
      query
    )}&format=json&no_html=1&skip_disambig=1`;
    const timeoutSignal = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
    const res = await fetch(url, {
      headers: { "User-Agent": "ResAgent/1.0" },
      signal: signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([timeoutSignal, signal])
        : timeoutSignal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const results: SearchResult[] = [];

    if (data.AbstractText && data.AbstractURL) {
      results.push({
        title: data.Heading || query,
        url: data.AbstractURL,
        snippet: String(data.AbstractText).slice(0, 320),
        domain: extractDomain(data.AbstractURL),
        relevanceScore: 0.96,
      });
    }

    const related = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
    for (const item of related) {
      if (results.length >= limit) break;
      if (item.FirstURL && item.Text) {
        results.push({
          title: String(item.Text).split(" - ")[0].slice(0, 90),
          url: item.FirstURL,
          snippet: String(item.Text).slice(0, 300),
          domain: extractDomain(item.FirstURL),
          relevanceScore: Math.max(0.4, 0.88 - results.length * 0.06),
        });
      } else if (Array.isArray(item.Topics)) {
        for (const sub of item.Topics) {
          if (results.length >= limit) break;
          if (sub.FirstURL && sub.Text) {
            results.push({
              title: String(sub.Text).split(" - ")[0].slice(0, 90),
              url: sub.FirstURL,
              snippet: String(sub.Text).slice(0, 300),
              domain: extractDomain(sub.FirstURL),
              relevanceScore: Math.max(0.4, 0.85 - results.length * 0.06),
            });
          }
        }
      }
    }

    return results.slice(0, limit);
  } catch {
    return [];
  }
}

async function searchArxiv(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<SearchResult[]> {
  try {
    const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
      query
    )}&start=0&max_results=${limit}`;
    const timeoutSignal = AbortSignal.timeout(SEARCH_TIMEOUT_MS);
    const res = await fetch(url, {
      headers: { "User-Agent": "ResAgent/1.0" },
      signal: signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([timeoutSignal, signal])
        : timeoutSignal,
    });
    if (!res.ok) return [];
    const xml = await res.text();

    const entries = xml.split("<entry>").slice(1);
    const results: SearchResult[] = [];
    for (const entry of entries) {
      const idMatch = entry.match(/<id>([\s\S]*?)<\/id>/);
      const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/);
      const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/);
      if (idMatch && titleMatch) {
        const entryUrl = idMatch[1].trim();
        results.push({
          title: stripHtml(titleMatch[1]),
          url: entryUrl,
          snippet: summaryMatch ? stripHtml(summaryMatch[1]).slice(0, 320) : "",
          domain: "arxiv.org",
          relevanceScore: Math.max(0.5, 0.9 - results.length * 0.07),
        });
      }
    }
    return results.slice(0, limit);
  } catch {
    return [];
  }
}

export async function searchWeb(
  options: SearchOptions,
  signal?: AbortSignal
): Promise<{ results: SearchResult[]; provider: SearchProvider }> {
  const { query, mode, maxResults, searchTerms = [] } = options;
  if (mode === "corpus" || maxResults <= 0) {
    return { results: [], provider: "none" };
  }

  const effectiveQuery = searchTerms[0] || query;
  const tasks: Promise<{ provider: SearchProvider; results: SearchResult[] }>[] = [
    searchDuckDuckGo(effectiveQuery, Math.ceil(maxResults / 2), signal).then((results) => ({
      provider: "duckduckgo" as const,
      results,
    })),
    searchWikipedia(effectiveQuery, Math.ceil(maxResults / 2), signal).then((results) => ({
      provider: "wikipedia" as const,
      results,
    })),
  ];

  if (mode === "deep" || mode === "pro") {
    tasks.push(
      searchArxiv(effectiveQuery, 3, signal).then((results) => ({
        provider: "arxiv" as const,
        results,
      }))
    );
  }

  const settled = await Promise.allSettled(tasks);
  const seenUrls = new Set<string>();
  const combined: SearchResult[] = [];
  let primaryProvider: SearchProvider = "none";

  for (const outcome of settled) {
    if (outcome.status !== "fulfilled") continue;
    if (outcome.value.results.length > 0 && primaryProvider === "none") {
      primaryProvider = outcome.value.provider;
    }
    for (const item of outcome.value.results) {
      const normalized = item.url.toLowerCase().replace(/\/+$/, "");
      if (!normalized || seenUrls.has(normalized)) continue;
      seenUrls.add(normalized);
      combined.push(item);
      if (combined.length >= maxResults) break;
    }
    if (combined.length >= maxResults) break;
  }

  return {
    results: combined,
    provider: primaryProvider,
  };
}
