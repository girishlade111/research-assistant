import crypto from "node:crypto";
import { computeContentHash } from "../fetch/document-normalizer";
import { runDeepResearchOrchestrator } from "../orchestrator";
import { SqliteResearchRepository } from "../run/store";
import type { CrawledDocument, ResearchSearchResult, SearchMode } from "../types";

export interface BenchmarkCase {
  id: string;
  category:
    | "technical"
    | "comparative"
    | "scientific"
    | "current_info"
    | "numerical"
    | "conflicting"
    | "insufficient";
  query: string;
  mode: SearchMode;
  fixtures: Array<{
    title: string;
    url: string;
    domain: string;
    publishedAt?: string;
    body: string;
    failCrawl?: boolean;
  }>;
}

export interface BenchmarkCaseMetrics {
  id: string;
  controlKind: "positive_control" | "negative_or_offline_control";
  expectedState: "COMPLETED" | "PARTIAL" | "FAILED";
  matchedExpectation: boolean;
  category: BenchmarkCase["category"];
  terminalState: string;
  searchQueries: number;
  crawlAttempts: number;
  successfulCrawls: number;
  crawlSuccessRate: number;
  sourcesCount: number;
  claimsTotal: number;
  claimsVerified: number;
  contradictionsDetected: number;
  citationResolutionRate: number;
  unsupportedStatementsRemoved: number;
  durationMs: number;
  aiCalls: number;
  tokensUsed: number;
}

export interface BenchmarkSuiteResult {
  cases: BenchmarkCaseMetrics[];
  summary: {
    totalCases: number;
    positiveControlsPassed: number;
    positiveControlsTotal: number;
    negativeControlsPassed: number;
    negativeControlsTotal: number;
    avgCrawlSuccessRate: number;
    avgCitationResolutionRate: number;
    totalContradictionsDetected: number;
    totalUnsupportedStatementsRemoved: number;
    totalDurationMs: number;
    rssMemoryMb: number;
  };
}

export const DEFAULT_BENCHMARK_DATASET: BenchmarkCase[] = [
  {
    id: "tech-1",
    category: "technical",
    query: "How does Node.js built-in SQLite module work in Node 24+?",
    mode: "deep",
    fixtures: [
      {
        title: "Node.js SQLite Official Docs",
        url: "https://nodejs.org/docs/latest/api/sqlite.html",
        domain: "nodejs.org",
        publishedAt: "2026-04-01",
        body: "The node:sqlite module facilitates working with SQLite databases using DatabaseSync and StatementSync without external native addons. WAL mode and foreign keys are supported via PRAGMA statements.",
      },
    ],
  },
  {
    id: "comp-1",
    category: "comparative",
    query: "Compare Next.js vs Astro for content-heavy websites",
    mode: "deep",
    fixtures: [
      {
        title: "Next.js Documentation",
        url: "https://nextjs.org/docs/app",
        domain: "nextjs.org",
        publishedAt: "2026-05-10",
        body: "Next.js App Router supports React Server Components, streaming SSR, and static generation for dynamic and content-driven web applications.",
      },
      {
        title: "Astro Islands Architecture Docs",
        url: "https://docs.astro.build/en/concepts/islands/",
        domain: "docs.astro.build",
        publishedAt: "2026-05-12",
        body: "Astro ships zero JavaScript by default for static content pages and hydrates interactive UI islands selectively.",
      },
    ],
  },
  {
    id: "sci-1",
    category: "scientific",
    query: "What peer-reviewed evidence describes Transformer attention scaling?",
    mode: "deep",
    fixtures: [
      {
        title: "Attention Scaling Study",
        url: "https://arxiv.org/abs/1706.03762",
        domain: "arxiv.org",
        publishedAt: "2025-11-01",
        body: "Scaled dot-product attention computes weights over values using query-key dot products divided by the square root of key dimension, enabling parallel sequence modeling.",
      },
    ],
  },
  {
    id: "curr-1",
    category: "current_info",
    query: "Latest 2026 release highlights for TypeScript",
    mode: "deep",
    fixtures: [
      {
        title: "TypeScript Release Notes",
        url: "https://devblogs.microsoft.com/typescript/announcing-ts-2026/",
        domain: "devblogs.microsoft.com",
        publishedAt: "2026-09-01",
        body: "TypeScript 5.9 improves incremental typechecking throughput and stricter module resolution defaults across Node.js ESM projects.",
      },
    ],
  },
  {
    id: "num-1",
    category: "numerical",
    query: "What is the measured p95 latency of Benchmark Service X?",
    mode: "deep",
    fixtures: [
      {
        title: "Service X Benchmark Report",
        url: "https://docs.example.org/servicex/bench",
        domain: "docs.example.org",
        publishedAt: "2026-08-15",
        body: "Under a 1000 req/s steady load, Benchmark Service X achieved a measured p95 latency of 42 ms on Linux x86_64.",
      },
    ],
  },
  {
    id: "conf-1",
    category: "conflicting",
    query: "What is the annual throughput limit of Engine Q?",
    mode: "deep",
    fixtures: [
      {
        title: "Vendor A Report",
        url: "https://vendor-a.example.org/engine-q",
        domain: "vendor-a.example.org",
        publishedAt: "2026-07-01",
        body: "Engine Q sustained a measured latency of 100 seconds in test suite alpha.",
      },
      {
        title: "Independent Audit B",
        url: "https://audit-b.example.org/engine-q",
        domain: "audit-b.example.org",
        publishedAt: "2026-07-05",
        body: "Engine Q sustained a measured latency of 250 seconds in test suite alpha.",
      },
    ],
  },
  {
    id: "insuff-1",
    category: "insufficient",
    query: "Undocumented proprietary internal metrics of SecretProjectZ",
    mode: "deep",
    fixtures: [
      {
        title: "Blocked Internal Page",
        url: "https://blocked.example.org/secret",
        domain: "blocked.example.org",
        body: "",
        failCrawl: true,
      },
    ],
  },
];

export async function runControlledBenchmarkSuite(
  dataset: BenchmarkCase[] = DEFAULT_BENCHMARK_DATASET
): Promise<BenchmarkSuiteResult> {
  const repo = new SqliteResearchRepository(":memory:");
  const metrics: BenchmarkCaseMetrics[] = [];

  try {
    for (const testCase of dataset) {
      const researchId = `bench_${testCase.id}_${crypto.randomUUID().slice(0, 6)}`;
      const now = new Date().toISOString();
      repo.createRun({
        id: researchId,
        sessionId: "bench_session",
        query: testCase.query,
        workflowMode: "research",
        mode: testCase.mode,
        selectedModel: "auto",
        webSearchEnabled: true,
        state: "QUEUED",
        cancelRequested: false,
        createdAt: now,
        updatedAt: now,
      });

      const fixtureSearchResults: ResearchSearchResult[] = testCase.fixtures.map((f, idx) => ({
        id: `${testCase.id}-s${idx + 1}`,
        title: f.title,
        url: f.url,
        canonicalUrl: f.url,
        snippet: f.body.slice(0, 200) || "Unavailable",
        domain: f.domain,
        engines: ["searxng"],
        query: testCase.query,
        rank: idx + 1,
        discoveredAt: now,
        publishedAt: f.publishedAt,
        relevanceScore: 0.9 - idx * 0.05,
        sourceCategory: f.domain === "arxiv.org" ? "academic" : "official_docs",
      }));

      const result = await runDeepResearchOrchestrator({
        researchId,
        sessionId: "bench_session",
        query: testCase.query,
        workflowMode: "research",
        mode: testCase.mode,
        webSearchEnabled: true,
        files: [],
        apiKeys: {},
        repository: repo,
        searchOverride: async () => ({
          provider: "searxng",
          isDegradedFallback: false,
          warnings: [],
          results: fixtureSearchResults,
        }),
        crawlOverride: async (sources, opts) => {
          const docs: CrawledDocument[] = [];
          for (const src of sources) {
            const fx = testCase.fixtures.find((f) => f.url === src.url);
            if (!fx || fx.failCrawl || !fx.body) {
              const failed: CrawledDocument = {
                id: crypto.randomUUID(),
                sourceId: src.id,
                requestedUrl: src.url,
                finalUrl: src.url,
                canonicalUrl: src.canonicalUrl,
                title: src.title,
                domain: src.domain,
                fetchedAt: now,
                markdown: "",
                text: "",
                headings: [],
                discoveredLinks: [],
                contentHash: computeContentHash(src.url),
                status: "blocked",
                warnings: ["Fixture crawl blocked"],
              };
              docs.push(failed);
              opts.onFailed?.(failed, src);
              continue;
            }
            const okDoc: CrawledDocument = {
              id: crypto.randomUUID(),
              sourceId: src.id,
              requestedUrl: src.url,
              finalUrl: src.url,
              canonicalUrl: src.canonicalUrl,
              title: fx.title,
              domain: fx.domain,
              publishedAt: fx.publishedAt,
              fetchedAt: now,
              markdown: fx.body,
              text: fx.body,
              headings: [],
              discoveredLinks: [],
              contentHash: computeContentHash(fx.body),
              status: "success",
              warnings: [],
              byteLength: Buffer.byteLength(fx.body, "utf8"),
            };
            docs.push(okDoc);
            opts.onFetched?.(okDoc, src);
          }
          return { documents: docs, serviceUnavailable: false };
        },
      });

      const budget = result.metadata.budgetUsage;
      const citeVal = result.metadata.citationValidation;
      const crawlRate =
        budget && budget.crawlAttempts > 0
          ? budget.successfulCrawls / budget.crawlAttempts
          : 0;
      const citeRate =
        citeVal && citeVal.totalInlineCitations > 0
          ? citeVal.validCitations / citeVal.totalInlineCitations
          : result.sources.length === 0
            ? 1
            : 0;

      metrics.push({
        id: testCase.id,
        category: testCase.category,
        terminalState: result.metadata.status ?? "COMPLETED",
        searchQueries: budget?.searchQueries ?? 0,
        crawlAttempts: budget?.crawlAttempts ?? 0,
        successfulCrawls: budget?.successfulCrawls ?? 0,
        crawlSuccessRate: Number(crawlRate.toFixed(3)),
        sourcesCount: result.sources.length,
        claimsTotal: result.metadata.claimsTotal ?? 0,
        claimsVerified: result.metadata.claimsVerified ?? 0,
        contradictionsDetected: result.metadata.contradictionsDetected ?? 0,
        citationResolutionRate: Number(citeRate.toFixed(3)),
        unsupportedStatementsRemoved: citeVal?.removedUnsupportedStatements ?? 0,
        durationMs: result.metadata.durationMs,
        aiCalls: budget?.aiCalls ?? 0,
        tokensUsed: result.metadata.tokensUsed,
      });
    }
  } finally {
    repo.close();
  }

  const totalCases = metrics.length;
  const avgCrawlSuccessRate = Number(
    (metrics.reduce((s, m) => s + m.crawlSuccessRate, 0) / Math.max(1, totalCases)).toFixed(3)
  );
  const avgCitationResolutionRate = Number(
    (
      metrics.reduce((s, m) => s + m.citationResolutionRate, 0) / Math.max(1, totalCases)
    ).toFixed(3)
  );

  return {
    cases: metrics,
    summary: {
      totalCases,
      avgCrawlSuccessRate,
      avgCitationResolutionRate,
      totalContradictionsDetected: metrics.reduce((s, m) => s + m.contradictionsDetected, 0),
      totalUnsupportedStatementsRemoved: metrics.reduce(
        (s, m) => s + m.unsupportedStatementsRemoved,
        0
      ),
      totalDurationMs: metrics.reduce((s, m) => s + m.durationMs, 0),
      rssMemoryMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(2)),
    },
  };
}
