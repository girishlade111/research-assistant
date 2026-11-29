import crypto from "node:crypto";
import type { CrawledDocument } from "../types";
import { cleanExtractedMarkdown, computeContentHash } from "./document-normalizer";
import { extractDomain, normalizeUrl } from "../search/normalization";

const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
const MAX_PDF_PAGES = 40;
const PARSE_TIMEOUT_MS = 15_000;

export interface PdfExtractionResult {
  document: CrawledDocument;
  pageTexts: Array<{ page: number; text: string }>;
  totalPages: number;
  extractedPages: number;
  truncated: boolean;
  omittedPages: number;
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
  };
}

/**
 * Safely parses an untrusted remote PDF buffer using pdfjs-dist legacy build
 * with scripting/eval disabled, strict page caps, and parse timeouts.
 */
export async function parsePdfBufferSafely(params: {
  buffer: Uint8Array;
  sourceId: string;
  requestedUrl: string;
  finalUrl: string;
  title: string;
  httpStatus?: number;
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

  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(params.buffer),
    isEvalSupported: false,
    useSystemFonts: false,
    disableFontFace: true,
    verbosity: 0,
  });

  const parsePromise = (async (): Promise<PdfExtractionResult> => {
    const pdf = await loadingTask.promise;
    try {
      const totalPages = pdf.numPages;
      const pagesToRead = Math.min(totalPages, MAX_PDF_PAGES);
      const pageTexts: Array<{ page: number; text: string }> = [];
      const markdownParts: string[] = [];
      const warnings: string[] = [];

      if (totalPages > MAX_PDF_PAGES) {
        warnings.push(
          `PDF truncated: processed pages 1-${MAX_PDF_PAGES} of ${totalPages}; pages ${MAX_PDF_PAGES + 1}-${totalPages} were not extracted.`
        );
      }

      let metaTitle = params.title;
      let metaAuthor: string | undefined;
      let metaDate: string | undefined;

      try {
        const meta = await pdf.getMetadata();
        const info = (meta?.info ?? {}) as Record<string, unknown>;
        if (typeof info.Title === "string" && info.Title.trim().length > 2) {
          metaTitle = info.Title.trim();
        }
        if (typeof info.Author === "string" && info.Author.trim().length > 1) {
          metaAuthor = info.Author.trim();
        }
        if (typeof info.CreationDate === "string" && info.CreationDate.length >= 6) {
          const m = info.CreationDate.match(/D:(\d{4})(\d{2})?(\d{2})?/);
          if (m) {
            metaDate = [m[1], m[2], m[3]].filter(Boolean).join("-");
          }
        }
      } catch {
        // metadata optional
      }

      for (let pageNum = 1; pageNum <= pagesToRead; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const textContent = await page.getTextContent();
        const rawPageText = textContent.items
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          .map((item: any) => (typeof item?.str === "string" ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();
        if (rawPageText.length > 0) {
          pageTexts.push({ page: pageNum, text: rawPageText });
          markdownParts.push(`### Page ${pageNum}\n\n${rawPageText}`);
        }
      }

      const combinedRaw = markdownParts.join("\n\n");
      const cleanedMarkdown = cleanExtractedMarkdown(combinedRaw);
      const plainText = pageTexts.map((p) => `[Page ${p.page}] ${p.text}`).join("\n");

      if (plainText.trim().length < 120) {
        return failedPdfDoc({
          ...params,
          title: metaTitle,
          status: "unsupported",
          warning: "PDF appears scanned, image-only, or contains insufficient extractable text.",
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
          author: metaAuthor,
          publishedAt: metaDate,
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
      };
    } finally {
      await pdf.destroy().catch(() => {});
    }
  })();

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<PdfExtractionResult>((_, reject) => {
    timeoutHandle = setTimeout(() => {
      void loadingTask.destroy().catch(() => {});
      reject(new Error("PDF parsing timed out"));
    }, PARSE_TIMEOUT_MS);
  });

  try {
    return await Promise.race([parsePromise, timeoutPromise]);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const isEncrypted = /password|encrypted/i.test(msg);
    return failedPdfDoc({
      ...params,
      status: isEncrypted ? "paywalled" : "failed",
      warning: isEncrypted
        ? "PDF is password-protected or encrypted."
        : `PDF extraction failed: ${msg}`,
    });
  } finally {
    if (timeoutHandle) clearTimeout(timeoutHandle);
  }
}
