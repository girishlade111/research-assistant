import zlib from "node:zlib";

const MAX_ZIP_ENTRIES = 64;
const MAX_TOTAL_INFLATED_BYTES = 5 * 1024 * 1024;
const MAX_SINGLE_INFLATED_BYTES = 2 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 50;

interface ZipEntry {
  fileName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

function findEocdOffset(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      return i;
    }
  }
  return -1;
}

function readZipCentralDirectory(buf: Buffer): ZipEntry[] {
  const eocdOffset = findEocdOffset(buf);
  if (eocdOffset < 0) {
    throw new Error("Invalid OOXML archive: missing end of central directory");
  }
  const entryCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  if (entryCount > 512) {
    throw new Error("OOXML archive contains too many entries");
  }

  const entries: ZipEntry[] = [];
  let offset = cdOffset;
  for (let i = 0; i < entryCount && offset + 46 <= eocdOffset; i++) {
    const sig = buf.readUInt32LE(offset);
    if (sig !== 0x02014b50) break;
    const compressionMethod = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const uncompressedSize = buf.readUInt32LE(offset + 24);
    const fileNameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localHeaderOffset = buf.readUInt32LE(offset + 42);
    const fileName = buf
      .subarray(offset + 46, offset + 46 + fileNameLen)
      .toString("utf8");

    entries.push({
      fileName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    offset += 46 + fileNameLen + extraLen + commentLen;
  }
  return entries;
}

function extractEntryText(buf: Buffer, entry: ZipEntry): string {
  if (entry.uncompressedSize > MAX_SINGLE_INFLATED_BYTES) {
    throw new Error(`OOXML entry ${entry.fileName} exceeds per-entry size cap`);
  }
  if (
    entry.compressedSize > 0 &&
    entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO
  ) {
    throw new Error(`OOXML entry ${entry.fileName} failed compression ratio guard`);
  }
  const lh = entry.localHeaderOffset;
  if (lh + 30 > buf.length || buf.readUInt32LE(lh) !== 0x04034b50) {
    throw new Error(`Corrupted OOXML local header for ${entry.fileName}`);
  }
  const nameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const dataStart = lh + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error(`Truncated OOXML payload for ${entry.fileName}`);
  }
  const compressed = buf.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    return compressed.toString("utf8");
  }
  if (entry.compressionMethod === 8) {
    const out = zlib.inflateRawSync(compressed, { maxOutputLength: MAX_SINGLE_INFLATED_BYTES });
    return out.toString("utf8");
  }
  throw new Error(`Unsupported OOXML compression method (${entry.compressionMethod})`);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

export function extractXlsxText(bytes: Uint8Array): string {
  const buf = Buffer.from(bytes);
  const entries = readZipCentralDirectory(buf);
  const targetEntries = entries
    .filter(
      (e) =>
        e.fileName === "xl/sharedStrings.xml" ||
        /^xl\/worksheets\/sheet\d+\.xml$/.test(e.fileName)
    )
    .slice(0, MAX_ZIP_ENTRIES);

  let totalInflated = 0;
  const sharedStrings: string[] = [];
  const ssEntry = targetEntries.find((e) => e.fileName === "xl/sharedStrings.xml");
  if (ssEntry) {
    totalInflated += ssEntry.uncompressedSize;
    if (totalInflated > MAX_TOTAL_INFLATED_BYTES) {
      throw new Error("Spreadsheet archive exceeded total decompression budget");
    }
    const xml = extractEntryText(buf, ssEntry);
    const siMatches = xml.match(/<si\b[\s\S]*?<\/si>/g) ?? [];
    for (const si of siMatches) {
      const tMatches = Array.from(si.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((m) =>
        decodeXmlEntities(m[1])
      );
      sharedStrings.push(tMatches.join(""));
    }
  }

  const sheetEntries = targetEntries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/.test(e.fileName))
    .sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }));

  if (sheetEntries.length === 0) {
    throw new Error("No worksheet data found inside XLSX archive");
  }

  const sections: string[] = [];
  for (const sheet of sheetEntries) {
    totalInflated += sheet.uncompressedSize;
    if (totalInflated > MAX_TOTAL_INFLATED_BYTES) break;
    const xml = extractEntryText(buf, sheet);
    const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>/g) ?? [];
    const rowsText: string[] = [];
    for (const rowXml of rowMatches.slice(0, 2000)) {
      const cellMatches = rowXml.match(/<c\b[\s\S]*?<\/c>/g) ?? [];
      const cells: string[] = [];
      for (const cell of cellMatches) {
        const typeMatch = cell.match(/\bt="([^"]+)"/);
        const cellType = typeMatch?.[1] ?? "";
        const valMatch = cell.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const inlineMatch = cell.match(/<is\b[\s\S]*?<t\b[^>]*>([\s\S]*?)<\/t>/);
        if (cellType === "s" && valMatch) {
          const idx = Number.parseInt(valMatch[1], 10);
          cells.push(sharedStrings[idx] ?? "");
        } else if (inlineMatch) {
          cells.push(decodeXmlEntities(inlineMatch[1]));
        } else if (valMatch) {
          cells.push(decodeXmlEntities(valMatch[1]));
        }
      }
      if (cells.some((c) => c.trim().length > 0)) {
        rowsText.push(cells.join(" | "));
      }
    }
    const sheetName = sheet.fileName.replace("xl/worksheets/", "").replace(".xml", "");
    sections.push(`[${sheetName}]\n${rowsText.join("\n")}`);
  }

  return sections.join("\n\n").trim();
}

export function extractPptxText(bytes: Uint8Array): { text: string; slideCount: number } {
  const buf = Buffer.from(bytes);
  const entries = readZipCentralDirectory(buf);
  const slideEntries = entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.fileName))
    .sort((a, b) => a.fileName.localeCompare(b.fileName, undefined, { numeric: true }))
    .slice(0, MAX_ZIP_ENTRIES);

  if (slideEntries.length === 0) {
    throw new Error("No slides found inside PPTX archive");
  }

  let totalInflated = 0;
  const slideTexts: string[] = [];
  for (let i = 0; i < slideEntries.length; i++) {
    const entry = slideEntries[i];
    totalInflated += entry.uncompressedSize;
    if (totalInflated > MAX_TOTAL_INFLATED_BYTES) break;
    const xml = extractEntryText(buf, entry);
    const pieces = Array.from(xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g))
      .map((m) => decodeXmlEntities(m[1]).trim())
      .filter(Boolean);
    if (pieces.length > 0) {
      slideTexts.push(`[Slide ${i + 1}] ${pieces.join(" ")}`);
    }
  }

  return {
    text: slideTexts.join("\n\n").trim(),
    slideCount: slideEntries.length,
  };
}
