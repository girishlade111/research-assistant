import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { SqliteResearchRepository } from "@/lib/engine/run/store";
import { ResearchBudgetManager } from "@/lib/engine/budget/tracker";
import { validateAndNormalizeReportCitations } from "@/lib/engine/verify/citations";
import { runReportQualityGate } from "@/lib/engine/report/quality-gate";
import { computeDocumentShingleSimilarity, buildDocumentIndependenceGroups } from "@/lib/engine/extract/claims";
import { detectContradictions } from "@/lib/engine/verify/contradictions";
import { deterministicIntent } from "@/lib/engine/research/intent";
import { buildDeterministicFallbackPlan } from "@/lib/engine/research/planner";
import type { CrawledDocument, ResearchClaim, ResearchSource } from "@/lib/engine/types";

describe("Verification Hardening, Budget Boundaries, Worker Fencing & SQLite Persistence", () => {
  it("enforces model-call cap across internal retry HTTP attempts", () => {
    const budget = new ResearchBudgetManager("deep", {
      limits: {
        maxModelCalls: 3,
        reservedSynthesisCalls: 1,
      },
    });

    const first = budget.tryReserveAiCall({ forSynthesis: false });
    expect(first.allowed).toBe(true);
    budget.commitAiCall();

    // 1 call used, 1 reserved for synthesis => 1 retry allowed before hitting cap
    expect(budget.tryConsumeRetryHttpAttempt(false)).toBe(true);
    // Now 2 calls used + 1 synthesis reserve == 3 => retry must be rejected!
    expect(budget.tryConsumeRetryHttpAttempt(false)).toBe(false);
    expect(budget.snapshot().aiCalls).toBe(2);
    expect(budget.snapshot().retryAttempts).toBe(1);
  });

  it("removes unsupported sentences relying solely on fabricated citations and records ReportClaim[]", () => {
    const sources: ResearchSource[] = [
      {
        id: "src-1",
        citationKey: "S1",
        title: "Verified Docs",
        snippet: "Valid quote",
        url: "https://docs.example.org/v1",
        domain: "docs.example.org",
      },
    ];

    const report = [
      "## Findings",
      "Real feature is supported in v2 [S1]. Fabricated feature increases speed by 900% [S99].",
    ].join("\n");

    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: report,
      sources,
      claims: [
        {
          id: "c1",
          text: "Real feature is supported in v2",
          researchQuestionId: "q1",
          supportingEvidenceIds: ["ev-1"],
          contradictingEvidenceIds: [],
          sourceIds: ["src-1"],
          independentSourceCount: 1,
          verificationStatus: "supported",
          contested: false,
        },
      ],
    });

    expect(validated.normalizedMarkdown).toContain("Real feature is supported in v2 [1].");
    expect(validated.normalizedMarkdown).not.toContain("Fabricated feature increases speed");
    expect(validated.validation.removedUnsupportedStatements).toBeGreaterThanOrEqual(1);
    expect(validated.validation.reportClaims?.some((rc) => rc.validationStatus === "removed")).toBe(true);
    expect(validated.validation.reportClaims?.some((rc) => rc.validationStatus === "verified")).toBe(true);

    const intent = deterministicIntent({
      query: "Real feature in v2",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const gate = runReportQualityGate({
      reportMarkdown: validated.normalizedMarkdown,
      intent,
      plan: buildDeterministicFallbackPlan(intent, new ResearchBudgetManager("deep").limits),
      sources,
      evidence: [],
      claims: [],
      contradictions: [],
      citationValidation: validated.validation,
      isDegradedSearch: false,
    });
    expect(gate.status).toBe("PARTIAL");
  });

  it("detects near-duplicate syndicated documents via 5-gram shingle overlap", () => {
    const baseText =
      "ResAgent provides deterministic deep research with SearXNG metasearch and Crawl4AI webpage extraction across multi-step verification pipelines for engineers.";
    const syndicatedText =
      "ResAgent provides deterministic deep research with SearXNG metasearch and Crawl4AI webpage extraction across multi-step verification pipelines for developers today.";

    const sim = computeDocumentShingleSimilarity(baseText, syndicatedText);
    expect(sim).toBeGreaterThanOrEqual(0.6);

    const docs: CrawledDocument[] = [
      {
        id: "d1",
        sourceId: "s1",
        requestedUrl: "https://a.example.com/post",
        finalUrl: "https://a.example.com/post",
        canonicalUrl: "https://a.example.com/post",
        title: "Post A",
        domain: "a.example.com",
        fetchedAt: new Date().toISOString(),
        markdown: baseText,
        text: baseText,
        headings: [],
        discoveredLinks: [],
        contentHash: "hash-a",
        status: "success",
        warnings: [],
      },
      {
        id: "d2",
        sourceId: "s2",
        requestedUrl: "https://b.example.com/repost",
        finalUrl: "https://b.example.com/repost",
        canonicalUrl: "https://b.example.com/repost",
        title: "Post B",
        domain: "b.example.com",
        fetchedAt: new Date().toISOString(),
        markdown: syndicatedText,
        text: syndicatedText,
        headings: [],
        discoveredLinks: [],
        contentHash: "hash-b",
        status: "success",
        warnings: [],
      },
    ];

    const groups = buildDocumentIndependenceGroups(docs);
    expect(groups.get("d1")).toBe(groups.get("d2"));
  });

  it("handles currency and small-margin measured contradictions accurately", () => {
    const out = detectContradictions([
      {
        id: "c1",
        text: "API pricing is $100 per month on standard tier",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["e1"],
        contradictingEvidenceIds: [],
        sourceIds: ["s1"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
      },
      {
        id: "c2",
        text: "API pricing is $105 per month on standard tier",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["e2"],
        contradictingEvidenceIds: [],
        sourceIds: ["s2"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
      },
      {
        id: "c3",
        text: "European tier pricing is €100 per month",
        researchQuestionId: "q2",
        supportingEvidenceIds: ["e3"],
        contradictingEvidenceIds: [],
        sourceIds: ["s3"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
      },
      {
        id: "c4",
        text: "US tier pricing is $100 per month",
        researchQuestionId: "q2",
        supportingEvidenceIds: ["e4"],
        contradictingEvidenceIds: [],
        sourceIds: ["s4"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
      },
    ]);

    expect(out.contradictions).toHaveLength(1);
    expect(out.contradictions[0].claimIds).toEqual(["c1", "c2"]);
  });

  it("preserves run, checkpoint, budget, and lease fencing across SQLite database reopen", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-sqlite-"));
    const dbFile = path.join(tmpDir, "test.db");

    try {
      const repo1 = new SqliteResearchRepository(dbFile);
      const now = new Date().toISOString();
      repo1.createRun({
        id: "res_persist_1",
        sessionId: "sess_persist",
        query: "SQLite reopen test",
        workflowMode: "research",
        mode: "deep",
        selectedModel: "auto",
        webSearchEnabled: true,
        state: "PLANNING",
        cancelRequested: false,
        createdAt: now,
        updatedAt: now,
      });
      expect(repo1.tryAcquireLease("res_persist_1", "worker-1", 60_000)).toBe(true);
      expect(repo1.isLeaseOwner("res_persist_1", "worker-1")).toBe(true);
      expect(repo1.isLeaseOwner("res_persist_1", "worker-stale")).toBe(false);
      repo1.saveBudgetUsage("res_persist_1", {
        searchQueries: 2,
        crawlAttempts: 1,
        successfulCrawls: 1,
        rounds: 1,
        aiCalls: 3,
        inputTokens: 500,
        outputTokens: 200,
        estimatedCostUsd: null,
        usageEstimated: true,
        retryAttempts: 0,
        downloadedBytes: 1024,
        elapsedMs: 1200,
      });
      repo1.close();

      // Reopen on simulated process restart
      const repo2 = new SqliteResearchRepository(dbFile);
      const loadedRun = repo2.getRun("res_persist_1");
      const loadedBudget = repo2.getBudgetUsage("res_persist_1");
      expect(loadedRun?.state).toBe("PLANNING");
      expect(loadedBudget?.aiCalls).toBe(3);
      expect(loadedBudget?.inputTokens).toBe(500);
      repo2.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("flags unrelated real citations and uncited quantitative assertions to prevent false COMPLETED", () => {
    const sources: ResearchSource[] = [
      {
        id: "src-1",
        citationKey: "S1",
        title: "Node.js SQLite Docs",
        snippet: "DatabaseSync provides synchronous SQLite access.",
        url: "https://nodejs.org/docs/latest/api/sqlite.html",
        canonicalUrl: "https://nodejs.org/docs/latest/api/sqlite.html",
        domain: "nodejs.org",
      },
    ];
    const claims: ResearchClaim[] = [
      {
        id: "c1",
        text: "Node.js SQLite provides synchronous DatabaseSync APIs.",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["e1"],
        contradictingEvidenceIds: [],
        sourceIds: ["src-1"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
      },
    ];

    // Case A: Real citation [S1] attached to unrelated assertion about Kubernetes pods
    const unrelated = validateAndNormalizeReportCitations({
      reportMarkdown: "Kubernetes autoscaling deploys 42 replica containers across clusters [S1].",
      sources,
      claims,
    });
    expect(unrelated.validation.reportClaims?.[0].validationStatus).toBe("unverified");

    const intent = deterministicIntent({
      query: "Node.js SQLite DatabaseSync API",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const gateA = runReportQualityGate({
      reportMarkdown: "Node.js SQLite autoscaling: " + unrelated.normalizedMarkdown,
      intent,
      plan: buildDeterministicFallbackPlan(intent, new ResearchBudgetManager("deep").limits),
      sources,
      evidence: [],
      claims,
      contradictions: [],
      citationValidation: unrelated.validation,
      isDegradedSearch: false,
    });
    expect(gateA.status).toBe("PARTIAL");

    // Case B: Uncited quantitative claim while sources exist
    const uncited = validateAndNormalizeReportCitations({
      reportMarkdown: "Throughput reaches 9999 ms under normal desktop workloads.",
      sources,
      claims,
    });
    expect(uncited.validation.uncitedClaimCount).toBeGreaterThanOrEqual(1);
    expect(uncited.validation.reportClaims?.[0].validationStatus).toBe("unverified");
  });

  it("achieves legitimate COMPLETED state on positive-control benchmark cases and PARTIAL on negative controls", async () => {
    const { runControlledBenchmarkSuite } = await import("@/lib/engine/benchmark/harness");
    const suite = await runControlledBenchmarkSuite();
    expect(suite.summary.positiveControlsTotal).toBe(2);
    expect(suite.summary.positiveControlsPassed).toBe(2);
    expect(suite.summary.negativeControlsPassed).toBe(suite.summary.negativeControlsTotal);
  });
});
