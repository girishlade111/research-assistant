import type { SearchResult, BuiltContext, FileContext } from "./types";
import { TOKEN_LIMITS } from "./config";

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

function estimateTokens(text: string): number {
  const words = text.split(/\s+/).length;
  return Math.ceil(words * TOKEN_LIMITS.wordsToTokenRatio);
}

interface Chunk {
  fileName: string;
  text: string;
  score: number;
}

function chunkText(text: string, maxWords: number = 500): string[] {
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
    if (matches) {
      score += matches.length;
    }
  }
  return score;
}

function formatAsContext(results: SearchResult[], chunks: Chunk[]): string {
  let context = "";

  if (chunks.length > 0) {
    context += "=== ATTACHED FILE CONTENT ===\n\n";
    context += chunks
      .map((c) => `[File: ${c.fileName}]\n${c.text}\n`)
      .join("\n---\n\n");
    context += "\n\n";
  }

  if (results.length > 0) {
    context += "=== WEB SEARCH RESULTS ===\n\n";
    context += results
      .map(
        (r, i) =>
          `[Source ${i + 1}] ${r.title}\nURL: ${r.url}\n${r.snippet}\n`
      )
      .join("\n---\n\n");
  }

  return context.trim();
}

export function buildContext(
  searchResults: SearchResult[],
  files: FileContext[],
  tokenLimit: number = TOKEN_LIMITS.contextWindow,
  query: string
): BuiltContext {
  const allChunks: Chunk[] = [];
  for (const file of files) {
    const textChunks = chunkText(file.content);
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
    const entryText = `[File: ${chunk.fileName}]\n${chunk.text}\n---\n`;
    const entryTokens = estimateTokens(entryText);
    if (totalTokens + entryTokens > tokenLimit * 0.7) continue;
    includedChunks.push(chunk);
    totalTokens += entryTokens;
  }

  for (const result of results) {
    const entryText = `[Source] ${result.title}\nURL: ${result.url}\n${result.snippet}\n---\n`;
    const entryTokens = estimateTokens(entryText);
    if (totalTokens + entryTokens > tokenLimit) break;
    includedResults.push(result);
    totalTokens += entryTokens;
  }

  const text = formatAsContext(includedResults, includedChunks);

  const uniqueFiles = new Set(includedChunks.map((c) => c.fileName));
  const fileSources: SearchResult[] = Array.from(uniqueFiles).map((fileName) => ({
    title: fileName,
    url: `file://${fileName}`,
    snippet: `Content extracted from attached file: ${fileName}`,
    domain: "Local File",
    relevanceScore: 1,
  }));

  const allSources = [...fileSources, ...includedResults];

  return {
    text,
    sourceCount: allSources.length,
    estimatedTokens: totalTokens,
    sources: allSources,
  };
}
