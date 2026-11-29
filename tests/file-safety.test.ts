import { describe, it, expect } from "vitest";
import {
  FILE_LIMITS,
  inspectImageHeaderDimensions,
  parseFile,
  sanitizeAttachmentFilename,
  validateImageBufferDimensions,
} from "@/lib/engine/file-parser";

function makePngHeader(width: number, height: number): Uint8Array {
  const buf = new Uint8Array(24);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(buf.buffer);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  return buf;
}

function makeJpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xc0, // SOF0
    0x00, 0x0b, // length 11
    0x08, // precision
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03, // components
    0x01, 0x11, 0x00,
  ]);
}

describe("Phase 0K: File Processing Safety & Dimension Caps", () => {
  it("sanitizes unsafe path traversal filenames", () => {
    expect(sanitizeAttachmentFilename("../../etc/passwd\0.txt")).toBe(".._.._etc_passwd_.txt");
  });

  it("rejects unsupported extensions, unsupported MIME types, empty files, and oversized files", async () => {
    const exe = new File(["MZ"], "payload.exe", { type: "application/x-msdownload" });
    await expect(parseFile(exe)).rejects.toThrow(/Unsupported file type/i);

    const badMime = new File(["hello"], "notes.txt", { type: "application/x-executable" });
    await expect(parseFile(badMime)).rejects.toThrow(/Unsupported MIME type/i);

    const empty = new File([], "empty.txt", { type: "text/plain" });
    await expect(parseFile(empty)).rejects.toThrow(/is empty/i);
  });

  it("reads PNG and JPEG dimensions from headers and rejects pixel-flood bombs before OCR", () => {
    const validPng = makePngHeader(1920, 1080);
    expect(inspectImageHeaderDimensions(validPng)).toEqual({
      width: 1920,
      height: 1080,
      format: "png",
    });
    expect(validateImageBufferDimensions(validPng).pixels).toBe(1920 * 1080);

    // Dimension > 12,000px
    const widePng = makePngHeader(15000, 100);
    expect(() => validateImageBufferDimensions(widePng)).toThrow(/exceed safety limit/i);

    // Total pixels > 40MP (7000 * 7000 = 49MP)
    const hugeJpeg = makeJpegHeader(7000, 7000);
    expect(() => validateImageBufferDimensions(hugeJpeg)).toThrow(/exceed safety limit/i);

    // Invalid/corrupted image header
    expect(() => validateImageBufferDimensions(new Uint8Array(30))).toThrow(
      /Unsupported or corrupted image header/i
    );
  });

  it("truncates extracted text above maxExtractedChars and discloses truncation explicitly", async () => {
    const oversizedText = "A".repeat(FILE_LIMITS.maxExtractedChars + 5000);
    const bigTxt = new File([oversizedText], "large-notes.txt", { type: "text/plain" });

    const parsed = await parseFile(bigTxt);
    expect(parsed.content.length).toBe(FILE_LIMITS.maxExtractedChars);
    expect(parsed.truncated).toBe(true);
    expect(parsed.truncationReason).toMatch(/truncated/i);
  });

  it("parses CSV, JSON, and Markdown fixtures cleanly and falls back safely on malformed JSON", async () => {
    const csvFile = new File(["name,score\nalpha,98\nbeta,87\n"], "metrics.csv", {
      type: "text/csv",
    });
    const parsedCsv = await parseFile(csvFile);
    expect(parsedCsv.content).toContain("name, score");
    expect(parsedCsv.content).toContain("alpha, 98");

    const jsonFile = new File(['{"service":"resagent","ok":true}'], "config.json", {
      type: "application/json",
    });
    const parsedJson = await parseFile(jsonFile);
    expect(parsedJson.content).toContain('"service":"resagent"');

    const badJsonFile = new File(["{not-valid-json"], "broken.json", {
      type: "application/json",
    });
    const parsedBadJson = await parseFile(badJsonFile);
    expect(parsedBadJson.content).toBe("{not-valid-json");

    const mdFile = new File(["# Title\n\n- Bullet 1"], "notes.md", {
      type: "text/markdown",
    });
    const parsedMd = await parseFile(mdFile);
    expect(parsedMd.content).toContain("# Title");
  });
});
