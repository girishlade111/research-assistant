import { describe, it, expect } from "vitest";
import { toExportMarkdown, toResponseSections } from "@/lib/engine/response-normalizer";
import { detectRequestedLanguage } from "@/lib/engine/research/intent";
import type { ResearchResult } from "@/lib/engine/types";

describe("Frontend Compatibility, Multilingual Detection & Export Formatting", () => {
  it("detects English, Marathi, and Hindi requests accurately", () => {
    expect(detectRequestedLanguage("Compare PostgreSQL and SQLite")).toBe("English");
    expect(detectRequestedLanguage("मराठी मध्ये माहिती द्या")).toBe("Marathi");
    expect(detectRequestedLanguage("Explain quantum computing in Marathi")).toBe("Marathi");
    expect(detectRequestedLanguage("हिंदी में जानकारी दें")).toBe("Hindi");
  });

  it("exports markdown with title, date, limitations, and matching source numbers", () => {
    const result: ResearchResult = {
      overview: "## Summary\n\nFinding supported by evidence [1].",
      keyInsights: [],
      details: "",
      comparison: "",
      expertInsights: [],
      conclusion: "",
      sources: [
        {
          id: "src-1",
          citationKey: "S1",
          title: "Primary Documentation",
          snippet: "Relevant quote",
          url: "https://docs.example.org/spec",
          domain: "docs.example.org",
          publishedAt: "2026-05-01",
          fetchedAt: "2026-11-28T10:00:00Z",
          credibilityLabel: "strong_supporting",
        },
      ],
      references: [
        {
          id: "src-1",
          citationKey: "S1",
          title: "Primary Documentation",
          snippet: "Relevant quote",
          url: "https://docs.example.org/spec",
          domain: "docs.example.org",
          publishedAt: "2026-05-01",
          fetchedAt: "2026-11-28T10:00:00Z",
          credibilityLabel: "strong_supporting",
        },
      ],
      metadata: {
        researchId: "res_123",
        status: "PARTIAL",
        partialReason: "One source blocked by robots.txt",
        model: "meta-llama/llama-3.3-70b-instruct:free",
        provider: "openrouter",
        searchProvider: "searxng",
        intent: "research",
        workflowMode: "research",
        tokensUsed: 1200,
        durationMs: 3200,
        limitations: ["One source blocked by robots.txt"],
        generatedAt: "2026-11-28T10:00:00Z",
        query: "Test Export Report",
      },
    };

    const sections = toResponseSections(result);
    expect(sections).toHaveLength(1);
    expect(sections[0].type).toBe("paragraph");

    const md = toExportMarkdown(result);
    expect(md).toContain("# Research Report: Test Export Report");
    expect(md).toContain("Partial Research Notice");
    expect(md).toContain("## Research Limitations");
    expect(md).toContain("1. [Primary Documentation](https://docs.example.org/spec)");
    expect(md).toContain("published: 2026-05-01");
    expect(md).toContain("retrieved: 2026-11-28");
  });
});
