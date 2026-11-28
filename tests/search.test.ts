import { describe, it, expect, beforeEach } from "vitest";
import { searchSearxng, clearSearxngCacheForTest } from "@/lib/engine/search/searxng";
import { deduplicateQueries, normalizeUrl } from "@/lib/engine/search/normalization";
import { rankAndDeduplicateSearchResults } from "@/lib/engine/search/ranking";
import { executeDeepSearch } from "@/lib/engine/search-router";
import type { ResearchSearchResult } from "@/lib/engine/types";

describe("Search Integration & Normalization", () => {
  beforeEach(() => {
    clearSearxngCacheForTest();
  });

  it("normalizes canonical URLs and strips tracking params", () => {
    const a = normalizeUrl("https://WWW.Example.com/docs/intro/?utm_source=x&b=2&a=1#sec");
    const b = normalizeUrl("https://example.com/docs/intro?a=1&b=2&fbclid=zzz");
    expect(a).toBe("https://example.com/docs/intro?a=1&b=2");
    expect(a).toBe(b);
  });

  it("deduplicates normalized search queries", () => {
    const out = deduplicateQueries([
      "Next.js   App Router",
      "next.js app router ",
      "React 19 Compiler",
    ]);
    expect(out).toEqual(["Next.js App Router", "React 19 Compiler"]);
  });

  it("validates SearXNG JSON response and deduplicates canonical URLs", async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          query: "nextjs",
          results: [
            {
              url: "https://nextjs.org/docs?utm_source=test",
              title: "<b>Next.js</b> Docs",
              content: "Official Next.js documentation and guides.",
              engines: ["duckduckgo"],
            },
            {
              url: "https://nextjs.org/docs/",
              title: "Next.js Docs Duplicate",
              content: "Duplicate",
              engines: ["google"],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );

    const outcome = await searchSearxng({
      query: "nextjs docs",
      fetchFn: mockFetch,
    });

    expect(outcome.cached).toBe(false);
    expect(outcome.results).toHaveLength(1);
    expect(outcome.results[0].title).toBe("Next.js Docs");
    expect(outcome.results[0].canonicalUrl).toBe("https://nextjs.org/docs");
    expect(outcome.results[0].sourceCategory).toBe("official_docs");
  });

  it("rejects invalid SearXNG schema payloads", async () => {
    const badFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ results: "not-an-array" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await expect(
      searchSearxng({ query: "bad", fetchFn: badFetch })
    ).rejects.toThrow(/Invalid SearXNG JSON/i);
  });

  it("handles SearXNG timeouts cleanly", async () => {
    const slowFetch: typeof fetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Timed out", "TimeoutError"));
        });
      });

    await expect(
      searchSearxng({ query: "timeout test", timeoutMs: 30, fetchFn: slowFetch })
    ).rejects.toThrow(/timed out/i);
  });

  it("marks degraded fallback explicitly when SearXNG fails", async () => {
    const failingFetch: typeof fetch = async () => {
      throw new Error("ECONNREFUSED");
    };

    const res = await executeDeepSearch({
      query: "typescript",
      mode: "deep",
      maxResults: 3,
      fetchFn: failingFetch,
    });

    expect(res.isDegradedFallback).toBe(true);
    expect(res.warnings.length).toBeGreaterThan(0);
  });

  it("ranks diverse authoritative sources above low-signal login pages", () => {
    const now = new Date().toISOString();
    const inputs: ResearchSearchResult[] = [
      {
        id: "1",
        title: "Sign in to Portal",
        url: "https://example.com/login",
        canonicalUrl: "https://example.com/login",
        snippet: "Please login to continue",
        domain: "example.com",
        engines: ["ddg"],
        query: "vitest guide",
        rank: 1,
        discoveredAt: now,
      },
      {
        id: "2",
        title: "Vitest Official Guide",
        url: "https://vitest.dev/guide/",
        canonicalUrl: "https://vitest.dev/guide",
        snippet: "Vitest official guide for fast unit testing in TypeScript projects.",
        domain: "vitest.dev",
        engines: ["ddg", "bing"],
        query: "vitest guide",
        rank: 2,
        discoveredAt: now,
      },
    ];

    const ranked = rankAndDeduplicateSearchResults(inputs, { query: "vitest guide" });
    expect(ranked[0].domain).toBe("vitest.dev");
  });
});
