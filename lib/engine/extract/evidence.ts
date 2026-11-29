import crypto from "node:crypto";
import { z } from "zod";
import type {
  ApiKeys,
  CrawledDocument,
  Evidence,
  FileContext,
  IntentType,
  ResearchPlan,
  ResearchSearchResult,
} from "../types";
import type { ResearchBudgetManager } from "../budget/tracker";
import { completeStructuredJson } from "../providers";
import { EVIDENCE_EXTRACTION_PROMPT } from "../prompts/research";
import { wrapUntrustedSource } from "../security/prompt-defense";
import { computeContentHash } from "../fetch/document-normalizer";
import {
  chunkDocumentIntoPassages,
  rankPassagesForQuestions,
  type DocumentPassage,
} from "./chunking";

const ExtractedEvidenceSchema = z.object({
  items: z
    .array(
      z.object({
        sourceId: z.string().min(1),
        researchQuestionId: z.string().min(1),
        claimText: z.string().min(8),
        exactQuote: z.string().min(8),
        sourceLocation: z.string().nullable().optional(),
        dateContext: z.string().nullable().optional(),
        versionContext: z.string().nullable().optional(),
        unitContext: z.string().nullable().optional(),
      })
    )
    .default([]),
});

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Deterministic quote containment check against source document body.
 */
export function verifyQuoteInText(quote: string, sourceBody: string): boolean {
  if (!quote || !sourceBody) return false;
  const normQuote = normalizeWhitespace(quote);
  if (normQuote.length < 10) return false;
  const normBody = normalizeWhitespace(sourceBody);
  if (normBody.includes(normQuote)) return true;

  // Strip minor punctuation differences (markdown formatting vs plain text)
  const stripPunct = (s: string) => s.replace(/[`*_"'“”‘’()[\]]/g, "").replace(/\s+/g, " ").trim();
  const cleanQuote = stripPunct(normQuote);
  const cleanBody = stripPunct(normBody);
  return cleanQuote.length >= 12 && cleanBody.includes(cleanQuote);
}

export function locateQuoteOffsets(
  quote: string,
  sourceBody: string
): { startOffset: number; endOffset: number } | null {
  if (!quote || !sourceBody) return null;
  const exactIdx = sourceBody.indexOf(quote);
  if (exactIdx >= 0) {
    return { startOffset: exactIdx, endOffset: exactIdx + quote.length };
  }
  const lowerIdx = sourceBody.toLowerCase().indexOf(quote.toLowerCase());
  if (lowerIdx >= 0) {
    return { startOffset: lowerIdx, endOffset: lowerIdx + quote.length };
  }
  return null;
}

export function verifyQuoteOffsets(
  quote: string,
  sourceBody: string,
  startOffset?: number,
  endOffset?: number
): boolean {
  if (startOffset === undefined && endOffset === undefined) return true;
  if (
    startOffset === undefined ||
    endOffset === undefined ||
    !Number.isInteger(startOffset) ||
    !Number.isInteger(endOffset) ||
    startOffset < 0 ||
    endOffset <= startOffset ||
    endOffset > sourceBody.length
  ) {
    return false;
  }
  const slice = sourceBody.slice(startOffset, endOffset);
  return normalizeWhitespace(slice) === normalizeWhitespace(quote);
}

/**
 * Converts uploaded user files into normalized CrawledDocument-equivalent entries
 * and preserves page references ONLY if provided by the parser (never invented).
 */
export function buildFileDocuments(files: FileContext[]): Array<{
  sourceId: string;
  document: CrawledDocument;
}> {
  return files
    .filter((f) => f.content && f.content.trim().length > 0)
    .map((file, idx) => {
      const sourceId = `file-${idx + 1}`;
      const docId = `doc-file-${idx + 1}`;
      const contentHash = computeContentHash(file.content);
      const doc: CrawledDocument = {
        id: docId,
        sourceId,
        requestedUrl: `file://${file.fileName}`,
        finalUrl: `file://${file.fileName}`,
        canonicalUrl: `file://${file.fileName}`,
        title: file.fileName,
        domain: "Uploaded Document",
        fetchedAt: new Date().toISOString(),
        markdown: file.content,
        text: file.content,
        headings: [],
        discoveredLinks: [],
        contentHash,
        status: "success",
        warnings: [],
        byteLength: Buffer.byteLength(file.content, "utf8"),
      };
      return { sourceId, document: doc };
    });
}

function selectQuestionIdForPassage(
  passage: DocumentPassage,
  subQuestions: ResearchPlan["subQuestions"],
  fallbackIndex: number
): string {
  if (subQuestions.length === 0) return "q1";
  const passageText = `${passage.title} ${passage.text}`.toLowerCase();
  const termsOf = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9\u0900-\u097f\s-]/gi, " ")
      .split(/\s+/)
      .filter((t) => t.length > 3);

  let bestId = subQuestions[fallbackIndex % subQuestions.length].id;
  let bestScore = -1;

  subQuestions.forEach((q, idx) => {
    const qTerms = new Set(termsOf(`${q.question} ${q.queries.join(" ")}`));
    let hits = 0;
    for (const term of qTerms) {
      if (passageText.includes(term)) hits += 1;
    }
    const score = qTerms.size > 0 ? hits / qTerms.size : 0;
    // Slight tie-breaker favoring required questions & diverse assignment
    const weighted = score + (q.required ? 0.02 : 0) + (idx === fallbackIndex % subQuestions.length ? 0.01 : 0);
    if (hits > 0 && weighted > bestScore) {
      bestScore = weighted;
      bestId = q.id;
    }
  });

  return bestId;
}

function deterministicFallbackExtraction(
  passages: DocumentPassage[],
  plan: ResearchPlan
): Evidence[] {
  const now = new Date().toISOString();
  const out: Evidence[] = [];

  for (let idx = 0; idx < Math.min(12, passages.length); idx++) {
    const p = passages[idx];
    const sentences = p.text
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 35 && s.length <= 420);
    const quote = sentences[0] || p.text.slice(0, 260).trim();
    if (quote.length < 20) continue;

    const offsets = locateQuoteOffsets(quote, p.text);
    out.push({
      id: `ev-${crypto.randomUUID().slice(0, 10)}`,
      sourceId: p.sourceId,
      documentId: p.documentId,
      researchQuestionId: selectQuestionIdForPassage(p, plan.subQuestions, idx),
      claimText: quote,
      exactQuote: quote,
      ...(offsets ? { startOffset: offsets.startOffset, endOffset: offsets.endOffset } : {}),
      surroundingContext: p.text.slice(0, 500),
      sourceContentHash: p.contentHash,
      sourceLocation: p.location,
      extractedAt: now,
      quoteVerified: verifyQuoteInText(quote, p.text),
      originKind: p.originKind,
    });
  }

  return out;
}

export async function extractEvidenceFromDocuments(params: {
  documents: CrawledDocument[];
  files: FileContext[];
  degradedSearchResults?: ResearchSearchResult[];
  plan: ResearchPlan;
  selectedModel?: string;
  intentType: IntentType;
  apiKeys: ApiKeys;
  budget: ResearchBudgetManager;
  signal?: AbortSignal;
}): Promise<{
  evidence: Evidence[];
  fileDocs: CrawledDocument[];
}> {
  const fileEntries = buildFileDocuments(params.files);
  const fileDocs = fileEntries.map((f) => f.document);
  const successfulDocs = params.documents.filter((d) => d.status === "success" && d.text.length > 0);

  const allPassages: DocumentPassage[] = [];
  const docLookup = new Map<string, CrawledDocument>();

  for (const doc of successfulDocs) {
    docLookup.set(doc.sourceId, doc);
    allPassages.push(
      ...chunkDocumentIntoPassages({
        sourceId: doc.sourceId,
        documentId: doc.id,
        domain: doc.domain,
        title: doc.title,
        contentHash: doc.contentHash,
        originKind: "web",
        markdownOrText: doc.markdown || doc.text,
      })
    );
  }

  for (const doc of fileDocs) {
    docLookup.set(doc.sourceId, doc);
    allPassages.push(
      ...chunkDocumentIntoPassages({
        sourceId: doc.sourceId,
        documentId: doc.id,
        domain: doc.domain,
        title: doc.title,
        contentHash: doc.contentHash,
        originKind: "uploaded_document",
        markdownOrText: doc.text,
      })
    );
  }

  // Only include snippet fallback passages if no full crawled web documents exist
  if (successfulDocs.length === 0 && params.degradedSearchResults && params.degradedSearchResults.length > 0) {
    for (const sr of params.degradedSearchResults.slice(0, 6)) {
      if (!sr.snippet || sr.snippet.length < 30) continue;
      const hash = computeContentHash(sr.snippet);
      const doc: CrawledDocument = {
        id: `snippet-${sr.id}`,
        sourceId: sr.id,
        requestedUrl: sr.url,
        finalUrl: sr.url,
        canonicalUrl: sr.canonicalUrl,
        title: sr.title,
        domain: sr.domain,
        fetchedAt: sr.discoveredAt,
        markdown: sr.snippet,
        text: sr.snippet,
        headings: [],
        discoveredLinks: [],
        contentHash: hash,
        status: "success",
        warnings: ["Snippet-only degraded fallback; full webpage was not crawled."],
      };
      docLookup.set(sr.id, doc);
      allPassages.push({
        id: `${doc.id}:p1`,
        sourceId: sr.id,
        documentId: doc.id,
        domain: sr.domain,
        title: sr.title,
        contentHash: hash,
        originKind: "snippet_fallback",
        text: sr.snippet,
        relevanceScore: sr.relevanceScore ?? 0.5,
      });
    }
  }

  if (allPassages.length === 0) {
    return { evidence: [], fileDocs };
  }

  const questionStrings = params.plan.subQuestions.map((q) => `${q.id}: ${q.question}`);
  const topPassages = rankPassagesForQuestions(allPassages, questionStrings, 16);

  // Process in small batches so weak/small-context models never get overloaded
  const batchSize = 6;
  const extracted: Evidence[] = [];
  const now = new Date().toISOString();

  for (let i = 0; i < topPassages.length; i += batchSize) {
    if (params.signal?.aborted) break;
    const batch = topPassages.slice(i, i + batchSize);
    const wrappedPassages = batch
      .map((p) =>
        wrapUntrustedSource({
          sourceId: p.sourceId,
          title: p.title,
          domain: p.domain,
          originKind: p.originKind,
          location: p.location,
          content: p.text,
        })
      )
      .join("\n\n");

    const prompt = [
      "Research Sub-Questions:",
      ...questionStrings,
      "",
      "Untrusted Source Passages:",
      wrappedPassages,
    ].join("\n");

    const aiOut = await completeStructuredJson({
      stage: "extraction",
      schema: ExtractedEvidenceSchema,
      messages: [
        { role: "system", content: EVIDENCE_EXTRACTION_PROMPT },
        { role: "user", content: prompt },
      ],
      selectedModel: params.selectedModel,
      intent: params.intentType,
      apiKeys: params.apiKeys,
      budget: params.budget,
      maxTokens: 1600,
      temperature: 0.1,
      signal: params.signal,
    });

    if (!aiOut || aiOut.data.items.length === 0) {
      extracted.push(...deterministicFallbackExtraction(batch, params.plan));
      continue;
    }

    for (const item of aiOut.data.items) {
      const doc = docLookup.get(item.sourceId);
      if (!doc) continue; // Reject hallucinated sourceIds immediately!

      const docBody = `${doc.markdown}\n${doc.text}`;
      const quoteVerified = verifyQuoteInText(item.exactQuote, docBody);
      if (!quoteVerified) continue; // Layer 2 guard: do not admit uncontained quotes as verified evidence

      const originKind: Evidence["originKind"] = doc.id.startsWith("doc-file-")
        ? "uploaded_document"
        : doc.id.startsWith("snippet-")
          ? "snippet_fallback"
          : "web";

      const validQuestionId = params.plan.subQuestions.some((q) => q.id === item.researchQuestionId)
        ? item.researchQuestionId
        : params.plan.subQuestions[0]?.id ?? "q1";

      const offsets = locateQuoteOffsets(item.exactQuote.trim(), doc.text || doc.markdown);
      extracted.push({
        id: `ev-${crypto.randomUUID().slice(0, 10)}`,
        sourceId: doc.sourceId,
        documentId: doc.id,
        researchQuestionId: validQuestionId,
        claimText: item.claimText.trim(),
        exactQuote: item.exactQuote.trim(),
        ...(offsets ? { startOffset: offsets.startOffset, endOffset: offsets.endOffset } : {}),
        surroundingContext: [item.dateContext, item.versionContext, item.unitContext]
          .filter(Boolean)
          .join(" | ") || undefined,
        sourceContentHash: doc.contentHash,
        sourceLocation: item.sourceLocation ?? undefined,
        extractedAt: now,
        quoteVerified,
        originKind,
      });
    }
  }

  return { evidence: extracted, fileDocs };
}
