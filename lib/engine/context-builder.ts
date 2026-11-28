import type {
  BuiltContext,
  ContradictionRecord,
  Evidence,
  FileContext,
  ResearchClaim,
  ResearchPlan,
  ResearchSource,
  SearchResult,
} from "./types";
import { TOKEN_LIMITS } from "./config";
import { wrapUntrustedSource } from "./security/prompt-defense";

export function estimateTokensConservative(text: string): number {
  if (!text) return 0;
  const wordEst = Math.ceil(text.split(/\s+/).filter(Boolean).length * TOKEN_LIMITS.wordsToTokenRatio);
  const charEst = Math.ceil(text.length / TOKEN_LIMITS.charsPerTokenConservative);
  return Math.max(wordEst, charEst);
}

function deduplicateByUrl(results: SearchResult[]): SearchResult[] {
  const seen = new Set<string>();
  return results.filter((r) => {
    const normalized = r.url.toLowerCase().replace(/\/+$/, "");
    if (!normalized || seen.has(normalized)) return false;
    seen.add(normalized);
    return true;
  });
}

function rankByRelevance(results: SearchResult[]): SearchResult[] {
  return [...results].sort((a, b) => {
    if (b.relevanceScore !== a.relevanceScore) {
      return b.relevanceScore - a.relevanceScore;
    }
    return b.snippet.length - a.snippet.length;
  });
}

interface Chunk {
  fileName: string;
  text: string;
  score: number;
}

function chunkText(text: string, maxWords: number = 450): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(" "));
  }
  return chunks;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function scoreChunk(chunk: string, query: string): number {
  const queryTerms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 2);
  const chunkLower = chunk.toLowerCase();
  let score = 0;
  for (const term of queryTerms) {
    const regex = new RegExp(escapeRegExp(term), "gi");
    const matches = chunkLower.match(regex);
    if (matches) score += matches.length;
  }
  return score;
}

/**
 * Legacy-compatible context builder for direct Chat / Corpus queries.
 */
export function buildContext(
  searchResults: SearchResult[],
  files: FileContext[],
  tokenLimit: number = TOKEN_LIMITS.contextWindow,
  query: string
): BuiltContext {
  const effectiveInputLimit = Math.max(1024, tokenLimit - TOKEN_LIMITS.agentMaxTokens);
  const allChunks: Chunk[] = [];

  for (const file of files) {
    const textChunks = chunkText(file.content.slice(0, 80_000));
    for (const text of textChunks) {
      allChunks.push({
        fileName: file.fileName,
        text,
        score: scoreChunk(text, query),
      });
    }
  }
  allChunks.sort((a, b) => b.score - a.score);

  const results = rankByRelevance(deduplicateByUrl(searchResults));
  const includedResults: SearchResult[] = [];
  const includedChunks: Chunk[] = [];
  let totalTokens = 0;

  for (const chunk of allChunks) {
    const wrapped = wrapUntrustedSource({
      sourceId: `file-${chunk.fileName}`,
      title: chunk.fileName,
      domain: "Uploaded Document",
      originKind: "uploaded_document",
      content: chunk.text,
    });
    const entryTokens = estimateTokensConservative(wrapped);
    if (totalTokens + entryTokens > effectiveInputLimit * 0.7) continue;
    includedChunks.push(chunk);
    totalTokens += entryTokens;
  }

  for (const result of results) {
    const entryText = `[Source] ${result.title}\nURL: ${result.url}\n${result.snippet}\n---\n`;
    const entryTokens = estimateTokensConservative(entryText);
    if (totalTokens + entryTokens > effectiveInputLimit) break;
    includedResults.push(result);
    totalTokens += entryTokens;
  }

  const sections: string[] = [];
  if (includedChunks.length > 0) {
    sections.push(
      "=== ATTACHED FILE CONTENT ===\n\n" +
        includedChunks
          .map((c, idx) =>
            wrapUntrustedSource({
              sourceId: `F${idx + 1}`,
              title: c.fileName,
              domain: "Uploaded Document",
              originKind: "uploaded_document",
              content: c.text,
            })
          )
          .join("\n\n")
    );
  }
  if (includedResults.length > 0) {
    sections.push(
      "=== WEB SEARCH RESULTS ===\n\n" +
        includedResults
          .map((r, i) => `[${i + 1}] ${r.title}\nURL: ${r.url}\n${r.snippet}`)
          .join("\n---\n\n")
    );
  }

  const uniqueFiles = new Set(includedChunks.map((c) => c.fileName));
  const fileSources: SearchResult[] = Array.from(uniqueFiles).map((fileName) => ({
    title: fileName,
    url: `file://${fileName}`,
    snippet: `Content extracted from attached file: ${fileName}`,
    domain: "Uploaded Document",
    relevanceScore: 1,
  }));

  const allSources = [...fileSources, ...includedResults];

  return {
    text: sections.join("\n\n").trim(),
    sourceCount: allSources.length,
    estimatedTokens: totalTokens,
    sources: allSources,
  };
}

/**
 * Evidence-grounded context assembler for Deep Research report synthesis.
 * Never dumps raw full webpages; sends verified claims, exact quotes,
 * contradictions, source metadata, and outline within model context limits.
 */
export function buildEvidenceSynthesisContext(params: {
  plan: ResearchPlan;
  sources: ResearchSource[];
  claims: ResearchClaim[];
  evidence: Evidence[];
  contradictions: ContradictionRecord[];
  limitations: string[];
  modelContextLength: number;
  reservedOutputTokens: number;
}): {
  promptText: string;
  estimatedTokens: number;
  includedClaimCount: number;
} {
  const inputBudgetTokens = Math.max(
    2048,
    Math.floor((params.modelContextLength - params.reservedOutputTokens) * 0.8)
  );
  const sourceIndexById = new Map(params.sources.map((s, idx) => [s.id, idx + 1]));
  const evById = new Map(params.evidence.map((e) => [e.id, e]));

  const headerLines = [
    `RESEARCH OBJECTIVE: ${params.plan.objective}`,
    `SCOPE: ${params.plan.scope}`,
    `REPORT LANGUAGE: ${params.plan.language}`,
    `SUGGESTED SECTIONS: ${params.plan.reportSections.join(", ")}`,
    "",
    "PERMITTED SOURCES (cite ONLY using [S#]):",
    ...params.sources.map((s, idx) => {
      const meta = [
        s.domain,
        s.publishedAt ? `published: ${s.publishedAt}` : "date: unknown",
        s.credibilityLabel ? `credibility: ${s.credibilityLabel}` : "",
      ]
        .filter(Boolean)
        .join(" | ");
      return `[S${idx + 1}] ${s.title} (${meta})`;
    }),
  ];

  if (params.contradictions.length > 0) {
    headerLines.push(
      "",
      "DETECTED CONTRADICTIONS (must disclose transparently):",
      ...params.contradictions.map(
        (c) => `- (${c.kind}, resolved=${c.resolved}): ${c.subject} — ${c.reason}`
      )
    );
  }

  if (params.limitations.length > 0) {
    headerLines.push(
      "",
      "RESEARCH LIMITATIONS:",
      ...params.limitations.map((l) => `- ${l}`)
    );
  }

  let runningText = headerLines.join("\n") + "\n\nVERIFIED CLAIMS & QUOTED EVIDENCE:\n";
  let runningTokens = estimateTokensConservative(runningText);
  let includedClaimCount = 0;

  // Prioritize supported/partially_supported/contradicted claims over insufficient ones
  const rankedClaims = [...params.claims].sort((a, b) => {
    const rank = (s: ResearchClaim["verificationStatus"]) =>
      s === "supported" ? 4 : s === "partially_supported" ? 3 : s === "contradicted" ? 2 : 1;
    return rank(b.verificationStatus) - rank(a.verificationStatus);
  });

  const seenQuotes = new Set<string>();

  for (const claim of rankedClaims) {
    const citationKeys = claim.sourceIds
      .map((sid) => sourceIndexById.get(sid))
      .filter((n): n is number => n !== undefined)
      .map((n) => `[S${n}]`);

    if (citationKeys.length === 0) continue;

    const quoteSnippets = claim.supportingEvidenceIds
      .map((eid) => evById.get(eid))
      .filter((e): e is Evidence => Boolean(e))
      .filter((e) => {
        const key = e.exactQuote.slice(0, 80).toLowerCase();
        if (seenQuotes.has(key)) return false;
        seenQuotes.add(key);
        return true;
      })
      .slice(0, 2)
      .map((e) => {
        const sNum = sourceIndexById.get(e.sourceId);
        return wrapUntrustedSource({
          sourceId: sNum ? `S${sNum}` : e.sourceId,
          title: e.sourceLocation || "Excerpt",
          domain: e.originKind,
          originKind: e.originKind,
          content: e.exactQuote.slice(0, 420),
        });
      });

    const block = [
      `- Claim (${claim.verificationStatus}, ${claim.researchQuestionId}) ${citationKeys.join(" ")}: ${claim.text}`,
      ...quoteSnippets,
    ].join("\n");

    const blockTokens = estimateTokensConservative(block);
    if (runningTokens + blockTokens > inputBudgetTokens) break;

    runningText += block + "\n\n";
    runningTokens += blockTokens;
    includedClaimCount += 1;
  }

  return {
    promptText: runningText.trim(),
    estimatedTokens: runningTokens,
    includedClaimCount,
  };
}
