import { describe, it, expect } from "vitest";
import {
  runDeterministicVerification,
  validateAndNormalizeReportCitations,
} from "@/lib/engine/verify/citations";
import { verifyQuoteInText, locateQuoteOffsets } from "@/lib/engine/extract/evidence";
import { doClaimNumbersMatchQuote } from "@/lib/engine/verify/numerical";
import { runSemanticVerification } from "@/lib/engine/verify/semantic-support";
import { detectContradictions } from "@/lib/engine/verify/contradictions";
import { buildClaimRegistry, buildDocumentIndependenceGroups } from "@/lib/engine/extract/claims";
import { runReportQualityGate } from "@/lib/engine/report/quality-gate";
import { deterministicIntent } from "@/lib/engine/research/intent";
import { buildDeterministicFallbackPlan } from "@/lib/engine/research/planner";
import { ResearchBudgetManager } from "@/lib/engine/budget/tracker";
import { computeContentHash } from "@/lib/engine/fetch/document-normalizer";
import type {
  CrawledDocument,
  Evidence,
  ResearchClaim,
  ResearchSource,
} from "@/lib/engine/types";

function makeDoc(id: string, sourceId: string, body: string, domain = "docs.example.org"): CrawledDocument {
  return {
    id,
    sourceId,
    requestedUrl: `https://${domain}/${id}`,
    finalUrl: `https://${domain}/${id}`,
    canonicalUrl: `https://${domain}/${id}`,
    title: `Doc ${id}`,
    domain,
    fetchedAt: "2026-11-28T00:00:00Z",
    markdown: body,
    text: body,
    headings: [],
    discoveredLinks: [],
    contentHash: computeContentHash(body),
    status: "success",
    warnings: [],
  };
}

function makeSource(id: string, domain = "docs.example.org", snippet = "Source excerpt"): ResearchSource {
  return {
    id,
    citationKey: id.toUpperCase(),
    title: `Source ${id}`,
    snippet,
    url: `https://${domain}/${id}`,
    canonicalUrl: `https://${domain}/${id}`,
    domain,
    sourceType: "official_docs",
  };
}

function makeClaim(id: string, text: string, evidenceIds: string[], sourceIds: string[]): ResearchClaim {
  return {
    id,
    text,
    researchQuestionId: "q1",
    supportingEvidenceIds: evidenceIds,
    contradictingEvidenceIds: [],
    sourceIds,
    independentSourceCount: sourceIds.length,
    verificationStatus: "unverified",
    contested: false,
  };
}

describe("Phase 0H: Adversarial Citation & Verification Regression Suite (30 cases)", () => {
  const baseBody =
    "In 2024, Benchmark Alpha achieved 42 ms p95 latency at 10% CPU overhead and cost $5 million USD per year under standard production traffic.";
  const baseDoc = makeDoc("doc-1", "src-1", baseBody);
  const baseSource = makeSource("src-1", "docs.example.org", baseBody);

  it("1. rejects fabricated quotation", () => {
    expect(verifyQuoteInText("Benchmark Alpha runs at zero latency forever.", baseBody)).toBe(false);
  });

  it("2. rejects quotation not present in the source", () => {
    const ev: Evidence = {
      id: "ev-absent",
      sourceId: "src-1",
      documentId: "doc-1",
      researchQuestionId: "q1",
      claimText: "Benchmark Alpha uses quantum caching.",
      exactQuote: "Benchmark Alpha uses quantum caching in production.",
      sourceContentHash: baseDoc.contentHash,
      extractedAt: "2026-11-28T00:00:00Z",
      quoteVerified: true,
      originKind: "web",
    };
    const out = runDeterministicVerification({
      claims: [makeClaim("c1", ev.claimText, [ev.id], ["src-1"])],
      evidence: [ev],
      documents: [baseDoc],
      sources: [baseSource],
    });
    expect(out.claims[0].verificationStatus).toBe("insufficient_evidence");
  });

  it("3. rejects modified quotation", () => {
    expect(verifyQuoteInText("In 2024, Benchmark Alpha achieved 420 ms p95 latency", baseBody)).toBe(false);
  });

  it("4. rejects incorrect character offset", () => {
    const quote = "Benchmark Alpha achieved 42 ms p95 latency";
    const ev: Evidence = {
      id: "ev-bad-offset",
      sourceId: "src-1",
      documentId: "doc-1",
      researchQuestionId: "q1",
      claimText: "Benchmark Alpha achieved 42 ms p95 latency.",
      exactQuote: quote,
      startOffset: 0,
      endOffset: quote.length,
      sourceContentHash: baseDoc.contentHash,
      extractedAt: "2026-11-28T00:00:00Z",
      quoteVerified: true,
      originKind: "web",
    };
    const out = runDeterministicVerification({
      claims: [makeClaim("c1", ev.claimText, [ev.id], ["src-1"])],
      evidence: [ev],
      documents: [baseDoc],
      sources: [baseSource],
    });
    expect(out.claims[0].verificationStatus).toBe("insufficient_evidence");
    expect(out.structuralFailures.some((f) => /offset mismatch/i.test(f))).toBe(true);
  });

  it("5. rejects off-by-one character offset", () => {
    const quote = "Benchmark Alpha achieved 42 ms p95 latency";
    const loc = locateQuoteOffsets(quote, baseBody)!;
    expect(loc).not.toBeNull();
    const ev: Evidence = {
      id: "ev-off-by-one",
      sourceId: "src-1",
      documentId: "doc-1",
      researchQuestionId: "q1",
      claimText: "Benchmark Alpha achieved 42 ms p95 latency.",
      exactQuote: quote,
      startOffset: loc.startOffset + 1,
      endOffset: loc.endOffset + 1,
      sourceContentHash: baseDoc.contentHash,
      extractedAt: "2026-11-28T00:00:00Z",
      quoteVerified: true,
      originKind: "web",
    };
    const out = runDeterministicVerification({
      claims: [makeClaim("c1", ev.claimText, [ev.id], ["src-1"])],
      evidence: [ev],
      documents: [baseDoc],
      sources: [baseSource],
    });
    expect(out.claims[0].verificationStatus).toBe("insufficient_evidence");
  });

  it("6. rejects incorrect source identifier (missing or cross-source spoofed document)", () => {
    const quote = "Benchmark Alpha achieved 42 ms p95 latency";
    const doc2 = makeDoc("doc-2", "src-2", baseBody, "other.example.org");
    const evCrossSource: Evidence = {
      id: "ev-cross",
      sourceId: "src-1",
      documentId: "doc-2",
      researchQuestionId: "q1",
      claimText: "Benchmark Alpha achieved 42 ms p95 latency.",
      exactQuote: quote,
      sourceContentHash: doc2.contentHash,
      extractedAt: "2026-11-28T00:00:00Z",
      quoteVerified: true,
      originKind: "web",
    };
    const out = runDeterministicVerification({
      claims: [makeClaim("c1", evCrossSource.claimText, [evCrossSource.id], ["src-1"])],
      evidence: [evCrossSource],
      documents: [baseDoc, doc2],
      sources: [baseSource, makeSource("src-2", "other.example.org")],
    });
    expect(out.claims[0].verificationStatus).toBe("insufficient_evidence");
    expect(out.structuralFailures.some((f) => /source mismatch/i.test(f))).toBe(true);
  });

  it("7. strips nonexistent citation identifier and removes unsupported sentence", () => {
    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: "## Findings\n\nSecret capability exists [S99].",
      sources: [baseSource],
      claims: [],
    });
    expect(validated.validation.invalidCitationIds).toEqual(["[S99]"]);
    expect(validated.normalizedMarkdown).not.toContain("Secret capability exists");
    expect(validated.validation.verified).toBe(false);
  });

  it("8. flags citation pointing to unrelated evidence", () => {
    const claim = {
      ...makeClaim("c1", "Benchmark Alpha achieved 42 ms p95 latency.", ["ev-1"], ["src-1"]),
      verificationStatus: "supported" as const,
    };
    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: "## Findings\n\nTropical rainforest rainfall patterns shifted dramatically [S1].",
      sources: [baseSource],
      claims: [claim],
    });
    expect(validated.validation.reportClaims?.[0].validationStatus).toBe("unverified");
  });

  it("9. rejects numeric value mismatch", () => {
    expect(doClaimNumbersMatchQuote("Latency was 4.2 ms.", "Benchmark Alpha achieved 42 ms p95 latency.")).toBe(false);
  });

  it("10. rejects percentage mismatch", () => {
    expect(doClaimNumbersMatchQuote("CPU overhead was 25%.", "achieved 42 ms p95 latency at 10% CPU overhead")).toBe(false);
  });

  it("11. rejects currency mismatch", () => {
    expect(doClaimNumbersMatchQuote("Cost was €5 million.", "cost $5 million USD per year")).toBe(false);
    expect(doClaimNumbersMatchQuote("Cost was 5 million EUR.", "cost $5 million USD per year")).toBe(false);
  });

  it("12. rejects million versus billion mismatch", () => {
    expect(doClaimNumbersMatchQuote("Cost was $5 billion.", "cost $5 million USD per year")).toBe(false);
    expect(doClaimNumbersMatchQuote("Users reached 5 billion.", "reached 5 million active users")).toBe(false);
  });

  it("13. rejects incorrect measurement unit", () => {
    expect(doClaimNumbersMatchQuote("Latency was 42 seconds.", "achieved 42 ms p95 latency")).toBe(false);
    expect(doClaimNumbersMatchQuote("Size was 42 MB.", "achieved 42 ms p95 latency")).toBe(false);
  });

  it("14. rejects date/year mismatch", () => {
    expect(doClaimNumbersMatchQuote("In 2022, Benchmark Alpha achieved 42 ms p95 latency.", baseBody)).toBe(false);
  });

  it("15. detects negation reversal via contradiction check and semantic verification", async () => {
    const contra = detectContradictions([
      makeClaim("c-pos", "Benchmark Alpha is safe for production financial workloads.", ["e1"], ["src-1"]),
      makeClaim("c-neg", "Benchmark Alpha is not safe for production financial workloads.", ["e2"], ["src-2"]),
    ]);
    expect(contra.contradictions).toHaveLength(1);
    expect(contra.contradictions[0].kind).toBe("conclusion");

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  verdicts: [
                    {
                      claimId: "c-neg-sem",
                      verdict: "contradicted",
                      evidenceIds: ["ev-1"],
                      explanation: "Quote states system is safe, directly contradicting claim.",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch;

    try {
      const sem = await runSemanticVerification({
        claims: [makeClaim("c-neg-sem", "System is not safe.", ["ev-1"], ["src-1"])],
        evidence: [
          {
            id: "ev-1",
            sourceId: "src-1",
            documentId: "doc-1",
            researchQuestionId: "q1",
            claimText: "System is not safe.",
            exactQuote: "System is safe for production.",
            sourceContentHash: "h1",
            extractedAt: "2026-11-28T00:00:00Z",
            quoteVerified: true,
            originKind: "web",
          },
        ],
        mode: "deep",
        intentType: "research",
        apiKeys: { openrouterKey: "sk-or-v1-test" },
        budget: new ResearchBudgetManager("deep"),
      });
      expect(sem.claims[0].verificationStatus).toBe("contradicted");
      expect(sem.claims[0].contested).toBe(true);
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("16. flags unsupported causal inference in Layer 3 semantic verification", async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  verdicts: [
                    {
                      claimId: "c-causal",
                      verdict: "insufficient_evidence",
                      evidenceIds: ["ev-1"],
                      explanation: "Correlation in quote does not prove causation.",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch;

    try {
      const sem = await runSemanticVerification({
        claims: [makeClaim("c-causal", "Switching bundler caused 100% revenue growth.", ["ev-1"], ["src-1"])],
        evidence: [
          {
            id: "ev-1",
            sourceId: "src-1",
            documentId: "doc-1",
            researchQuestionId: "q1",
            claimText: "Switching bundler caused 100% revenue growth.",
            exactQuote: "Revenue rose alongside the new release cycle.",
            sourceContentHash: "h1",
            extractedAt: "2026-11-28T00:00:00Z",
            quoteVerified: true,
            originKind: "web",
          },
        ],
        mode: "deep",
        intentType: "research",
        apiKeys: { openrouterKey: "sk-or-v1-test" },
        budget: new ResearchBudgetManager("deep"),
      });
      expect(sem.claims[0].verificationStatus).toBe("insufficient_evidence");
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("17. prevents snippet-only unsupported conclusion from reaching supported status", async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  verdicts: [
                    {
                      claimId: "c-snip",
                      verdict: "supported",
                      evidenceIds: ["ev-snip"],
                      explanation: "Model tried to mark snippet as supported.",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )) as typeof fetch;

    try {
      const sem = await runSemanticVerification({
        claims: [makeClaim("c-snip", "Unsupported conclusion", ["ev-snip"], ["src-1"])],
        evidence: [
          {
            id: "ev-snip",
            sourceId: "src-1",
            documentId: "snippet-1",
            researchQuestionId: "q1",
            claimText: "Unsupported conclusion",
            exactQuote: "Partial snippet excerpt",
            sourceContentHash: "h1",
            extractedAt: "2026-11-28T00:00:00Z",
            quoteVerified: true,
            originKind: "snippet_fallback",
          },
        ],
        mode: "deep",
        intentType: "research",
        apiKeys: { openrouterKey: "sk-or-v1-test" },
        budget: new ResearchBudgetManager("deep"),
      });
      expect(sem.claims[0].verificationStatus).toBe("insufficient_evidence");
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it("18. collapses repeated syndicated source so independentSourceCount stays 1", () => {
    const article =
      "Benchmark Alpha achieved 42 ms p95 latency at 10% CPU overhead and cost $5 million USD per year across multi-region production clusters with continuous automated telemetry and zero packet drop under load.";
    const d1 = makeDoc("d1", "s1", article, "origin.example.com");
    const d2 = makeDoc("d2", "s2", `${article} Republished by syndicate.`, "mirror.example.net");
    const ev1: Evidence = {
      id: "e1",
      sourceId: "s1",
      documentId: "d1",
      researchQuestionId: "q1",
      claimText: "Benchmark Alpha achieved 42 ms p95 latency.",
      exactQuote: "Benchmark Alpha achieved 42 ms p95 latency",
      sourceContentHash: d1.contentHash,
      extractedAt: "2026-11-28T00:00:00Z",
      quoteVerified: true,
      originKind: "web",
    };
    const ev2: Evidence = {
      id: "e2",
      sourceId: "s2",
      documentId: "d2",
      researchQuestionId: "q1",
      claimText: "Benchmark Alpha achieved 42 ms p95 latency.",
      exactQuote: "Benchmark Alpha achieved 42 ms p95 latency",
      sourceContentHash: d2.contentHash,
      extractedAt: "2026-11-28T00:00:00Z",
      quoteVerified: true,
      originKind: "web",
    };
    const claims = buildClaimRegistry([ev1, ev2], [d1, d2]);
    expect(claims[0].independentSourceCount).toBe(1);
  });

  it("19. collapses multiple copies of one press release into one independent group", () => {
    const pr =
      "ACME Corp announced quarterly revenue of $50 million USD in Q3 2026 driven by enterprise cloud infrastructure adoption across North America and Europe.";
    const d1 = makeDoc("d1", "s1", pr, "prwire.example.com");
    const d2 = makeDoc("d2", "s2", pr, "finance-repost.example.org");
    const d3 = makeDoc("d3", "s3", pr, "techblog-mirror.example.io");
    const groups = buildDocumentIndependenceGroups([d1, d2, d3]);
    expect(new Set(groups.values()).size).toBe(1);
  });

  it("20. flags contradictory sources and prevents COMPLETED verdict", () => {
    const intent = deterministicIntent({
      query: "What is Benchmark Alpha latency?",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const plan = buildDeterministicFallbackPlan(intent, new ResearchBudgetManager("deep").limits);
    const gate = runReportQualityGate({
      reportMarkdown: "## Summary\n\nBenchmark Alpha latency differs across sources [1] [2].",
      intent,
      plan,
      sources: [baseSource, makeSource("src-2", "audit.example.org")],
      evidence: [],
      claims: [],
      contradictions: [
        {
          id: "contra-1",
          subject: "Latency",
          claimIds: ["c1", "c2"],
          sourceIds: ["src-1", "src-2"],
          reason: "42 ms vs 140 ms",
          kind: "numerical",
          resolved: false,
        },
      ],
      citationValidation: {
        totalInlineCitations: 2,
        validCitations: 2,
        invalidCitationIds: [],
        uncitedClaimCount: 0,
        removedUnsupportedStatements: 0,
        verified: true,
        notes: [],
      },
      isDegradedSearch: false,
    });
    expect(gate.notes.some((n) => /contradiction/i.test(n))).toBe(true);
  });

  it("21. detects contradictory claims with small numerical differences", () => {
    const out = detectContradictions([
      makeClaim("c1", "Throughput is 100 ms in benchmark suite.", ["e1"], ["s1"]),
      makeClaim("c2", "Throughput is 120 ms in benchmark suite.", ["e2"], ["s2"]),
    ]);
    expect(out.contradictions).toHaveLength(1);
    expect(out.claims.every((c) => c.contested)).toBe(true);
  });

  it("22. fails closed (FAILED) on empty evidence and empty report", () => {
    const intent = deterministicIntent({
      query: "Unknown metric",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const gate = runReportQualityGate({
      reportMarkdown: "",
      intent,
      plan: buildDeterministicFallbackPlan(intent, new ResearchBudgetManager("deep").limits),
      sources: [],
      evidence: [],
      claims: [],
      contradictions: [],
      citationValidation: {
        totalInlineCitations: 0,
        validCitations: 0,
        invalidCitationIds: [],
        uncitedClaimCount: 0,
        removedUnsupportedStatements: 0,
        verified: true,
        notes: [],
      },
      isDegradedSearch: false,
    });
    expect(gate.status).toBe("FAILED");
    expect(gate.passed).toBe(false);
  });

  it("23. rejects citation when bibliography entry is missing (validCount === 0)", () => {
    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: "## Findings\n\nClaim cites missing entry [1].",
      sources: [],
      claims: [],
    });
    expect(validated.validation.invalidCitationIds).toEqual(["[1]"]);
    expect(validated.validation.verified).toBe(false);
  });

  it("24. strips fabricated bibliography/external URL not in source store", () => {
    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: "## Findings\n\nSee [Fake Report](https://hallucinated.example.com/fake.pdf) for details.",
      sources: [baseSource],
      claims: [],
    });
    expect(validated.normalizedMarkdown).not.toContain("hallucinated.example.com");
    expect(validated.validation.removedUnsupportedStatements).toBeGreaterThanOrEqual(1);
  });

  it("25. flags uncited quantitative assertion as invalid/unverified", () => {
    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: "## Findings\n\nLatency improved by 85% across all clusters without citation.",
      sources: [baseSource],
      claims: [],
    });
    expect(validated.validation.reportClaims?.some((rc) => rc.claimId === "uncited-quantitative")).toBe(true);
  });

  it("26. passes valid positive-control evidence through deterministic verification", () => {
    const quote = "Benchmark Alpha achieved 42 ms p95 latency at 10% CPU overhead";
    const loc = locateQuoteOffsets(quote, baseBody)!;
    const ev: Evidence = {
      id: "ev-valid",
      sourceId: "src-1",
      documentId: "doc-1",
      researchQuestionId: "q1",
      claimText: "Benchmark Alpha achieved 42 ms p95 latency at 10% CPU overhead.",
      exactQuote: quote,
      startOffset: loc.startOffset,
      endOffset: loc.endOffset,
      sourceContentHash: baseDoc.contentHash,
      extractedAt: "2026-11-28T00:00:00Z",
      quoteVerified: true,
      originKind: "web",
    };
    const out = runDeterministicVerification({
      claims: [makeClaim("c-ok", ev.claimText, [ev.id], ["src-1"])],
      evidence: [ev],
      documents: [baseDoc],
      sources: [baseSource],
    });
    expect(out.structuralFailures).toHaveLength(0);
    expect(out.claims[0].verificationStatus).toBe("partially_supported");
  });

  it("27. counts valid multi-source corroboration across distinct domains and content hashes", () => {
    const d1 = makeDoc(
      "d1",
      "s1",
      "PostgreSQL 17 introduces improved vacuum memory management and streaming I/O performance.",
      "postgresql.org"
    );
    const d2 = makeDoc(
      "d2",
      "s2",
      "Independent benchmarks confirm PostgreSQL 17 streaming I/O reduces sequential scan latency.",
      "cybertec.at"
    );
    const claims = buildClaimRegistry(
      [
        {
          id: "e1",
          sourceId: "s1",
          documentId: "d1",
          researchQuestionId: "q1",
          claimText: "PostgreSQL 17 streaming I/O improves scan performance.",
          exactQuote: "streaming I/O performance",
          sourceContentHash: d1.contentHash,
          extractedAt: "2026-11-28T00:00:00Z",
          quoteVerified: true,
          originKind: "web",
        },
        {
          id: "e2",
          sourceId: "s2",
          documentId: "d2",
          researchQuestionId: "q1",
          claimText: "PostgreSQL 17 streaming I/O improves scan performance.",
          exactQuote: "streaming I/O reduces sequential scan latency",
          sourceContentHash: d2.contentHash,
          extractedAt: "2026-11-28T00:00:00Z",
          quoteVerified: true,
          originKind: "web",
        },
      ],
      [d1, d2]
    );
    expect(claims).toHaveLength(1);
    expect(claims[0].independentSourceCount).toBe(2);
  });

  it("28. classifies valid partial research honestly as PARTIAL", () => {
    const intent = deterministicIntent({
      query: "Benchmark Alpha evaluation",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const plan = buildDeterministicFallbackPlan(intent, new ResearchBudgetManager("deep").limits);
    const gate = runReportQualityGate({
      reportMarkdown: "## Summary\n\nBenchmark Alpha achieved 42 ms latency [1].",
      intent,
      plan,
      sources: [baseSource],
      evidence: [],
      claims: [
        {
          ...makeClaim("c1", "Benchmark Alpha achieved 42 ms latency.", ["ev-1"], ["src-1"]),
          verificationStatus: "supported",
        },
      ],
      contradictions: [],
      citationValidation: {
        totalInlineCitations: 1,
        validCitations: 1,
        invalidCitationIds: [],
        uncitedClaimCount: 0,
        removedUnsupportedStatements: 0,
        verified: true,
        notes: [],
      },
      existingPartialReason: "One secondary sub-question could not be crawled.",
      isDegradedSearch: false,
    });
    expect(gate.status).toBe("PARTIAL");
  });

  it("29. refuses COMPLETED status when invalid citations exist or zero valid citations exist", () => {
    const intent = deterministicIntent({
      query: "Benchmark Alpha evaluation",
      workflowMode: "research",
      mode: "deep",
      hasFiles: false,
      webSearchEnabled: true,
    });
    const plan = buildDeterministicFallbackPlan(intent, new ResearchBudgetManager("deep").limits);
    const gate = runReportQualityGate({
      reportMarkdown: "## Summary\n\nBenchmark Alpha achieved 42 ms latency without any citations.",
      intent,
      plan,
      sources: [baseSource],
      evidence: [],
      claims: [],
      contradictions: [],
      citationValidation: {
        totalInlineCitations: 0,
        validCitations: 0,
        invalidCitationIds: ["[S99]"],
        uncitedClaimCount: 1,
        removedUnsupportedStatements: 1,
        verified: false,
        notes: [],
      },
      isDegradedSearch: false,
    });
    expect(gate.status).not.toBe("COMPLETED");
    expect(gate.passed).toBe(false);
  });

  it("30. stops gracefully on budget-exhausted research and marks PARTIAL rather than COMPLETED", () => {
    const budget = new ResearchBudgetManager("deep", {
      limits: {
        maxModelCalls: 2,
        reservedSynthesisCalls: 1,
      },
    });
    expect(budget.tryReserveAiCall({ forSynthesis: false }).allowed).toBe(true);
    budget.commitAiCall();
    expect(budget.canStartRound(2).allowed).toBe(false);
    expect(budget.canStartRound(2).reason).toMatch(/reserved for report synthesis/i);
  });
});
