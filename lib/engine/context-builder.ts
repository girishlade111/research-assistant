import type {
  BuiltContext,
  ContextBudgetAttachmentInfo,
  ContextBudgetReport,
  ContradictionRecord,
  Evidence,
  FileContext,
  LLMContentPart,
  LLMMessage,
  NormalizedToolDeclaration,
  ResearchClaim,
  ResearchPlan,
  ResearchSource,
  SearchResult,
} from "./types";
import { TOKEN_LIMITS, findModel } from "./config";
import { ResearchError } from "./errors";
import { wrapUntrustedSource } from "./security/prompt-defense";

export function estimateTokensConservative(text: string): number {
  if (!text) return 0;
  let nonAsciiCount = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) nonAsciiCount += 1;
  }
  const asciiCount = text.length - nonAsciiCount;
  const wordEst = Math.ceil(
    text.split(/\s+/).filter(Boolean).length * TOKEN_LIMITS.wordsToTokenRatio
  );
  const charEst = Math.ceil(
    asciiCount / TOKEN_LIMITS.charsPerTokenConservative + nonAsciiCount / 1.5
  );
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
  fileIndex: number;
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

export interface UnifiedContextResult extends BuiltContext {
  selectedConversationHistory: LLMMessage[];
  multimodalParts: LLMContentPart[];
  budgetReport: ContextBudgetReport;
}

export function estimateImageMultimodalTokens(file: FileContext): number {
  if (!file.inlineDataUrl) return 0;
  if (file.width && file.height) {
    // Conservative tile-based token estimate (~85 base + ~170 per 512x512 tile)
    const tilesX = Math.max(1, Math.ceil(Math.min(file.width, 2048) / 512));
    const tilesY = Math.max(1, Math.ceil(Math.min(file.height, 2048) / 512));
    return 85 + tilesX * tilesY * 170;
  }
  return 765;
}

export function buildUnifiedChatContext(params: {
  searchResults: SearchResult[];
  files: FileContext[];
  query: string;
  systemPrompt?: string;
  conversationHistory?: LLMMessage[];
  modelId?: string;
  tokenLimitOverride?: number;
  reservedOutputTokens?: number;
  reasoningBudgetTokens?: number;
  tools?: NormalizedToolDeclaration[];
}): UnifiedContextResult {
  const modelInfo = params.modelId && params.modelId !== "auto" ? findModel(params.modelId) : undefined;
  const modelContextWindow =
    params.tokenLimitOverride ?? modelInfo?.context_length ?? TOKEN_LIMITS.contextWindow;

  if (!Number.isFinite(modelContextWindow) || modelContextWindow < 1024) {
    throw new ResearchError(
      `Invalid model context window (${modelContextWindow})`,
      "invalid_request",
      { retryable: false }
    );
  }

  const maxOutCap = modelInfo?.max_output_tokens ?? TOKEN_LIMITS.agentMaxTokens;
  const reservedOutputTokens = Math.min(
    params.reservedOutputTokens ?? TOKEN_LIMITS.agentMaxTokens,
    maxOutCap,
    Math.floor(modelContextWindow * 0.45)
  );
  const reasoningBudgetTokens = Math.max(
    0,
    Math.min(params.reasoningBudgetTokens ?? 0, Math.floor(modelContextWindow * 0.2))
  );
  const toolSchemaTokens = params.tools?.length
    ? estimateTokensConservative(JSON.stringify(params.tools))
    : 0;
  const multimodalTokens = params.files.reduce(
    (sum, f) => sum + estimateImageMultimodalTokens(f),
    0
  );
  const safetyMarginTokens = Math.max(256, Math.floor(modelContextWindow * 0.08));
  const systemTokens = estimateTokensConservative(params.systemPrompt ?? "");
  const queryTokens = estimateTokensConservative(params.query);

  const availableBudgetTokens = Math.max(
    512,
    modelContextWindow -
      reservedOutputTokens -
      reasoningBudgetTokens -
      toolSchemaTokens -
      multimodalTokens -
      systemTokens -
      queryTokens -
      safetyMarginTokens
  );

  // 1. Fit recent conversation history within budget (up to 35% if files/search exist, else 85%)
  const history = params.conversationHistory ?? [];
  const hasAttachmentsOrSearch = params.files.length > 0 || params.searchResults.length > 0;
  const historyBudgetTokens = Math.floor(
    availableBudgetTokens * (hasAttachmentsOrSearch ? 0.35 : 0.85)
  );
  const selectedHistoryReversed: LLMMessage[] = [];
  let historyTokensUsed = 0;

  for (let i = history.length - 1; i >= 0; i--) {
    const turn = history[i];
    const turnTokens = estimateTokensConservative(turn.content) + 8;
    if (historyTokensUsed + turnTokens > historyBudgetTokens) break;
    selectedHistoryReversed.push(turn);
    historyTokensUsed += turnTokens;
  }
  const selectedConversationHistory = selectedHistoryReversed.reverse();
  const conversationTurnsOmitted = history.length - selectedConversationHistory.length;

  // 2. Fit attachment chunks into remaining budget
  const remainingForContext = Math.max(256, availableBudgetTokens - historyTokensUsed);
  const attachmentBudgetTokens =
    params.searchResults.length > 0
      ? Math.floor(remainingForContext * 0.75)
      : remainingForContext;

  const allChunks: Chunk[] = [];
  params.files.forEach((file, fileIndex) => {
    const textChunks = chunkText(file.content);
    for (const text of textChunks) {
      allChunks.push({
        fileIndex,
        fileName: file.fileName,
        text,
        score: scoreChunk(text, params.query),
      });
    }
  });
  allChunks.sort((a, b) => b.score - a.score);

  const includedChunks: Chunk[] = [];
  const includedCharsByFile = new Map<number, number>();
  let contextTokensUsed = 0;

  for (const chunk of allChunks) {
    const wrapped = wrapUntrustedSource({
      sourceId: `file-${chunk.fileName}`,
      title: chunk.fileName,
      domain: "Uploaded Document",
      originKind: "uploaded_document",
      content: chunk.text,
    });
    const entryTokens = estimateTokensConservative(wrapped);
    if (contextTokensUsed + entryTokens > attachmentBudgetTokens) continue;
    includedChunks.push(chunk);
    contextTokensUsed += entryTokens;
    includedCharsByFile.set(
      chunk.fileIndex,
      (includedCharsByFile.get(chunk.fileIndex) ?? 0) + chunk.text.length
    );
  }

  // 3. Fit web search snippets into remaining budget
  const results = rankByRelevance(deduplicateByUrl(params.searchResults));
  const includedResults: SearchResult[] = [];
  for (const result of results) {
    const entryText = `[Source] ${result.title}\nURL: ${result.url}\n${result.snippet}\n---\n`;
    const entryTokens = estimateTokensConservative(entryText);
    if (contextTokensUsed + entryTokens > remainingForContext) break;
    includedResults.push(result);
    contextTokensUsed += entryTokens;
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

  // Build transparent truncation & budget accounting
  const attachmentsInfo: ContextBudgetAttachmentInfo[] = params.files.map((file, idx) => {
    const includedChars = Math.min(file.content.length, includedCharsByFile.get(idx) ?? 0);
    const contextTruncated = includedChars < file.content.length;
    const pdfTruncated = Boolean(file.truncated);
    const truncated = contextTruncated || pdfTruncated;
    const reason = pdfTruncated && contextTruncated
      ? `${file.truncationReason ?? "PDF page limit"}; further trimmed to fit model context budget`
      : pdfTruncated
        ? file.truncationReason ?? "PDF exceeded page limit"
        : contextTruncated
          ? `Included ${includedChars.toLocaleString()} of ${file.content.length.toLocaleString()} extracted chars within context budget`
          : undefined;
    return {
      fileName: file.fileName,
      receivedChars: file.content.length,
      includedChars,
      truncated,
      pageCount: file.pageCount,
      processedPages: file.processedPages,
      reason,
    };
  });

  const historyCharsReceived = history.reduce((sum, m) => sum + m.content.length, 0);
  const historyCharsSelected = selectedConversationHistory.reduce(
    (sum, m) => sum + m.content.length,
    0
  );
  const fileCharsReceived = params.files.reduce((sum, f) => sum + f.content.length, 0);
  const fileCharsSelected = attachmentsInfo.reduce((sum, a) => sum + a.includedChars, 0);
  const searchCharsReceived = results.reduce((sum, r) => sum + r.snippet.length, 0);
  const searchCharsSelected = includedResults.reduce((sum, r) => sum + r.snippet.length, 0);

  const totalContentCharsReceived =
    historyCharsReceived + fileCharsReceived + searchCharsReceived;
  const selectedChars =
    historyCharsSelected + fileCharsSelected + searchCharsSelected;
  const omittedChars = Math.max(0, totalContentCharsReceived - selectedChars);

  const truncationReasons: string[] = [];
  if (conversationTurnsOmitted > 0) {
    truncationReasons.push(
      `Omitted ${conversationTurnsOmitted} earlier conversation turn(s) to fit the ${modelContextWindow.toLocaleString()}-token context budget.`
    );
  }
  for (const att of attachmentsInfo) {
    if (att.truncated && att.reason) {
      truncationReasons.push(`${att.fileName}: ${att.reason}`);
    }
  }
  if (includedResults.length < results.length) {
    truncationReasons.push(
      `Included ${includedResults.length} of ${results.length} web search snippet(s) within context budget.`
    );
  }

  const multimodalParts: LLMContentPart[] = [];
  for (const file of params.files) {
    if (file.inlineDataUrl && file.modality === "image") {
      multimodalParts.push({
        type: "image_url",
        image_url: { url: file.inlineDataUrl, detail: "auto" },
        mimeType: file.mimeType || file.fileType,
      });
    }
  }

  const budgetReport: ContextBudgetReport = {
    modelId: params.modelId || "auto",
    modelContextWindow,
    reservedOutputTokens,
    reasoningBudgetTokens,
    multimodalTokens,
    toolSchemaTokens,
    safetyMarginTokens,
    availableBudgetTokens,
    estimatedTokensUsed:
      historyTokensUsed +
      contextTokensUsed +
      systemTokens +
      queryTokens +
      multimodalTokens +
      toolSchemaTokens,
    totalContentCharsReceived,
    selectedChars,
    omittedChars,
    truncated: truncationReasons.length > 0,
    truncationReasons,
    attachments: attachmentsInfo,
    conversationTurnsReceived: history.length,
    conversationTurnsSelected: selectedConversationHistory.length,
    conversationTurnsOmitted,
  };

  return {
    text: sections.join("\n\n").trim(),
    sourceCount: allSources.length,
    estimatedTokens: contextTokensUsed + multimodalTokens,
    sources: allSources,
    selectedConversationHistory,
    multimodalParts,
    budgetReport,
  };
}

/**
 * Legacy-compatible context builder for direct Chat / Corpus queries.
 */
export function buildContext(
  searchResults: SearchResult[],
  files: FileContext[],
  tokenLimit: number = TOKEN_LIMITS.contextWindow,
  query: string = ""
): BuiltContext {
  const unified = buildUnifiedChatContext({
    searchResults,
    files,
    query,
    tokenLimitOverride: tokenLimit,
  });
  return {
    text: unified.text,
    sourceCount: unified.sourceCount,
    estimatedTokens: unified.estimatedTokens,
    sources: unified.sources,
    budgetReport: unified.budgetReport,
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
  omittedClaimCount: number;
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
        (c) => `- (${c.kind}, resolved=${c.resolved}): ${c.subject} - ${c.reason}`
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
  let eligibleClaimCount = 0;

  for (const claim of rankedClaims) {
    const citationKeys = claim.sourceIds
      .map((sid) => sourceIndexById.get(sid))
      .filter((n): n is number => n !== undefined)
      .map((n) => `[S${n}]`);

    if (citationKeys.length === 0) continue;
    eligibleClaimCount += 1;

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
    omittedClaimCount: Math.max(0, eligibleClaimCount - includedClaimCount),
  };
}
