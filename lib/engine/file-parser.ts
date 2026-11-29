export interface ParsedFile {
  fileName: string;
  fileType: string;
  content: string;
  pageCount?: number;
  processedPages?: number;
  truncated?: boolean;
  truncationReason?: string;
}

export const FILE_LIMITS = {
  maxGeneralBytes: 20 * 1024 * 1024, // 20 MB
  maxPdfBytes: 10 * 1024 * 1024, // 10 MB
  maxImageBytes: 10 * 1024 * 1024, // 10 MB
  maxPdfPages: 40,
  pdfParseTimeoutMs: 15_000,
  ocrTimeoutMs: 20_000,
  maxImageDimension: 12_000,
  maxImagePixels: 40_000_000, // 40 megapixels
  maxExtractedChars: 120_000,
  maxConcurrentParses: 2,
} as const;

const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "csv",
  "txt",
  "md",
  "json",
  "png",
  "jpg",
  "jpeg",
]);

const ALLOWED_MIME_PREFIXES = [
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/",
  "application/json",
  "application/csv",
  "image/png",
  "image/jpeg",
];

let activeParses = 0;
const waitQueue: Array<() => void> = [];

async function withParseConcurrency<T>(fn: () => Promise<T>): Promise<T> {
  if (activeParses >= FILE_LIMITS.maxConcurrentParses) {
    await new Promise<void>((resolve) => waitQueue.push(resolve));
  }
  activeParses += 1;
  try {
    return await fn();
  } finally {
    activeParses -= 1;
    const next = waitQueue.shift();
    if (next) next();
  }
}

export function sanitizeAttachmentFilename(name: string): string {
  const cleaned = name.replace(/[/\\<>:"|?*\u0000-\u001F]/g, "_").trim();
  return (cleaned || "attachment").slice(0, 160);
}

/**
 * Reads PNG or JPEG pixel dimensions directly from binary file headers without
 * decoding the entire raster into memory.
 */
export function inspectImageHeaderDimensions(
  bytes: Uint8Array
): { width: number; height: number; format: "png" | "jpeg" } | null {
  if (bytes.byteLength < 11) return null;

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width/height at offsets 16..23
  if (
    bytes.byteLength >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    return { width, height, format: "png" };
  }

  // JPEG signature: FF D8
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (segLen < 2 || offset + 2 + segLen > bytes.byteLength) break;

      const isSof =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc;
      if (isSof && segLen >= 7) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        return { width, height, format: "jpeg" };
      }
      offset += 2 + segLen;
    }
  }

  return null;
}

export function validateImageBufferDimensions(bytes: Uint8Array): {
  width: number;
  height: number;
  pixels: number;
} {
  const dims = inspectImageHeaderDimensions(bytes);
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    throw new Error("Unsupported or corrupted image header (valid PNG/JPEG required)");
  }
  const pixels = dims.width * dims.height;
  if (
    dims.width > FILE_LIMITS.maxImageDimension ||
    dims.height > FILE_LIMITS.maxImageDimension ||
    pixels > FILE_LIMITS.maxImagePixels
  ) {
    throw new Error(
      `Image dimensions (${dims.width}x${dims.height}) exceed safety limit (${FILE_LIMITS.maxImageDimension}px / ${(FILE_LIMITS.maxImagePixels / 1_000_000).toFixed(0)}MP)`
    );
  }
  return { width: dims.width, height: dims.height, pixels };
}

function clampExtractedText(
  rawText: string,
  meta: Omit<ParsedFile, "fileName" | "fileType" | "content">
): {
  content: string;
  pageCount?: number;
  processedPages?: number;
  truncated?: boolean;
  truncationReason?: string;
} {
  const trimmed = rawText.trim();
  if (trimmed.length <= FILE_LIMITS.maxExtractedChars) {
    return { content: trimmed, ...meta };
  }
  const reason = meta.truncationReason
    ? `${meta.truncationReason}; extracted text capped at ${FILE_LIMITS.maxExtractedChars.toLocaleString()} characters`
    : `Extracted text exceeded ${FILE_LIMITS.maxExtractedChars.toLocaleString()} characters and was truncated.`;
  return {
    content: trimmed.slice(0, FILE_LIMITS.maxExtractedChars),
    pageCount: meta.pageCount,
    processedPages: meta.processedPages,
    truncated: true,
    truncationReason: reason,
  };
}

export async function parseFile(file: File): Promise<ParsedFile> {
  const safeName = sanitizeAttachmentFilename(file.name);
  const extension = safeName.split(".").pop()?.toLowerCase() || "";
  if (!ALLOWED_EXTENSIONS.has(extension)) {
    throw new Error(`Unsupported file type: ${extension || "unknown"}`);
  }

  if (file.type) {
    const mimeLower = file.type.toLowerCase();
    const mimeOk = ALLOWED_MIME_PREFIXES.some((prefix) => mimeLower.startsWith(prefix));
    if (!mimeOk) {
      throw new Error(`Unsupported MIME type: ${file.type}`);
    }
  }

  const maxBytes =
    extension === "pdf"
      ? FILE_LIMITS.maxPdfBytes
      : ["png", "jpg", "jpeg"].includes(extension)
        ? FILE_LIMITS.maxImageBytes
        : FILE_LIMITS.maxGeneralBytes;

  if (file.size <= 0) {
    throw new Error(`File "${safeName}" is empty`);
  }
  if (file.size > maxBytes) {
    throw new Error(
      `File "${safeName}" exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB)`
    );
  }

  return withParseConcurrency(async () => {
    let rawContent = "";
    let extraMeta: Omit<ParsedFile, "fileName" | "fileType" | "content"> = {};

    if (extension === "pdf") {
      const pdfRes = await parsePDF(file);
      rawContent = pdfRes.content;
      extraMeta = {
        pageCount: pdfRes.pageCount,
        processedPages: pdfRes.processedPages,
        truncated: pdfRes.truncated,
        truncationReason: pdfRes.truncationReason,
      };
    } else if (["doc", "docx"].includes(extension)) {
      rawContent = await parseWord(file);
    } else if (extension === "csv") {
      rawContent = await parseCSV(file);
    } else if (["txt", "md", "json"].includes(extension)) {
      rawContent = await parseText(file);
    } else {
      rawContent = await parseImageOCR(file);
    }

    const clamped = clampExtractedText(rawContent, extraMeta);
    return {
      fileName: safeName,
      fileType: file.type || extension,
      content: clamped.content,
      ...(clamped.pageCount !== undefined ? { pageCount: clamped.pageCount } : {}),
      ...(clamped.processedPages !== undefined ? { processedPages: clamped.processedPages } : {}),
      ...(clamped.truncated ? { truncated: true } : {}),
      ...(clamped.truncationReason ? { truncationReason: clamped.truncationReason } : {}),
    };
  });
}

async function parsePDF(file: File): Promise<{
  content: string;
  pageCount: number;
  processedPages: number;
  truncated: boolean;
  truncationReason?: string;
}> {
  const arrayBuffer = await file.arrayBuffer();
  const bytes = new Uint8Array(arrayBuffer);
  if (
    bytes.byteLength < 5 ||
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3], bytes[4]) !== "%PDF-"
  ) {
    throw new Error("Invalid PDF signature");
  }

  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    isEvalSupported: false,
  });

  const startedAt = Date.now();
  const pdf = await loadingTask.promise;
  try {
    const totalPages = pdf.numPages;
    const maxPages = Math.min(totalPages, FILE_LIMITS.maxPdfPages);
    let text = "";
    let processedPages = 0;
    let timedOut = false;

    for (let i = 1; i <= maxPages; i++) {
      if (Date.now() - startedAt > FILE_LIMITS.pdfParseTimeoutMs) {
        timedOut = true;
        break;
      }
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pageText = textContent.items.map((item: any) => item.str).join(" ").trim();
      processedPages = i;
      if (pageText) {
        text += `[Page ${i}] ${pageText}\n`;
      }
    }

    const truncated = totalPages > FILE_LIMITS.maxPdfPages || timedOut;
    const truncationReason = timedOut
      ? `PDF parsing time limit reached; processed pages 1-${processedPages} of ${totalPages}.`
      : totalPages > FILE_LIMITS.maxPdfPages
        ? `Processed pages 1-${processedPages} of ${totalPages}; pages ${processedPages + 1}-${totalPages} were omitted due to the ${FILE_LIMITS.maxPdfPages}-page limit.`
        : undefined;

    return {
      content: text,
      pageCount: totalPages,
      processedPages,
      truncated,
      truncationReason,
    };
  } finally {
    await pdf.destroy().catch(() => {});
  }
}

async function parseWord(file: File): Promise<string> {
  const mammothModule = await import("mammoth");
  const mammoth = mammothModule.default || mammothModule;
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value;
}

async function parseCSV(file: File): Promise<string> {
  const PapaModule = await import("papaparse");
  const Papa = PapaModule.default || PapaModule;
  const csvText = await file.text();
  return new Promise((resolve, reject) => {
    Papa.parse(csvText, {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      complete: (results: any) => {
        const rows = results.data as string[][];
        const text = rows.map((row: string[]) => row.join(", ")).join("\n");
        resolve(text);
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      error: (error: any) => {
        reject(error);
      },
    });
  });
}

async function parseText(file: File): Promise<string> {
  return await file.text();
}

async function parseImageOCR(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  validateImageBufferDimensions(buf);

  const TesseractModule = await import("tesseract.js");
  const Tesseract = TesseractModule.default || TesseractModule;
  const url = URL.createObjectURL(file);
  let worker: Awaited<ReturnType<typeof Tesseract.createWorker>> | null = null;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    worker = await Tesseract.createWorker("eng");
    const recognitionPromise = worker.recognize(url).then((res) => res.data.text);
    const timeoutPromise = new Promise<string>((_, reject) => {
      timeoutId = setTimeout(() => {
        if (worker) {
          void worker.terminate().catch(() => {});
        }
        reject(new Error(`OCR timed out after ${FILE_LIMITS.ocrTimeoutMs}ms`));
      }, FILE_LIMITS.ocrTimeoutMs);
    });
    return await Promise.race([recognitionPromise, timeoutPromise]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
    if (worker) {
      await worker.terminate().catch(() => {});
    }
    URL.revokeObjectURL(url);
  }
}
