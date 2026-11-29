import { describe, it, expect } from "vitest";
import { jsPDF } from "jspdf";
import { parsePdfBufferSafely } from "@/lib/engine/fetch/pdf-extractor";
import { searchCrossrefWorks, searchOpenAlexWorks } from "@/lib/engine/search/academic";
import { runControlledBenchmarkSuite } from "@/lib/engine/benchmark/harness";

function buildMinimalValidPdf(text: string): Uint8Array {
  const doc = new jsPDF();
  doc.text(text, 10, 15, { maxWidth: 180 });
  return new Uint8Array(doc.output("arraybuffer"));
}

describe("Remote PDF Extraction, Academic APIs & Controlled Benchmark Harness", () => {
  it("parses valid remote PDF buffers with page provenance and rejects invalid signatures", async () => {
    const validBuf = buildMinimalValidPdf(
      "ResAgent remote PDF research extraction validates page provenance and deterministic SHA-256 hashing cleanly across documents."
    );
    const extracted = await parsePdfBufferSafely({
      buffer: validBuf,
      sourceId: "pdf-1",
      requestedUrl: "https://example.org/paper.pdf",
      finalUrl: "https://example.org/paper.pdf",
      title: "Sample Research Paper",
    });

    expect(extracted.document.status).toBe("success");
    expect(extracted.totalPages).toBe(1);
    expect(extracted.extractedPages).toBe(1);
    expect(extracted.pageTexts[0].page).toBe(1);
    expect(extracted.document.markdown).toContain("### Page 1");
    expect(extracted.document.text).toContain("ResAgent remote PDF research");

    const invalidBuf = new Uint8Array(Buffer.from("<html>not a pdf</html>", "utf8"));
    const rejected = await parsePdfBufferSafely({
      buffer: invalidBuf,
      sourceId: "pdf-2",
      requestedUrl: "https://example.org/fake.pdf",
      finalUrl: "https://example.org/fake.pdf",
      title: "Fake PDF",
    });
    expect(rejected.document.status).toBe("unsupported");
    expect(rejected.document.warnings[0]).toMatch(/%PDF-/);
  });

  it("queries Crossref and OpenAlex schemas, preserves DOIs, and excludes retracted papers", async () => {
    const mockCrossref: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          message: {
            items: [
              {
                DOI: "10.1000/valid-study",
                URL: "https://doi.org/10.1000/valid-study",
                title: ["Empirical Scaling Laws"],
                type: "journal-article",
                author: [{ given: "Ada", family: "Lovelace" }],
                published: { "date-parts": [[2026, 3, 15]] },
              },
              {
                DOI: "10.1000/retracted-study",
                URL: "https://doi.org/10.1000/retracted-study",
                title: ["Retracted Paper"],
                "update-to": [{ type: "retraction" }],
              },
            ],
          },
        }),
        { status: 200 }
      );

    const crResults = await searchCrossrefWorks("scaling laws", 5, undefined, mockCrossref);
    expect(crResults).toHaveLength(1);
    expect(crResults[0].doi).toBe("10.1000/valid-study");
    expect(crResults[0].publicationStatus).toBe("peer_reviewed");
    expect(crResults[0].publishedAt).toBe("2026-03-15");

    const mockOpenAlex: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              doi: "https://doi.org/10.1000/oa-preprint",
              title: "Open Preprint Study",
              publication_date: "2026-02-01",
              is_retracted: false,
              type: "preprint",
              open_access: { is_oa: true, oa_url: "https://arxiv.org/pdf/2602.00001.pdf" },
            },
            {
              doi: "https://doi.org/10.1000/retracted-oa",
              title: "Retracted OA",
              is_retracted: true,
            },
          ],
        }),
        { status: 200 }
      );

    const oaResults = await searchOpenAlexWorks("preprint study", 5, undefined, mockOpenAlex);
    expect(oaResults).toHaveLength(1);
    expect(oaResults[0].publicationStatus).toBe("preprint");
    expect(oaResults[0].url).toContain("arxiv.org");
  });

  it("executes the controlled 9-case research benchmark suite deterministically", async () => {
    const benchmark = await runControlledBenchmarkSuite();
    expect(benchmark.summary.totalCases).toBe(9);
    expect(benchmark.summary.positiveControlsTotal).toBe(2);
    expect(benchmark.summary.avgCitationResolutionRate).toBe(1);

    const confCase = benchmark.cases.find((c) => c.category === "conflicting");
    expect(confCase?.contradictionsDetected).toBeGreaterThanOrEqual(1);

    const insuffCase = benchmark.cases.find((c) => c.category === "insufficient");
    expect(insuffCase?.terminalState).toBe("PARTIAL");
    expect(insuffCase?.sourcesCount).toBe(0);
  });
});
