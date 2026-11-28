import { describe, it, expect } from "vitest";
import { ResearchBudgetManager } from "@/lib/engine/budget/tracker";
import { buildDeterministicPartialReport } from "@/lib/engine/report/writer";
import { deterministicIntent } from "@/lib/engine/research/intent";
import { buildDeterministicFallbackPlan } from "@/lib/engine/research/planner";

describe("Budget Enforcement & Partial Reporting", () => {
  it("enforces search, crawl, and AI call caps including reserved synthesis calls", () => {
    const budget = new ResearchBudgetManager("deep", {
      limits: {
        maxSearchQueries: 2,
        maxCrawlAttempts: 3,
        maxSelectedCrawls: 2,
        maxModelCalls: 4,
        reservedSynthesisCalls: 2,
      },
    });

    // Concurrent search reservations cannot exceed 2
    expect(budget.tryReserveSearch()).toBe(true);
    expect(budget.tryReserveSearch()).toBe(true);
    expect(budget.tryReserveSearch()).toBe(false);
    budget.commitSearch(true);
    budget.commitSearch(true);

    // Concurrent crawl reservations cannot exceed 3 attempts
    expect(budget.tryReserveCrawlAttempt()).toBe(true);
    expect(budget.tryReserveCrawlAttempt()).toBe(true);
    expect(budget.tryReserveCrawlAttempt()).toBe(true);
    expect(budget.tryReserveCrawlAttempt()).toBe(false);
    budget.commitCrawl(true, 1024);
    budget.commitCrawl(false, 0);
    budget.commitCrawl(true, 2048);

    // Non-synthesis AI calls stop when only reservedSynthesisCalls remain
    expect(budget.tryReserveAiCall({ forSynthesis: false }).allowed).toBe(true);
    expect(budget.tryReserveAiCall({ forSynthesis: false }).allowed).toBe(true);
    expect(budget.tryReserveAiCall({ forSynthesis: false }).allowed).toBe(false);

    // Reserved synthesis calls ARE still permitted
    expect(budget.tryReserveAiCall({ forSynthesis: true }).allowed).toBe(true);
    budget.commitAiCall({
      usage: { prompt_tokens: 500, completion_tokens: 200, total_tokens: 700 },
      estimatedCostUsd: null,
    });

    const snap = budget.snapshot();
    expect(snap.searchQueries).toBe(2);
    expect(snap.crawlAttempts).toBe(3);
    expect(snap.successfulCrawls).toBe(2);
    expect(snap.downloadedBytes).toBe(3072);
    expect(snap.estimatedCostUsd).toBeNull();
  });

  it("enforces token and cost caps and produces transparent partial report", () => {
    const budget = new ResearchBudgetManager("deep", {
      limits: {
        maxInputTokens: 1000,
        maxEstimatedCostUsd: 0.05,
      },
    });

    budget.commitAiCall({
      usage: { prompt_tokens: 1100, completion_tokens: 100, total_tokens: 1200 },
      estimatedCostUsd: 0.06,
    });

    expect(budget.tryReserveAiCall({ forSynthesis: true }).allowed).toBe(false);

    const intent = deterministicIntent({
      query: "Compare SQLite and Postgres",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const plan = buildDeterministicFallbackPlan(intent, budget.limits);
    const partialMd = buildDeterministicPartialReport({
      intent,
      plan,
      sources: [],
      claims: [],
      contradictions: [],
      limitations: ["Token budget exhausted before synthesis."],
      partialReason: "Token budget exhausted",
    });

    expect(partialMd).toContain("Partial Research Notice");
    expect(partialMd).toContain("Token budget exhausted");
  });
});
