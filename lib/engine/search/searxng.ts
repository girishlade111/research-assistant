import crypto from "node:crypto";
import { z } from "zod";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { logWarn } from "../logger";
import type { ResearchSearchResult } from "../types";
import { parseRetryAfterMs, sleepWithAbortSignal } from "../providers/http-utils";
import { BoundedTTLCache } from "./cache";
import { extractDomain, normalizeQueryText, normalizeUrl, stripHtmlEntities } from "./normalization";
import { classifySourceCategory } from "./ranking";

const SearxngResultItemSchema = z.object({
  url: z.string().min(1),
  title: z.string().optional().default(""),
  content: z.string().optional().default(""),
  engine: z.string().optional(),
  engines: z.array(z.string()).optional(),
  publishedDate: z.string().nullable().optional(),
  score: z.number().optional(),
  category: z.string().optional(),
});

const SearxngResponseSchema = z.object({
  query: z.string().optional(),
  number_of_results: z.number().optional(),
  results: z.array(SearxngResultItemSchema).default([]),
});

export interface SearxngSearchParams {
  query: string;
  categories?: string[];
  language?: string;
  freshness?: "day" | "week" | "month" | "year";
  includeDomains?: string[];
  excludeDomains?: string[];
  maxResults?: number;
  questionId?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
}

const searchCache = new BoundedTTLCache<ResearchSearchResult[]>(300, 10 * 60 * 1000);

function buildEffectiveQuery(params: SearxngSearchParams): string {
  const parts = [params.query.trim()];
  if (params.includeDomains && params.includeDomains.length > 0) {
    const siteFilter = params.includeDomains
      .slice(0, 3)
      .map((d) => `site:${d.trim()}`)
      .join(" OR ");
    parts.push(`(${siteFilter})`);
  }
  if (params.excludeDomains && params.excludeDomains.length > 0) {
    for (const d of params.excludeDomains.slice(0, 5)) {
      parts.push(`-site:${d.trim()}`);
    }
  }
  return parts.join(" ");
}

function makeCombinedSignal(timeoutMs: number, external?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  if (!external) return timeoutSignal;
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([timeoutSignal, external]);
  }
  return external;
}

export async function searchSearxng(
  params: SearxngSearchParams
): Promise<{ results: ResearchSearchResult[]; cached: boolean; cacheAgeMs?: number }> {
  const env = getEngineEnvConfig();
  const baseUrl = env.searxngUrl;
  const effectiveQuery = buildEffectiveQuery(params);
  const maxResults = Math.max(1, Math.min(30, params.maxResults ?? 12));
  const timeoutMs = params.timeoutMs ?? env.searchTimeoutMs;

  const cacheKey = BoundedTTLCache.hashKey({
    q: normalizeQueryText(effectiveQuery),
    categories: params.categories ?? [],
    language: params.language ?? "en",
    freshness: params.freshness ?? "",
  });

  // Skip cache if day-level freshness is explicitly demanded and cached entry is old
  const cached = searchCache.get(cacheKey);
  if (cached) {
    const maxAge = params.freshness === "day" ? 60_000 : 10 * 60 * 1000;
    if (cached.ageMs <= maxAge) {
      return {
        results: cached.value.slice(0, maxResults).map((r) => ({
          ...r,
          questionId: params.questionId ?? r.questionId,
        })),
        cached: true,
        cacheAgeMs: cached.ageMs,
      };
    }
  }

  const url = new URL(`${baseUrl}/search`);
  url.searchParams.set("q", effectiveQuery);
  url.searchParams.set("format", "json");
  if (params.categories && params.categories.length > 0) {
    url.searchParams.set("categories", params.categories.join(","));
  }
  if (params.language) {
    url.searchParams.set("language", params.language);
  }
  if (params.freshness) {
    url.searchParams.set("time_range", params.freshness);
  }

  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": "ResAgent/2.0",
  };
  if (env.searxngApiToken) {
    headers.Authorization = `Bearer ${env.searxngApiToken}`;
  }

  const fetcher = params.fetchFn ?? fetch;
  let lastErr: ResearchError | null = null;

  for (let attempt = 0; attempt <= 1; attempt++) {
    if (params.signal?.aborted) {
      throw new ResearchError("Search cancelled", "research_cancelled", { retryable: false });
    }

    try {
      const res = await fetcher(url.toString(), {
        method: "GET",
        headers,
        signal: makeCombinedSignal(timeoutMs, params.signal),
      });

      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        lastErr = new ResearchError("SearXNG rate limit exceeded", "rate_limited", {
          provider: "searxng",
          statusCode: 429,
          retryAfterMs,
        });
        if (attempt === 0) {
          await sleepWithAbortSignal(Math.min(retryAfterMs ?? 800, 1500), params.signal);
          continue;
        }
        throw lastErr;
      }

      if (!res.ok) {
        throw new ResearchError(`SearXNG HTTP ${res.status}`, "search_unavailable", {
          provider: "searxng",
          statusCode: res.status,
          retryable: res.status >= 500,
        });
      }

      let rawJson: unknown;
      try {
        rawJson = await res.json();
      } catch {
        throw new ResearchError("Invalid SearXNG JSON payload", "search_unavailable", {
          provider: "searxng",
          retryable: false,
        });
      }
      const parsed = SearxngResponseSchema.safeParse(rawJson);
      if (!parsed.success) {
        throw new ResearchError("Invalid SearXNG JSON payload", "search_unavailable", {
          provider: "searxng",
          retryable: false,
        });
      }

      const discoveredAt = new Date().toISOString();
      const normalized: ResearchSearchResult[] = [];
      const seenCanonical = new Set<string>();

      for (let i = 0; i < parsed.data.results.length; i++) {
        const item = parsed.data.results[i];
        const canonicalUrl = normalizeUrl(item.url);
        if (!canonicalUrl || seenCanonical.has(canonicalUrl)) continue;
        seenCanonical.add(canonicalUrl);

        const domain = extractDomain(canonicalUrl);
        if (!domain) continue;

        const engines = Array.from(
          new Set([
            ...(item.engines ?? []),
            ...(item.engine ? [item.engine] : []),
          ])
        );

        const id = crypto
          .createHash("sha256")
          .update(canonicalUrl)
          .digest("hex")
          .slice(0, 16);

        normalized.push({
          id,
          title: stripHtmlEntities(item.title || domain),
          url: item.url.trim(),
          canonicalUrl,
          snippet: stripHtmlEntities(item.content || "").slice(0, 600),
          domain,
          engines: engines.length > 0 ? engines : ["searxng"],
          query: params.query,
          rank: i + 1,
          discoveredAt,
          publishedAt: item.publishedDate ?? undefined,
          language: params.language,
          sourceCategory: classifySourceCategory(canonicalUrl, domain),
          questionId: params.questionId,
        });
      }

      searchCache.set(cacheKey, normalized);
      return {
        results: normalized.slice(0, maxResults),
        cached: false,
      };
    } catch (err) {
      if (params.signal?.aborted) {
        throw new ResearchError("Search cancelled", "research_cancelled", { retryable: false });
      }
      if (err instanceof ResearchError) {
        lastErr = err;
      } else if (err instanceof DOMException && err.name === "TimeoutError") {
        lastErr = new ResearchError("SearXNG search timed out", "search_unavailable", {
          provider: "searxng",
        });
      } else {
        lastErr = new ResearchError(
          `SearXNG request failed: ${err instanceof Error ? err.message : String(err)}`,
          "search_unavailable",
          { provider: "searxng" }
        );
      }
      if (!lastErr.retryable || attempt === 1) break;
      await sleepWithAbortSignal(400, params.signal);
    }
  }

  logWarn("SearXNG search failed", {
    query: params.query,
    error: lastErr?.message,
  });
  throw lastErr ?? new ResearchError("SearXNG unavailable", "search_unavailable", { provider: "searxng" });
}

export async function checkSearxngHealth(
  fetchFn: typeof fetch = fetch
): Promise<{ healthy: boolean; url: string; latencyMs: number; error?: string }> {
  const env = getEngineEnvConfig();
  const start = Date.now();
  try {
    const res = await fetchFn(`${env.searxngUrl}/search?q=health&format=json`, {
      method: "GET",
      signal: AbortSignal.timeout(3500),
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { healthy: false, url: env.searxngUrl, latencyMs, error: `HTTP ${res.status}` };
    }
    const json = await res.json();
    const valid = SearxngResponseSchema.safeParse(json).success;
    return {
      healthy: valid,
      url: env.searxngUrl,
      latencyMs,
      ...(valid ? {} : { error: "JSON format disabled or invalid schema" }),
    };
  } catch (err) {
    return {
      healthy: false,
      url: env.searxngUrl,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function clearSearxngCacheForTest(): void {
  searchCache.clear();
}
