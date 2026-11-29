import http from "node:http";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { searchSearxng, clearSearxngCacheForTest } from "@/lib/engine/search/searxng";
import { crawlSourcesBatch, crawlUrlWithCrawl4AI, clearCrawl4AICacheForTest } from "@/lib/engine/fetch/crawl4ai";
import { runSingleAgent } from "@/lib/engine/agent";
import { detectPlanningTransition } from "@/lib/engine/planning-workflow";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";

describe("Phase 0E & 0F: Core Chat Mode, Search & Crawler Stabilization", () => {
  let repo: SqliteResearchRepository;
  let server: http.Server;
  let serverUrl = "";
  const envBackup: Record<string, string | undefined> = {};

  beforeEach(async () => {
    clearSearxngCacheForTest();
    clearCrawl4AICacheForTest();
    repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);

    for (const k of [
      "SEARXNG_URL",
      "CRAWL4AI_URL",
      "RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY",
      "RESEARCH_ALLOW_DIRECT_CRAWL_DEV",
      "RESEARCH_ENABLE_WEB",
    ]) {
      envBackup[k] = process.env[k];
    }

    server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      if (url.pathname === "/search") {
        const q = url.searchParams.get("q") || "";
        if (q.includes("empty-query")) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ query: q, results: [] }));
          return;
        }
        if (q.includes("bad-html")) {
          res.writeHead(200, { "content-type": "text/html" });
          res.end("<html><body>502 Bad Gateway</body></html>");
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            query: q,
            results: [
              {
                url: "https://example.org/guide",
                title: "Example Guide",
                content: "Authoritative guide content for local fixture test.",
                engines: ["duckduckgo"],
              },
            ],
          })
        );
        return;
      }

      if (url.pathname === "/crawl" && req.method === "POST") {
        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
        });
        req.on("end", () => {
          const parsed = JSON.parse(body || "{}") as { urls?: string[] };
          const target = parsed.urls?.[0] || "";
          if (target.includes("empty-page")) {
            res.writeHead(200, { "content-type": "application/json" });
            res.end(JSON.stringify({ success: true, results: [] }));
            return;
          }
          if (target.includes("slow-page")) {
            setTimeout(() => {
              res.writeHead(200, { "content-type": "application/json" });
              res.end(JSON.stringify({ success: true, results: [] }));
            }, 400);
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              success: true,
              results: [
                {
                  url: target,
                  success: true,
                  status_code: 200,
                  markdown: {
                    fit_markdown:
                      "# Fixture Article\n\n" +
                      "Deterministic local HTTP server fixture verifying Crawl4AI response parsing and quality checks. ".repeat(
                        4
                      ),
                  },
                  metadata: { title: "Fixture Article" },
                },
              ],
            })
          );
        });
        return;
      }

      res.writeHead(404);
      res.end("Not Found");
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as { port: number };
    serverUrl = `http://127.0.0.1:${addr.port}`;
    process.env.SEARXNG_URL = serverUrl;
    process.env.CRAWL4AI_URL = serverUrl;
    process.env.RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY = "false";
    process.env.RESEARCH_ALLOW_DIRECT_CRAWL_DEV = "true";
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    setResearchRepositoryForTest(null);
    repo.close();
    for (const [k, v] of Object.entries(envBackup)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  });

  it("distinguishes empty SearXNG results from malformed HTML/JSON and unreachable server", async () => {
    const ok = await searchSearxng({ query: "normal query" });
    expect(ok.results).toHaveLength(1);

    const empty = await searchSearxng({ query: "empty-query" });
    expect(empty.results).toHaveLength(0);

    await expect(searchSearxng({ query: "bad-html" })).rejects.toThrow(
      /Invalid SearXNG JSON payload/i
    );

    process.env.SEARXNG_URL = "http://127.0.0.1:59994";
    await expect(searchSearxng({ query: "unreachable" })).rejects.toThrow(/SearXNG/i);
  });

  it("handles Crawl4AI success, empty results, timeouts, unsafe URLs, and cancellation using local HTTP fixtures", async () => {
    const publicDns = async () => [{ address: "93.184.216.34", family: 4 }];

    const okDoc = await crawlUrlWithCrawl4AI({
      source: {
        id: "s1",
        url: "https://example.org/ok",
        canonicalUrl: "https://example.org/ok",
        title: "OK",
        domain: "example.org",
      },
      dnsLookup: publicDns,
      skipRobotsCheck: true,
      skipEgressPolicyCheck: true,
    });
    expect(okDoc.status).toBe("success");

    const emptyDoc = await crawlUrlWithCrawl4AI({
      source: {
        id: "s2",
        url: "https://example.org/empty-page",
        canonicalUrl: "https://example.org/empty-page",
        title: "Empty",
        domain: "example.org",
      },
      dnsLookup: publicDns,
      skipRobotsCheck: true,
      skipEgressPolicyCheck: true,
    });
    expect(emptyDoc.status).toBe("failed");
    expect(emptyDoc.warnings[0]).toMatch(/empty results/i);

    const timeoutDoc = await crawlUrlWithCrawl4AI({
      source: {
        id: "s3",
        url: "https://example.org/slow-page",
        canonicalUrl: "https://example.org/slow-page",
        title: "Slow",
        domain: "example.org",
      },
      timeoutMs: 60,
      dnsLookup: publicDns,
      skipRobotsCheck: true,
      skipEgressPolicyCheck: true,
    });
    expect(timeoutDoc.status).toBe("timeout");

    // Batch handles blocked private URL without crashing
    const batch = await crawlSourcesBatch(
      [
        {
          id: "s4",
          url: "http://127.0.0.1/secret",
          canonicalUrl: "http://127.0.0.1/secret",
          title: "Local",
          snippet: "",
          domain: "127.0.0.1",
          engines: ["test"],
          query: "test",
          rank: 1,
          discoveredAt: new Date().toISOString(),
        },
      ],
      {
        skipRobotsCheck: true,
        skipEgressPolicyCheck: true,
      }
    );
    expect(batch.documents[0].status).toBe("blocked");

    const ac = new AbortController();
    ac.abort();
    await expect(
      crawlUrlWithCrawl4AI({
        source: {
          id: "s5",
          url: "https://example.org/cancel",
          canonicalUrl: "https://example.org/cancel",
          title: "Cancel",
          domain: "example.org",
        },
        signal: ac.signal,
        skipEgressPolicyCheck: true,
      })
    ).rejects.toMatchObject({ kind: "research_cancelled" });
  });

  it("keeps normal chat mode on the fast direct path without requiring Crawl4AI or creating Deep Research runs", async () => {
    process.env.CRAWL4AI_URL = "http://127.0.0.1:59999";
    process.env.RESEARCH_ENABLE_WEB = "false";

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          model: "meta-llama/llama-3.3-70b-instruct:free",
          choices: [{ message: { content: "SSE streams events over HTTP." } }],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch;

    try {
      const result = await runSingleAgent({
        sessionId: "sess_chat_test",
        query: "Explain how Server-Sent Events work in Next.js",
        workflowMode: "chat",
        mode: "pro",
        selectedModel: "auto",
        webSearchEnabled: true,
        apiKeys: { openrouterKey: "sk-or-v1-test" },
      });

      expect(result.overview).toContain("SSE streams events");
      expect(result.metadata.workflowMode).toBe("chat");
      expect(repo.listRunsBySession("sess_chat_test")).toHaveLength(0);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("keeps planning refinement instructions in planning mode and transitions only on explicit confirmation", async () => {
    const refine = await detectPlanningTransition(
      "Focus specifically on Cache-Control and ETag revalidation.",
      { openrouterKey: "sk-or-v1-test" }
    );
    expect(refine.shouldBeginResearch).toBe(false);

    const confirm = await detectPlanningTransition("proceed", {
      openrouterKey: "sk-or-v1-test",
    });
    expect(confirm.shouldBeginResearch).toBe(true);
  });
});
