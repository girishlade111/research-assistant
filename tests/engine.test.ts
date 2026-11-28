import { describe, it, expect } from "vitest";
import { getBudgetLimitsForMode } from "@/lib/engine/config";
import { deterministicIntent, isSimpleGreeting } from "@/lib/engine/research/intent";
import { buildDeterministicFallbackPlan, generateResearchPlan } from "@/lib/engine/research/planner";
import { buildInitialSearchQueries } from "@/lib/engine/research/query-generator";
import { verifyQuoteInText } from "@/lib/engine/extract/evidence";
import { buildClaimRegistry } from "@/lib/engine/extract/claims";
import { detectContradictions } from "@/lib/engine/verify/contradictions";
import { evaluateResearchCoverage } from "@/lib/engine/research/coverage";
import { ResearchBudgetManager } from "@/lib/engine/budget/tracker";
import type { CrawledDocument, Evidence } from "@/lib/engine/types";

describe("Research Engine: Planner, Evidence, Claims, Contradictions & Coverage", () => {
  it("recognizes simple greetings and avoids expensive web pipeline", () => {
    expect(isSimpleGreeting("Hello!")).toBe(true);
    expect(isSimpleGreeting("Compare React 19 vs Svelte 5")).toBe(false);
    const intent = deterministicIntent({
      query: "hi",
      workflowMode: "chat",
      mode: "pro",
      hasFiles: false,
      webSearchEnabled: true,
    });
    expect(intent.isSimpleConversation).toBe(true);
    expect(intent.requiresWebResearch).toBe(false);
  });

  it("falls back to deterministic plan when AI planner produces invalid JSON or no keys exist", async () => {
    const intent = deterministicIntent({
      query: "Compare Vitest vs Jest for TypeScript projects",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const limits = getBudgetLimitsForMode("deep");
    const budget = new ResearchBudgetManager("deep");

    const plan = await generateResearchPlan({
      intent,
      limits,
      apiKeys: {},
      budget,
      hasFiles: false,
    });

    expect(plan.isFallbackPlan).toBe(true);
    expect(plan.subQuestions.length).toBeGreaterThanOrEqual(2);
    expect(plan.subQuestions.length).toBeLessThanOrEqual(limits.maxQuestions);

    const queries = buildInitialSearchQueries(plan, intent, limits.maxSearchQueries);
    expect(queries.length).toBeGreaterThan(0);
    expect(new Set(queries.map((q) => q.query.toLowerCase())).size).toBe(queries.length);
  });

  it("verifies exact quote containment and rejects fabricated quotes", () => {
    const body = "Next.js 16 introduced Turbopack as the default bundler for production and development.";
    expect(verifyQuoteInText("Turbopack as the default bundler", body)).toBe(true);
    expect(verifyQuoteInText("Next.js 16 removed React completely", body)).toBe(false);
  });

  it("tracks claim provenance and source independence across duplicate content hashes", () => {
    const docs: CrawledDocument[] = [
      {
        id: "doc-1",
        sourceId: "src-1",
        requestedUrl: "https://a.example.com",
        finalUrl: "https://a.example.com",
        canonicalUrl: "https://a.example.com",
        title: "Source A",
        domain: "a.example.com",
        fetchedAt: new Date().toISOString(),
        markdown: "Widget X costs 40 USD per month.",
        text: "Widget X costs 40 USD per month.",
        headings: [],
        discoveredLinks: [],
        contentHash: "samehash1234567890",
        status: "success",
        warnings: [],
      },
      {
        id: "doc-2",
        sourceId: "src-2",
        requestedUrl: "https://b.example.com",
        finalUrl: "https://b.example.com",
        canonicalUrl: "https://b.example.com",
        title: "Mirror B",
        domain: "b.example.com",
        fetchedAt: new Date().toISOString(),
        markdown: "Widget X costs 40 USD per month.",
        text: "Widget X costs 40 USD per month.",
        headings: [],
        discoveredLinks: [],
        contentHash: "samehash1234567890",
        status: "success",
        warnings: [],
      },
    ];

    const ev: Evidence[] = [
      {
        id: "ev-1",
        sourceId: "src-1",
        documentId: "doc-1",
        researchQuestionId: "q1",
        claimText: "Widget X costs 40 USD per month.",
        exactQuote: "Widget X costs 40 USD per month.",
        sourceContentHash: "samehash1234567890",
        extractedAt: new Date().toISOString(),
        quoteVerified: true,
        originKind: "web",
      },
      {
        id: "ev-2",
        sourceId: "src-2",
        documentId: "doc-2",
        researchQuestionId: "q1",
        claimText: "Widget X costs 40 USD per month.",
        exactQuote: "Widget X costs 40 USD per month.",
        sourceContentHash: "samehash1234567890",
        extractedAt: new Date().toISOString(),
        quoteVerified: true,
        originKind: "web",
      },
    ];

    const claims = buildClaimRegistry(ev, docs);
    expect(claims).toHaveLength(1);
    expect(claims[0].sourceIds).toEqual(["src-1", "src-2"]);
    // Same content hash -> only 1 independent confirmation!
    expect(claims[0].independentSourceCount).toBe(1);
  });

  it("detects numerical contradictions while ignoring different product versions", () => {
    const result = detectContradictions([
      {
        id: "c1",
        text: "System throughput is 100 seconds latency under benchmark A",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["e1"],
        contradictingEvidenceIds: [],
        sourceIds: ["s1"],
        independentSourceCount: 1,
        verificationStatus: "partially_supported",
        contested: false,
      },
      {
        id: "c2",
        text: "System throughput is 250 seconds latency under benchmark A",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["e2"],
        contradictingEvidenceIds: [],
        sourceIds: ["s2"],
        independentSourceCount: 1,
        verificationStatus: "partially_supported",
        contested: false,
      },
      {
        id: "c3",
        text: "Framework latency was 10 seconds in v1.0",
        researchQuestionId: "q2",
        supportingEvidenceIds: ["e3"],
        contradictingEvidenceIds: [],
        sourceIds: ["s3"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
        contextMetadata: { version: "v1.0" },
      },
      {
        id: "c4",
        text: "Framework latency was 2 seconds in v2.0",
        researchQuestionId: "q2",
        supportingEvidenceIds: ["e4"],
        contradictingEvidenceIds: [],
        sourceIds: ["s4"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
        contextMetadata: { version: "v2.0" },
      },
    ]);

    expect(result.contradictions).toHaveLength(1);
    expect(result.contradictions[0].kind).toBe("numerical");
    expect(result.claims.find((c) => c.id === "c1")?.contested).toBe(true);
    expect(result.claims.find((c) => c.id === "c3")?.contested).toBe(false);
  });

  it("evaluates sub-question coverage deterministically", () => {
    const intent = deterministicIntent({
      query: "Analyze Node.js SQLite support",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const plan = buildDeterministicFallbackPlan(intent, getBudgetLimitsForMode("deep"));
    const cov = evaluateResearchCoverage({
      plan,
      evidence: [],
      claims: [],
      contradictions: [],
    });
    expect(cov.adequateCoverage).toBe(false);
    expect(cov.uncoveredQuestionIds.length).toBeGreaterThan(0);
  });
});
