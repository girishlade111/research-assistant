import crypto from "node:crypto";
import type { KnowledgeIngestionConfig } from "../../core/knowledge";
import { estimateTokensConservative } from "../context-builder";

export const KNOWLEDGE_LIMITS = {
  maxDocumentChars: 120_000,
  maxChunksPerDocument: 400,
  defaultTargetTokens: 350,
  defaultMaxTokens: 600,
  defaultOverlapTokens: 50,
  defaultMinTokens: 40,
} as const;

export interface ChunkSliceDraft {
  chunkIndex: number;
  originalText: string;
  normalizedText: string;
  contentHash: string;
  offsetStart: number;
  offsetEnd: number;
  pageNumber?: number;
  sectionPath?: string;
  estimatedTokens: number;
}

export interface ChunkedDocumentOutput {
  canonicalText: string;
  truncated: boolean;
  detectedPageCount?: number;
  chunks: ChunkSliceDraft[];
}

export function normalizeCanonicalText(raw: string): {
  canonicalText: string;
  truncated: boolean;
} {
  const cleaned = (raw ?? "")
    .replace(/\u0000/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .trim();
  const truncated = cleaned.length > KNOWLEDGE_LIMITS.maxDocumentChars;
  return {
    canonicalText: truncated ? cleaned.slice(0, KNOWLEDGE_LIMITS.maxDocumentChars) : cleaned,
    truncated,
  };
}

export function normalizeSearchableText(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function splitParagraphSpan(
  canonicalText: string,
  start: number,
  end: number,
  maxChars: number,
  overlapChars: number
): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  let cursor = start;

  while (cursor < end) {
    let sliceEnd = Math.min(end, cursor + maxChars);
    if (sliceEnd < end) {
      // Try sentence or whitespace boundary near sliceEnd to avoid breaking sentences unnecessarily
      const window = canonicalText.slice(cursor, sliceEnd);
      const minCut = Math.floor(window.length * 0.55);
      const sentenceCut = Math.max(
        window.lastIndexOf(". "),
        window.lastIndexOf("! "),
        window.lastIndexOf("? "),
        window.lastIndexOf("\n")
      );
      if (sentenceCut >= minCut) {
        sliceEnd = cursor + sentenceCut + 1;
      } else {
        const spaceCut = window.lastIndexOf(" ");
        if (spaceCut >= minCut) {
          sliceEnd = cursor + spaceCut;
        }
      }
    }

    if (sliceEnd <= cursor) {
      sliceEnd = Math.min(end, cursor + maxChars);
    }

    spans.push({ start: cursor, end: sliceEnd });
    if (sliceEnd >= end) break;
    const nextCursor = Math.max(cursor + 1, sliceEnd - overlapChars);
    cursor = nextCursor;
  }

  return spans;
}

interface AnnotatedBlock {
  start: number;
  end: number;
  pageNumber?: number;
  sectionPath?: string;
  tableHeader?: string;
}

function detectDocumentBlocks(canonicalText: string, mimeType: string): {
  blocks: AnnotatedBlock[];
  detectedPageCount?: number;
} {
  const blocks: AnnotatedBlock[] = [];
  const headingStack: string[] = [];
  let currentPage: number | undefined;
  let maxPageSeen = 0;

  const isCsv =
    mimeType.includes("csv") ||
    mimeType.includes("tab-separated");
  let csvHeaderLine: string | undefined;

  // Walk lines preserving exact character offsets inside canonicalText
  const lines = canonicalText.split("\n");
  let pos = 0;
  let blockStart = 0;
  let hasContentInBlock = false;
  let blockPage = currentPage;
  let blockSection: string | undefined;
  let inCodeFence = false;

  const flushBlock = (endPos: number) => {
    if (!hasContentInBlock || endPos <= blockStart) {
      blockStart = endPos;
      hasContentInBlock = false;
      return;
    }
    const rawSlice = canonicalText.slice(blockStart, endPos);
    if (rawSlice.trim().length > 0) {
      blocks.push({
        start: blockStart,
        end: endPos,
        pageNumber: blockPage,
        sectionPath: blockSection,
        tableHeader: isCsv ? csvHeaderLine : undefined,
      });
    }
    blockStart = endPos;
    hasContentInBlock = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineLenWithNl = line.length + (i < lines.length - 1 ? 1 : 0);
    const trimmed = line.trim();

    if (i === 0 && isCsv && trimmed.length > 0) {
      csvHeaderLine = trimmed;
    }

    // Track code fences so `# comment` inside code is NOT treated as Markdown section heading
    if (/^```/.test(trimmed)) {
      inCodeFence = !inCodeFence;
    }

    // Explicit PDF / page break markers produced by file-parser (`[Page N]` or `\f`)
    const pageMatch = !inCodeFence
      ? trimmed.match(/^\[Page\s+(\d+)\]$|^---\s*Page\s+(\d+)\s*---$/i)
      : null;
    if (pageMatch || line.includes("\f")) {
      flushBlock(pos);
      const parsedPage = Number.parseInt(pageMatch?.[1] || pageMatch?.[2] || "0", 10);
      if (Number.isFinite(parsedPage) && parsedPage > 0) {
        currentPage = parsedPage;
        maxPageSeen = Math.max(maxPageSeen, parsedPage);
      } else if (line.includes("\f")) {
        currentPage = (currentPage ?? 1) + 1;
        maxPageSeen = Math.max(maxPageSeen, currentPage);
      }
      blockPage = currentPage;
      blockSection = headingStack.length > 0 ? headingStack.join(" > ") : undefined;
      pos += lineLenWithNl;
      blockStart = pos;
      continue;
    }

    // Markdown headings create new sections cleanly
    const headingMatch = !inCodeFence ? line.match(/^(#{1,4})\s+(.+)$/) : null;
    if (headingMatch) {
      flushBlock(pos);
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim().slice(0, 100);
      headingStack.splice(level - 1);
      headingStack[level - 1] = headingText;
      blockPage = currentPage;
      blockSection = headingStack.filter(Boolean).join(" > ");
      blockStart = pos;
      hasContentInBlock = true;
      pos += lineLenWithNl;
      continue;
    }

    if (trimmed === "" && !inCodeFence) {
      flushBlock(pos);
      pos += lineLenWithNl;
      blockStart = pos;
      blockPage = currentPage;
      blockSection = headingStack.filter(Boolean).join(" > ") || undefined;
      continue;
    }

    if (!hasContentInBlock) {
      blockPage = currentPage;
      blockSection = headingStack.filter(Boolean).join(" > ") || undefined;
      hasContentInBlock = true;
    }
    pos += lineLenWithNl;
  }

  flushBlock(canonicalText.length);

  return {
    blocks,
    detectedPageCount: maxPageSeen > 0 ? maxPageSeen : undefined,
  };
}

/**
 * Deterministic structural + token-bounded document chunker.
 * Guarantees character offsets point strictly to `canonicalText`.
 */
export function chunkDocumentText(params: {
  rawText: string;
  mimeType?: string;
  config?: Partial<KnowledgeIngestionConfig>;
}): ChunkedDocumentOutput {
  const { canonicalText, truncated } = normalizeCanonicalText(params.rawText);
  if (!canonicalText) {
    return { canonicalText: "", truncated, chunks: [] };
  }

  const targetTokens = Math.max(
    80,
    params.config?.targetChunkTokens ?? KNOWLEDGE_LIMITS.defaultTargetTokens
  );
  const maxTokens = Math.max(
    targetTokens + 40,
    params.config?.maxChunkTokens ?? KNOWLEDGE_LIMITS.defaultMaxTokens
  );
  const overlapTokens = Math.max(
    0,
    Math.min(Math.floor(targetTokens * 0.5), params.config?.overlapTokens ?? KNOWLEDGE_LIMITS.defaultOverlapTokens)
  );
  const minTokens = Math.max(
    10,
    params.config?.minChunkTokens ?? KNOWLEDGE_LIMITS.defaultMinTokens
  );

  // Approx 3.6 chars per token conservative ratio matching context-builder
  const maxChars = Math.max(400, Math.floor(maxTokens * 3.6));
  const targetChars = Math.max(250, Math.floor(targetTokens * 3.6));
  const overlapChars = Math.floor(overlapTokens * 3.6);

  const { blocks, detectedPageCount } = detectDocumentBlocks(
    canonicalText,
    params.mimeType ?? "text/plain"
  );

  const rawChunks: Array<{
    start: number;
    end: number;
    pageNumber?: number;
    sectionPath?: string;
    tableHeader?: string;
  }> = [];

  let accStart: number | null = null;
  let accEnd = 0;
  let accPage: number | undefined;
  let accSection: string | undefined;
  let accTableHeader: string | undefined;

  const commitAccumulator = () => {
    if (accStart !== null && accEnd > accStart) {
      rawChunks.push({
        start: accStart,
        end: accEnd,
        pageNumber: accPage,
        sectionPath: accSection,
        tableHeader: accTableHeader,
      });
    }
    accStart = null;
    accEnd = 0;
  };

  for (const blk of blocks) {
    const blkLen = blk.end - blk.start;
    if (blkLen > maxChars) {
      commitAccumulator();
      const subSpans = splitParagraphSpan(canonicalText, blk.start, blk.end, maxChars, overlapChars);
      for (const sp of subSpans) {
        rawChunks.push({
          start: sp.start,
          end: sp.end,
          pageNumber: blk.pageNumber,
          sectionPath: blk.sectionPath,
          tableHeader: blk.tableHeader,
        });
      }
      continue;
    }

    const boundaryChanged =
      accStart !== null &&
      ((blk.pageNumber !== undefined && blk.pageNumber !== accPage) ||
        (blk.sectionPath !== undefined && blk.sectionPath !== accSection && accEnd - accStart >= targetChars * 0.5));

    const wouldExceedTarget =
      accStart !== null && blk.end - accStart > targetChars && estimateTokensConservative(canonicalText.slice(accStart, accEnd)) >= minTokens;

    if (boundaryChanged || wouldExceedTarget) {
      commitAccumulator();
    }

    if (accStart === null) {
      accStart = blk.start;
      accPage = blk.pageNumber;
      accSection = blk.sectionPath;
      accTableHeader = blk.tableHeader;
    }
    accEnd = blk.end;
  }

  commitAccumulator();

  // Enforce bounded max chunks cleanly
  const bounded = rawChunks.slice(0, KNOWLEDGE_LIMITS.maxChunksPerDocument);
  const chunks: ChunkSliceDraft[] = [];
  for (let i = 0; i < bounded.length; i++) {
    const c = bounded[i];
    const sliceText = canonicalText.slice(c.start, c.end);
    const trimmed = sliceText.trim();
    if (!trimmed) continue;

    // Trim leading/trailing whitespace accurately in offsets
    const leadWs = sliceText.length - sliceText.trimStart().length;
    const trailWs = sliceText.length - sliceText.trimEnd().length;
    const offsetStart = c.start + leadWs;
    const offsetEnd = Math.max(offsetStart, c.end - trailWs);

    // Prepend table header visually ONLY in normalizedText if mid-table chunk omitted header, keeping originalText pure
    const originalText = canonicalText.slice(offsetStart, offsetEnd);
    const searchBasis =
      c.tableHeader && i > 0 && !originalText.startsWith(c.tableHeader)
        ? `${c.tableHeader}\n${originalText}`
        : originalText;

    chunks.push({
      chunkIndex: chunks.length,
      originalText,
      normalizedText: normalizeSearchableText(searchBasis),
      contentHash: sha256Hex(originalText),
      offsetStart,
      offsetEnd,
      ...(c.pageNumber !== undefined ? { pageNumber: c.pageNumber } : {}),
      ...(c.sectionPath ? { sectionPath: c.sectionPath } : {}),
      estimatedTokens: estimateTokensConservative(originalText),
    });
  }

  return {
    canonicalText,
    truncated: truncated || rawChunks.length > KNOWLEDGE_LIMITS.maxChunksPerDocument,
    detectedPageCount,
    chunks,
  };
}
