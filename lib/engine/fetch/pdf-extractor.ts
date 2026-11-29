import crypto from "node:crypto";
import path from "node:path";
import { Worker } from "node:worker_threads";
import type { CrawledDocument } from "../types";
import { cleanExtractedMarkdown, computeContentHash } from "./document-normalizer";
import { extractDomain, normalizeUrl } from "../search/normalization";

const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_PDF_PAGES = 40;
const PARSE_TIMEOUT_MS = 15_000;
const MAX_CONCURRENT_PDF_WORKERS = 2;

let activeWorkers = 0;
const workerWaitQueue: Array<() => void> = [];

async function withWorkerSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (activeWorkers >= MAX_CONCURRENT_PDF_WORKERS) {
    await new Promise<void>((resolve) => workerWaitQueue.push(resolve));
  }
  activeWorkers += 1;
  try {
    return await fn();
  } finally {
    activeWorkers -= 1;
    const next = workerWaitQueue.shift();
    if (next) next();
  }
}

export function getPdfWorkerQueueStats(): { activeWorkers: number; queued: number } {
  return { activeWorkers, queued: workerWaitQueue.length };
}

export interface PdfExtractionResult {
  document: CrawledDocument;
  pageTexts: Array<{ page: number; text: string }>;
  totalPages: number;
  extractedPages: number;
  truncated: boolean;
  omittedPages: number;
  isolatedWorker?: boolean;
}

interface WorkerPdfOutput {
  ok: boolean;
  totalPages?: number;
  pageTexts?: Array<{ page: number; text: string }>;
  metaTitle?: string;
  metaAuthor?: string;
  metaDate?: string;
  error?: string;
}

function isPdfSignature(buf: Uint8Array): boolean {
  if (buf.byteLength < 5) return false;
  const header = Buffer.from(buf.subarray(0, 5)).toString("ascii");
  return header === "%PDF-";
}

function failedPdfDoc(params: {
  sourceId: string;
  requestedUrl: string;
  finalUrl: string;
  title: string;
  status: CrawledDocument["status"];
  warning: string;
  httpStatus?: number;
  isolatedWorker?: boolean;
}): PdfExtractionResult {
  const canonicalUrl = normalizeUrl(params.finalUrl) || params.finalUrl;
  return {
    document: {
      id: crypto.randomUUID(),
      sourceId: params.sourceId,
      requestedUrl: params.requestedUrl,
      finalUrl: params.finalUrl,
      canonicalUrl,
      title: params.title || extractDomain(params.finalUrl),
      domain: extractDomain(canonicalUrl),
      fetchedAt: new Date().toISOString(),
      markdown: "",
      text: "",
      headings: [],
      discoveredLinks: [],
      contentHash: computeContentHash(params.finalUrl),
      status: params.status,
      warnings: [params.warning],
      httpStatus: params.httpStatus,
      contentType: "application/pdf",
    },
    pageTexts: [],
    totalPages: 0,
    extractedPages: 0,
    truncated: false,
    omittedPages: 0,
    isolatedWorker: params.isolatedWorker,
  };
}

function runWorkerPdfParse(
  buffer: Uint8Array,
  maxPages: number,
  timeoutMs: number,
  workerScriptPath?: string
): Promise<WorkerPdfOutput> {
  const resolvedScript =
    workerScriptPath ??
    [process.cwd(), "lib", "engine", "fetch", "pdf-worker-script.mjs"].join(path.sep);

  return new Promise<WorkerPdfOutput>((resolve, reject) => {
    const copied = Uint8Array.from(buffer);
    const worker = new Worker(/*turbopackIgnore: true*/ resolvedScript, {
      workerData: { buffer: copied, maxPages },
      resourceLimits: {
        maxOldGenerationSizeMb: 256,
        maxYoungGenerationSizeMb: 64,
      },
    });

    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cb();
    };

    const timer = setTimeout(() => {
      void worker.terminate().catch(() => {});
      finish(() => reject(new Error("PDF parsing timed out")));
    }, timeoutMs);

    worker.once("message", (msg: WorkerPdfOutput) => {
      void worker.terminate().catch(() => {});
      finish(() => resolve(msg));
    });

    worker.once("error", (err) => {
      void worker.terminate().catch(() => {});
      finish(() => reject(err));
    });

    worker.once("exit", (code) => {
      if (code !== 0) {
        finish(() => reject(new Error(`PDF worker exited with code ${code}`)));
      }
    });
  });
}

/**
 * Safely parses an untrusted remote PDF buffer inside a bounded Node worker_thread
 * with V8 memory limits, concurrency cap, script/eval disabled, and hard termination on timeout.
 */
export async function parsePdfBufferSafely(params: {
  buffer: Uint8Array;
  sourceId: string;
  requestedUrl: string;
  finalUrl: string;
  title: string;
  httpStatus?: number;
  timeoutMs?: number;
  workerScriptPath?: string;
}): Promise<PdfExtractionResult> {
  if (params.buffer.byteLength > MAX_PDF_BYTES) {
    return failedPdfDoc({
      ...params,
      status: "unsupported",
      warning: `PDF exceeded maximum size cap (${MAX_PDF_BYTES} bytes)`,
    });
  }

  if (!isPdfSignature(params.buffer)) {
    return failedPdfDoc({
      ...params,
      status: "unsupported",
      warning: "Response did not match %PDF- file signature",
    });
  }

  try {
    const workerOutcome = await withWorkerSlot(() =>
      runWorkerPdfParse(
        params.buffer,
        MAX_PDF_PAGES,
        params.timeoutMs ?? PARSE_TIMEOUT_MS,
        params.workerScriptPath
      )
    );

    if (!workerOutcome.ok) {
      throw new Error(workerOutcome.error || "PDF worker failed");
    }

    const totalPages = workerOutcome.totalPages ?? 0;
    const pageTexts = workerOutcome.pageTexts ?? [];
    const metaTitle = workerOutcome.metaTitle || params.title;
    const warnings: string[] = [];

    if (totalPages > MAX_PDF_PAGES) {
      warnings.push(
        `PDF truncated: processed pages 1-${MAX_PDF_PAGES} of ${totalPages}; pages ${MAX_PDF_PAGES + 1}-${totalPages} were not extracted.`
      );
    }

    const combinedRaw = pageTexts
      .map((p) => `### Page ${p.page}\n\n${p.text}`)
      .join("\n\n");
    const cleanedMarkdown = cleanExtractedMarkdown(combinedRaw);
    const plainText = pageTexts.map((p) => `[Page ${p.page}] ${p.text}`).join("\n");

    if (plainText.trim().length < 120) {
      return failedPdfDoc({
        ...params,
        title: metaTitle,
        status: "unsupported",
        warning: "PDF appears scanned, image-only, or contains insufficient extractable text.",
        isolatedWorker: true,
      });
    }

    const canonicalUrl = normalizeUrl(params.finalUrl) || params.finalUrl;
    return {
      document: {
        id: crypto.randomUUID(),
        sourceId: params.sourceId,
        requestedUrl: params.requestedUrl,
        finalUrl: params.finalUrl,
        canonicalUrl,
        title: metaTitle || extractDomain(params.finalUrl),
        domain: extractDomain(canonicalUrl),
        author: workerOutcome.metaAuthor,
        publishedAt: workerOutcome.metaDate,
        fetchedAt: new Date().toISOString(),
        markdown: cleanedMarkdown,
        text: plainText,
        headings: pageTexts.map((p) => `Page ${p.page}`),
        discoveredLinks: [],
        contentHash: computeContentHash(plainText),
        status: "success",
        warnings,
        httpStatus: params.httpStatus ?? 200,
        contentType: "application/pdf",
        byteLength: params.buffer.byteLength,
      },
      pageTexts,
      totalPages,
      extractedPages: pageTexts.length,
      truncated: totalPages > MAX_PDF_PAGES,
      omittedPages: Math.max(0, totalPages - MAX_PDF_PAGES),
      isolatedWorker: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isEncrypted = /password|encrypted/i.test(msg);
    return failedPdfDoc({
      ...params,
      status: isEncrypted ? "paywalled" : "failed",
      warning: isEncrypted
        ? "PDF is password-protected or encrypted."
        : `PDF extraction failed: ${msg}`,
      isolatedWorker: true,
    });
  }
}
