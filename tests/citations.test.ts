import { describe, it, expect } from "vitest";
import {
  runDeterministicVerification,
  validateAndNormalizeReportCitations,
} from "@/lib/engine/verify/citations";
import { computeContentHash } from "@/lib/engine/fetch/document-normalizer";
import type {
  CrawledDocument,
  Evidence,
  ResearchClaim,
  ResearchSource,
} from "@/lib/engine/types";

describe("Citation & Verification Integrity", () => {
  it("resolves valid citations, normalizes [S1] to [1], and strips unknown citations or unverified external links", () => {
    const sources: ResearchSource[] = [
      {
        id: "src-1",
        citationKey: "S1",
        title: "Official Docs",
        snippet: "Docs excerpt",
        url: "https://docs.example.com/v1",
        canonicalUrl: "https://docs.example.com/v1",
        domain: "docs.example.com",
      },
    ];

    const claims: ResearchClaim[] = [
      {
        id: "c1",
        text: "Feature A is supported.",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["ev-1"],
        contradictingEvidenceIds: [],
        sourceIds: ["src-1"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
      },
    ];

    const rawReport =
      "Feature A is supported [S1]. Unverified claim [S99]. See [Fake Paper](https://evil-hallucinated.example/paper.pdf). Reference [Official Docs](https://docs.example.com/v1) [S1].";

    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: rawReport,
      sources,
      claims,
    });

    expect(validated.normalizedMarkdown).toContain("[1]");
    expect(validated.normalizedMarkdown).not.toContain("[S99]");
    expect(validated.normalizedMarkdown).not.toContain("evil-hallucinated.example");
    expect(validated.normalizedMarkdown).toContain("[Official Docs](https://docs.example.com/v1)");
    expect(validated.validation.invalidCitationIds).toEqual(["[S99]"]);
    expect(validated.validation.verified).toBe(false);
  });

  it("rejects claims whose quote or hash fails Layer 1/2 containment", () => {
    const body = "The system throughput reached 400 req/s on Linux.";
    const hash = computeContentHash(body);

    const doc: CrawledDocument = {
      id: "doc-1",
      sourceId: "src-1",
      requestedUrl: "https://docs.example.com/perf",
      finalUrl: "https://docs.example.com/perf",
      canonicalUrl: "https://docs.example.com/perf",
      title: "Perf",
      domain: "docs.example.com",
      fetchedAt: new Date().toISOString(),
      markdown: body,
      text: body,
      headings: [],
      discoveredLinks: [],
      contentHash: hash,
      status: "success",
      warnings: [],
    };

    const sources: ResearchSource[] = [
      {
        id: "src-1",
        title: "Perf",
        snippet: body,
        url: doc.finalUrl,
        domain: doc.domain,
      },
    ];

    const evidence: Evidence[] = [
      {
        id: "ev-valid",
        sourceId: "src-1",
        documentId: "doc-1",
        researchQuestionId: "q1",
        claimText: "Throughput reached 400 req/s.",
        exactQuote: "throughput reached 400 req/s",
        sourceContentHash: hash,
        extractedAt: new Date().toISOString(),
        quoteVerified: true,
        originKind: "web",
      },
      {
        id: "ev-fake-quote",
        sourceId: "src-1",
        documentId: "doc-1",
        researchQuestionId: "q1",
        claimText: "Throughput reached 9999 req/s.",
        exactQuote: "throughput reached 9999 req/s",
        sourceContentHash: hash,
        extractedAt: new Date().toISOString(),
        quoteVerified: true,
        originKind: "web",
      },
    ];

    const claims: ResearchClaim[] = [
      {
        id: "c-ok",
        text: "Throughput reached 400 req/s.",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["ev-valid"],
        contradictingEvidenceIds: [],
        sourceIds: ["src-1"],
        independentSourceCount: 1,
        verificationStatus: "unverified",
        contested: false,
      },
      {
        id: "c-bad",
        text: "Throughput reached 9999 req/s.",
        researchQuestionId: "q1",
        supportingEvidenceIds: ["ev-fake-quote"],
        contradictingEvidenceIds: [],
        sourceIds: ["src-1"],
        independentSourceCount: 1,
        verificationStatus: "unverified",
        contested: false,
      },
    ];

    const out = runDeterministicVerification({
      claims,
      evidence,
      documents: [doc],
      sources,
    });

    expect(out.claims.find((c) => c.id === "c-ok")?.verificationStatus).toBe("partially_supported");
    expect(out.claims.find((c) => c.id === "c-bad")?.verificationStatus).toBe("insufficient_evidence");
  });
});
