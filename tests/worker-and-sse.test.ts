import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { isPermittedTransition, runDeepResearchOrchestrator } from "@/lib/engine/orchestrator";
import { triggerCooperativeCancellation } from "@/lib/engine/run/cancellation";
import { computeContentHash } from "@/lib/engine/fetch/document-normalizer";
import { POST as postResearch } from "@/app/api/research/route";
import { GET as getHealth } from "@/app/api/health/route";
import type { ResearchRunRecord } from "@/lib/engine/types";

describe("SQLite Persistence, Orchestrator State Machine, Cancellation & API Routes", () => {
  let repo: SqliteResearchRepository;

  beforeEach(() => {
    repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
  });

  it("enforces permitted state transitions and prevents duplicate job leasing", () => {
    expect(isPermittedTransition("QUEUED", "VALIDATING")).toBe(true);
    expect(isPermittedTransition("COMPLETED", "SEARCHING")).toBe(false);
    expect(isPermittedTransition("PLANNING", "COMPLETED")).toBe(false);

    const now = new Date().toISOString();
    const run: ResearchRunRecord = {
      id: "res_test_1",
      sessionId: "sess_1",
      query: "Test query",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "QUEUED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    };
    repo.createRun(run);

    expect(repo.tryAcquireLease("res_test_1", "worker-A", 60_000)).toBe(true);
    expect(repo.tryAcquireLease("res_test_1", "worker-B", 60_000)).toBe(false);

    // Event persistence + Last-Event-ID replay
    const e1 = repo.appendEvent("res_test_1", "research_created", { researchId: "res_test_1" });
    const e2 = repo.appendEvent("res_test_1", "plan", { objective: "Test" });
    expect(e1.seq).toBe(1);
    expect(e2.seq).toBe(2);
    expect(repo.listEventsAfter("res_test_1", 1)).toHaveLength(1);
    expect(repo.listEventsAfter("res_test_1", 1)[0].type).toBe("plan");
  });

  it("executes mocked end-to-end Deep Research orchestrator and persists sources, evidence, claims, checkpoint, and report", async () => {
    const now = new Date().toISOString();
    const run: ResearchRunRecord = {
      id: "res_e2e_1",
      sessionId: "sess_1",
      query: "Compare SearXNG and Crawl4AI architecture",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "QUEUED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    };
    repo.createRun(run);

    const docBody =
      "SearXNG is a free internet metasearch engine which aggregates results from multiple search services. " +
      "Crawl4AI is an open-source LLM friendly web crawler and scraper supporting Playwright browser extraction.";
    const hash = computeContentHash(docBody);

    const result = await runDeepResearchOrchestrator({
      researchId: run.id,
      sessionId: run.sessionId,
      query: run.query,
      workflowMode: "research",
      mode: "deep",
      webSearchEnabled: true,
      files: [],
      apiKeys: {}, // Exercises deterministic fallback planner + extractor + deterministic grounded report
      repository: repo,
      searchOverride: async () => ({
        provider: "searxng",
        isDegradedFallback: false,
        warnings: [],
        results: [
          {
            id: "src-searx",
            title: "SearXNG & Crawl4AI Docs",
            url: "https://docs.example.org/arch",
            canonicalUrl: "https://docs.example.org/arch",
            snippet: "SearXNG metasearch and Crawl4AI web crawling.",
            domain: "docs.example.org",
            engines: ["duckduckgo"],
            query: run.query,
            rank: 1,
            discoveredAt: now,
            relevanceScore: 0.92,
            sourceCategory: "official_docs",
          },
        ],
      }),
      crawlOverride: async (sources, opts) => {
        const doc = {
          id: "doc-1",
          sourceId: sources[0].id,
          requestedUrl: sources[0].url,
          finalUrl: sources[0].url,
          canonicalUrl: sources[0].canonicalUrl,
          title: sources[0].title,
          domain: sources[0].domain,
          fetchedAt: now,
          markdown: docBody,
          text: docBody,
          headings: [],
          discoveredLinks: [],
          contentHash: hash,
          status: "success" as const,
          warnings: [],
          byteLength: docBody.length,
        };
        opts.onFetched?.(doc, sources[0]);
        return { documents: [doc], serviceUnavailable: false };
      },
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0].citationKey).toBe("S1");
    expect(result.overview).toContain("Verified Sources");
    expect(repo.getReport(run.id)).not.toBeNull();
    expect(repo.getCheckpoint(run.id)).not.toBeNull();
    expect(repo.getEvidenceList(run.id).length).toBeGreaterThan(0);
    expect(repo.listEventsAfter(run.id, 0).some((e) => e.type === "plan")).toBe(true);
  });

  it("halts cleanly when cooperative cancellation is triggered", async () => {
    const now = new Date().toISOString();
    const run: ResearchRunRecord = {
      id: "res_cancel_1",
      sessionId: "sess_1",
      query: "Cancel test query",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "QUEUED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    };
    repo.createRun(run);
    triggerCooperativeCancellation(repo, run.id);

    await expect(
      runDeepResearchOrchestrator({
        researchId: run.id,
        sessionId: run.sessionId,
        query: run.query,
        workflowMode: "research",
        mode: "deep",
        webSearchEnabled: true,
        files: [],
        apiKeys: {},
        repository: repo,
      })
    ).rejects.toThrow(/cancelled/i);

    expect(repo.getRun(run.id)?.state).toBe("CANCELLED");
  });

  it("validates POST /api/research 400 and 503 responses and GET /api/health", async () => {
    const providerEnvKeys = [
      "NVIDIA_API_KEY",
      "OPENROUTER_API_KEY",
      "OPENAI_API_KEY",
      "ANTHROPIC_API_KEY",
      "GEMINI_API_KEY",
      "GOOGLE_API_KEY",
      "DEEPSEEK_API_KEY",
      "GROQ_API_KEY",
      "MISTRAL_API_KEY",
      "TOGETHER_API_KEY",
      "XAI_API_KEY",
      "CEREBRAS_API_KEY",
      "HF_TOKEN",
      "HUGGINGFACE_API_KEY",
      "OLLAMA_BASE_URL",
      "LMSTUDIO_BASE_URL",
      "CUSTOM_OPENAI_BASE_URL",
      "CUSTOM_OPENAI_API_KEY",
    ];
    const savedEnv: Record<string, string | undefined> = {};
    try {
      for (const k of providerEnvKeys) {
        savedEnv[k] = process.env[k];
        delete process.env[k];
      }

      const badRes = await postResearch(
        new Request("http://localhost:3000/api/research", {
          method: "POST",
          headers: { "content-type": "application/json", host: "localhost:3000" },
          body: JSON.stringify({ query: "   " }),
        })
      );
      expect(badRes.status).toBe(400);

      const noKeyRes = await postResearch(
        new Request("http://localhost:3000/api/research", {
          method: "POST",
          headers: { "content-type": "application/json", host: "localhost:3000" },
          body: JSON.stringify({ query: "Hello" }),
        })
      );
      expect(noKeyRes.status).toBe(503);

      const healthRes = await getHealth();
      const healthBody = await healthRes.json();
      expect(healthRes.status).toBe(503);
      expect(healthBody.database.healthy).toBe(true);
      expect(healthBody.providers.anyConfigured).toBe(false);
    } finally {
      for (const k of providerEnvKeys) {
        if (savedEnv[k] !== undefined) process.env[k] = savedEnv[k];
        else delete process.env[k];
      }
    }
  });
});
