import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import PptxGenJS from "pptxgenjs";
import {
  AlignmentType,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import type {
  ArtifactRecord,
  ChartSpecModel,
  DiagramContentModel,
  PresentationContentModel,
  SpreadsheetWorkbookModel,
} from "../../core/artifacts";
import { ResearchError } from "../errors";
import { escapeHtml } from "../report/exports";
import { sanitizeMarkdown } from "../fetch/url-security";
import { renderChartSvg } from "./data-analysis";
import { evaluateWorkbookFormulas, exportWorkbookToCsv } from "./spreadsheet";

export type ArtifactExportFormat =
  | "docx"
  | "pdf"
  | "markdown"
  | "html"
  | "txt"
  | "json"
  | "xlsx"
  | "csv"
  | "pptx"
  | "svg";

export interface ArtifactBinaryExport {
  buffer: Buffer;
  mimeType: string;
  extension: string;
  filename: string;
  warnings: string[];
}

function safeSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "resagent-artifact"
  );
}

function artifactToMarkdown(artifact: ArtifactRecord): string {
  if (artifact.contentText && artifact.contentText.trim()) {
    return artifact.contentText;
  }
  if (artifact.artifactType === "PRESENTATION" && artifact.structuredData) {
    const pres = artifact.structuredData as PresentationContentModel;
    const slidesMd = (pres.slides ?? [])
      .map((s, idx) => {
        const lines = [`## Slide ${idx + 1}: ${s.title}`];
        if (s.subtitle) lines.push(`*${s.subtitle}*`);
        for (const b of s.bullets ?? []) lines.push(`- ${b}`);
        if (s.leftColumn?.length) lines.push(`Left: ${s.leftColumn.join("; ")}`);
        if (s.rightColumn?.length) lines.push(`Right: ${s.rightColumn.join("; ")}`);
        if (s.notes) lines.push(`> Speaker Notes: ${s.notes}`);
        return lines.join("\n");
      })
      .join("\n\n");
    return `# ${pres.title}\n\n${slidesMd}`;
  }
  if (artifact.artifactType === "SPREADSHEET" && artifact.structuredData) {
    const csv = exportWorkbookToCsv(artifact.structuredData as SpreadsheetWorkbookModel);
    return `# ${artifact.name}\n\n\`\`\`csv\n${csv}\n\`\`\``;
  }
  if (artifact.artifactType === "DIAGRAM" && artifact.structuredData) {
    const diag = artifact.structuredData as DiagramContentModel;
    return `# ${diag.title}\n\n\`\`\`mermaid\n${diag.mermaidSource}\n\`\`\``;
  }
  return `# ${artifact.name}\n\n${JSON.stringify(artifact.structuredData ?? {}, null, 2)}`;
}

interface ParsedMarkdownBlock {
  kind: "h1" | "h2" | "h3" | "bullet" | "numbered" | "quote" | "code" | "table" | "paragraph";
  text: string;
  rows?: string[][];
}

function parseMarkdownBlocks(md: string): ParsedMarkdownBlock[] {
  const lines = md.split(/\r?\n/);
  const blocks: ParsedMarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      i++;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push({ kind: "code", text: codeLines.join("\n") });
      continue;
    }

    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|[\s:|-]+\|/.test(lines[i + 1].trim())) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const raw = lines[i].trim();
        if (!/^\|[\s:|-]+\|$/.test(raw)) {
          const cells = raw
            .replace(/^\|/, "")
            .replace(/\|$/, "")
            .split("|")
            .map((c) => c.trim());
          rows.push(cells);
        }
        i++;
      }
      if (rows.length > 0) blocks.push({ kind: "table", text: "", rows });
      continue;
    }

    if (trimmed.startsWith("### ")) blocks.push({ kind: "h3", text: trimmed.slice(4) });
    else if (trimmed.startsWith("## ")) blocks.push({ kind: "h2", text: trimmed.slice(3) });
    else if (trimmed.startsWith("# ")) blocks.push({ kind: "h1", text: trimmed.slice(2) });
    else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      blocks.push({ kind: "bullet", text: trimmed.slice(2) });
    } else if (/^\d+\.\s+/.test(trimmed)) {
      blocks.push({ kind: "numbered", text: trimmed });
    } else if (trimmed.startsWith("> ")) {
      blocks.push({ kind: "quote", text: trimmed.slice(2) });
    } else {
      blocks.push({ kind: "paragraph", text: trimmed });
    }
    i++;
  }
  return blocks;
}

export async function exportArtifactToDocx(artifact: ArtifactRecord): Promise<ArtifactBinaryExport> {
  const md = artifactToMarkdown(artifact);
  const blocks = parseMarkdownBlocks(md);
  const children: Array<Paragraph | Table> = [];

  children.push(
    new Paragraph({
      text: artifact.name,
      heading: HeadingLevel.TITLE,
      spacing: { after: 160 },
    })
  );
  children.push(
    new Paragraph({
      children: [
        new TextRun({
          text: `Version v${artifact.currentVersion} | Verification: ${artifact.verificationStatus}`,
          italics: true,
          color: "666666",
          size: 18,
        }),
      ],
      spacing: { after: 240 },
    })
  );

  for (const b of blocks) {
    if (b.kind === "h1") {
      children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_1, spacing: { before: 220, after: 100 } }));
    } else if (b.kind === "h2") {
      children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_2, spacing: { before: 180, after: 80 } }));
    } else if (b.kind === "h3") {
      children.push(new Paragraph({ text: b.text, heading: HeadingLevel.HEADING_3, spacing: { before: 140, after: 60 } }));
    } else if (b.kind === "bullet") {
      children.push(new Paragraph({ text: b.text, bullet: { level: 0 } }));
    } else if (b.kind === "numbered" || b.kind === "quote") {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: b.text, italics: b.kind === "quote" })],
          spacing: { after: 80 },
        })
      );
    } else if (b.kind === "code") {
      children.push(
        new Paragraph({
          children: [new TextRun({ text: b.text, font: "Courier New", size: 18 })],
          spacing: { before: 100, after: 100 },
        })
      );
    } else if (b.kind === "table" && b.rows?.length) {
      children.push(
        new Table({
          width: { size: 100, type: WidthType.PERCENTAGE },
          rows: b.rows.map(
            (r, rIdx) =>
              new TableRow({
                children: r.map(
                  (cell) =>
                    new TableCell({
                      children: [
                        new Paragraph({
                          children: [new TextRun({ text: cell, bold: rIdx === 0 })],
                        }),
                      ],
                    })
                ),
              })
          ),
        })
      );
    } else {
      children.push(new Paragraph({ text: b.text, spacing: { after: 120 } }));
    }
  }

  if (artifact.sourceRefs.length > 0) {
    children.push(
      new Paragraph({ text: "References & Source Provenance", heading: HeadingLevel.HEADING_2, spacing: { before: 240, after: 100 } })
    );
    for (const ref of artifact.sourceRefs) {
      children.push(
        new Paragraph({
          text: `[${ref.kind}] ${ref.title ?? ref.refId}${ref.url ? ` (${ref.url})` : ""}`,
          bullet: { level: 0 },
        })
      );
    }
  }

  const doc = new Document({
    title: artifact.name,
    description: artifact.description,
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [new TextRun({ text: artifact.name, size: 16, color: "777777" })],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({ text: "Page ", size: 16 }),
                  new TextRun({ children: [PageNumber.CURRENT], size: 16 }),
                  new TextRun({ text: " of ", size: 16 }),
                  new TextRun({ children: [PageNumber.TOTAL_PAGES], size: 16 }),
                ],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  const buffer = await Packer.toBuffer(doc);
  return {
    buffer,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    extension: "docx",
    filename: `${safeSlug(artifact.name)}.docx`,
    warnings: [],
  };
}

export function exportArtifactToPdf(artifact: ArtifactRecord): ArtifactBinaryExport {
  const md = artifactToMarkdown(artifact);
  const warnings: string[] = [];
  const hasNonLatin1 = /[^\u0000-\u00FF]/.test(md + artifact.name);
  if (hasNonLatin1) {
    warnings.push(
      "Non-Latin1 Unicode glyphs detected; standard jsPDF Helvetica renders Latin-1 cleanly and replaces unsupported glyphs explicitly with '?'."
    );
  }
  const sanitizePdfStr = (s: string) => s.replace(/[^\u0000-\u00FF]/g, "?");

  const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  let y = 52;

  const ensureRoom = (needed: number) => {
    if (y + needed > pageHeight - 48) {
      pdf.addPage();
      y = 52;
    }
  };

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(18);
  const titleLines = pdf.splitTextToSize(sanitizePdfStr(artifact.name), maxWidth) as string[];
  pdf.text(titleLines, margin, y);
  y += titleLines.length * 22 + 6;

  pdf.setFont("helvetica", "italic");
  pdf.setFontSize(9);
  pdf.text(
    sanitizePdfStr(`v${artifact.currentVersion} | ${artifact.artifactType} | ${artifact.verificationStatus}`),
    margin,
    y
  );
  y += 20;

  if (hasNonLatin1) {
    pdf.text(
      "Note: Non-Latin1 characters outside Helvetica charset were flagged and substituted.",
      margin,
      y
    );
    y += 16;
  }

  for (const b of parseMarkdownBlocks(md)) {
    if (b.kind === "table" && b.rows && b.rows.length > 0) {
      const [head, ...body] = b.rows;
      autoTable(pdf, {
        startY: y,
        head: [head.map(sanitizePdfStr)],
        body: body.map((r) => r.map(sanitizePdfStr)),
        margin: { left: margin, right: margin },
      });
      const lastY = (pdf as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY;
      y = (lastY ?? y + 40) + 18;
      continue;
    }

    const fontSize = b.kind === "h1" ? 15 : b.kind === "h2" ? 13 : b.kind === "h3" ? 11.5 : 10.5;
    pdf.setFont("helvetica", b.kind.startsWith("h") ? "bold" : b.kind === "code" ? "normal" : "normal");
    pdf.setFontSize(fontSize);
    const prefix = b.kind === "bullet" ? "- " : "";
    const wrapped = pdf.splitTextToSize(sanitizePdfStr(`${prefix}${b.text}`), maxWidth) as string[];
    const blockH = wrapped.length * (fontSize * 1.35) + 6;
    ensureRoom(blockH);
    pdf.text(wrapped, margin, y);
    y += blockH;
  }

  if (artifact.sourceRefs.length > 0) {
    ensureRoom(40);
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(12);
    pdf.text("References", margin, y);
    y += 18;
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(9.5);
    for (const ref of artifact.sourceRefs) {
      const refLine = sanitizePdfStr(`[${ref.kind}] ${ref.title ?? ref.refId} ${ref.url ?? ""}`);
      const wrapped = pdf.splitTextToSize(refLine, maxWidth) as string[];
      ensureRoom(wrapped.length * 14);
      pdf.text(wrapped, margin, y);
      y += wrapped.length * 14;
    }
  }

  const pageCount = pdf.getNumberOfPages();
  for (let p = 1; p <= pageCount; p++) {
    pdf.setPage(p);
    pdf.setFontSize(8);
    pdf.setFont("helvetica", "normal");
    pdf.text(`${sanitizePdfStr(artifact.name)} - Page ${p} of ${pageCount}`, margin, pageHeight - 22);
  }

  const arrBuf = pdf.output("arraybuffer");
  return {
    buffer: Buffer.from(arrBuf),
    mimeType: "application/pdf",
    extension: "pdf",
    filename: `${safeSlug(artifact.name)}.pdf`,
    warnings,
  };
}

export async function exportWorkbookToXlsx(artifact: ArtifactRecord): Promise<ArtifactBinaryExport> {
  if (artifact.artifactType !== "SPREADSHEET" || !artifact.structuredData) {
    throw new ResearchError("XLSX export requires a SPREADSHEET workbook artifact", "invalid_request", {
      statusCode: 400,
    });
  }
  const workbookModel = evaluateWorkbookFormulas(artifact.structuredData as SpreadsheetWorkbookModel);
  const wb = new ExcelJS.Workbook();
  wb.creator = "ResAgent";
  wb.created = new Date();

  for (const sheetSpec of workbookModel.sheets) {
    const safeName = sheetSpec.name.replace(/[*?:\\/[\]]/g, "_").slice(0, 31) || "Sheet";
    const ws = wb.addWorksheet(safeName, {
      views: sheetSpec.freezeHeader ? [{ state: "frozen", ySplit: 1 }] : undefined,
    });

    ws.columns = sheetSpec.columns.map((c) => ({
      header: c.label,
      key: c.key,
      width: c.width ?? 18,
    }));

    ws.getRow(1).font = { bold: true };

    for (const rowObj of sheetSpec.rows) {
      const vals = sheetSpec.columns.map((c) => {
        const cell = rowObj[c.key];
        if (!cell) return "";
        if (cell.valueType === "formula" && cell.formula && !cell.isUntrustedImport) {
          return { formula: cell.formula.slice(1), result: cell.computed ?? undefined };
        }
        return cell.raw ?? "";
      });
      ws.addRow(vals);
    }
  }

  const ab = await wb.xlsx.writeBuffer();
  return {
    buffer: Buffer.from(ab),
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    extension: "xlsx",
    filename: `${safeSlug(artifact.name)}.xlsx`,
    warnings: [],
  };
}

export async function exportPresentationToPptx(artifact: ArtifactRecord): Promise<ArtifactBinaryExport> {
  if (artifact.artifactType !== "PRESENTATION" || !artifact.structuredData) {
    throw new ResearchError("PPTX export requires a PRESENTATION artifact", "invalid_request", {
      statusCode: 400,
    });
  }
  const pres = artifact.structuredData as PresentationContentModel;
  const pptx = new PptxGenJS();
  pptx.title = pres.title || artifact.name;
  pptx.author = "ResAgent";
  pptx.layout = pres.slideSize === "4:3" ? "LAYOUT_4x3" : "LAYOUT_16x9";

  const themes: Record<string, { bg: string; fg: string; accent: string }> = {
    slate: { bg: "0F172A", fg: "F8FAFC", accent: "38BDF8" },
    ivory: { bg: "FAF8F5", fg: "1E293B", accent: "2563EB" },
    cobalt: { bg: "0B1F3A", fg: "F1F5F9", accent: "60A5FA" },
    forest: { bg: "0D261C", fg: "ECFDF5", accent: "34D399" },
  };
  const palette = themes[pres.theme] ?? themes.slate;

  for (let idx = 0; idx < pres.slides.length; idx++) {
    const s = pres.slides[idx];
    const slide = pptx.addSlide();
    slide.background = { color: palette.bg };

    slide.addText(s.title || `Slide ${idx + 1}`, {
      x: 0.6,
      y: 0.4,
      w: 8.8,
      h: 0.7,
      fontSize: s.layout === "title" ? 30 : 22,
      bold: true,
      color: palette.fg,
    });

    if (s.subtitle) {
      slide.addText(s.subtitle, {
        x: 0.6,
        y: 1.15,
        w: 8.8,
        h: 0.5,
        fontSize: 14,
        color: palette.accent,
      });
    }

    if (s.bullets && s.bullets.length > 0) {
      slide.addText(
        s.bullets.map((b) => ({ text: b, options: { bullet: true } })),
        {
          x: 0.7,
          y: s.subtitle ? 1.8 : 1.35,
          w: 8.6,
          h: 3.4,
          fontSize: 15,
          color: palette.fg,
          valign: "top",
        }
      );
    }

    if (s.layout === "two_column") {
      if (s.leftColumn?.length) {
        slide.addText(
          s.leftColumn.map((b) => ({ text: b, options: { bullet: true } })),
          { x: 0.6, y: 1.4, w: 4.1, h: 3.4, fontSize: 13, color: palette.fg, valign: "top" }
        );
      }
      if (s.rightColumn?.length) {
        slide.addText(
          s.rightColumn.map((b) => ({ text: b, options: { bullet: true } })),
          { x: 5.1, y: 1.4, w: 4.1, h: 3.4, fontSize: 13, color: palette.fg, valign: "top" }
        );
      }
    }

    if (s.table && s.table.headers.length > 0) {
      const tableRows = [
        s.table.headers.map((h) => ({ text: h, options: { bold: true, color: palette.fg } })),
        ...s.table.rows.map((r) => r.map((c) => ({ text: String(c), options: { color: palette.fg } }))),
      ];
      slide.addTable(tableRows, {
        x: 0.6,
        y: 1.4,
        w: 8.6,
        border: { type: "solid", pt: 0.5, color: palette.accent },
      });
    }

    if (s.chart && s.chart.series.length > 0) {
      const chartType =
        s.chart.chartType === "pie" || s.chart.chartType === "donut"
          ? pptx.ChartType.pie
          : s.chart.chartType === "line"
            ? pptx.ChartType.line
            : pptx.ChartType.bar;
      slide.addChart(
        chartType,
        s.chart.series.map((ser) => ({
          name: ser.name,
          labels: s.chart!.labels,
          values: ser.values,
        })),
        { x: 0.8, y: 1.4, w: 8.2, h: 3.6, showLegend: true }
      );
    }

    if (s.notes) {
      slide.addNotes(s.notes);
    }
    slide.addText(`${idx + 1} / ${pres.slides.length}`, {
      x: 8.4,
      y: 5.15,
      w: 1.2,
      h: 0.3,
      fontSize: 9,
      align: "right",
      color: palette.accent,
    });
  }

  const out = (await pptx.write({ outputType: "nodebuffer" })) as Buffer;
  return {
    buffer: Buffer.isBuffer(out) ? out : Buffer.from(out),
    mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    extension: "pptx",
    filename: `${safeSlug(artifact.name)}.pptx`,
    warnings: [],
  };
}

export async function exportArtifactBinary(
  artifact: ArtifactRecord,
  format: ArtifactExportFormat
): Promise<ArtifactBinaryExport> {
  if (format === "docx") return exportArtifactToDocx(artifact);
  if (format === "pdf") return exportArtifactToPdf(artifact);
  if (format === "xlsx") return exportWorkbookToXlsx(artifact);
  if (format === "pptx") return exportPresentationToPptx(artifact);

  if (format === "csv") {
    if (artifact.artifactType === "SPREADSHEET" && artifact.structuredData) {
      const csv = exportWorkbookToCsv(artifact.structuredData as SpreadsheetWorkbookModel);
      return {
        buffer: Buffer.from(csv, "utf8"),
        mimeType: "text/csv; charset=utf-8",
        extension: "csv",
        filename: `${safeSlug(artifact.name)}.csv`,
        warnings: [],
      };
    }
    throw new ResearchError("CSV export requires SPREADSHEET artifact", "invalid_request", { statusCode: 400 });
  }

  if (format === "svg") {
    if (artifact.artifactType === "CHART" && artifact.structuredData) {
      const svg = renderChartSvg(artifact.structuredData as ChartSpecModel);
      return {
        buffer: Buffer.from(svg, "utf8"),
        mimeType: "image/svg+xml; charset=utf-8",
        extension: "svg",
        filename: `${safeSlug(artifact.name)}.svg`,
        warnings: [],
      };
    }
    throw new ResearchError("SVG export requires CHART artifact", "invalid_request", { statusCode: 400 });
  }

  if (format === "json") {
    return {
      buffer: Buffer.from(
        JSON.stringify(
          {
            id: artifact.id,
            name: artifact.name,
            artifactType: artifact.artifactType,
            version: artifact.currentVersion,
            verificationStatus: artifact.verificationStatus,
            sourceRefs: artifact.sourceRefs,
            contentText: artifact.contentText,
            structuredData: artifact.structuredData,
          },
          null,
          2
        ),
        "utf8"
      ),
      mimeType: "application/json; charset=utf-8",
      extension: "json",
      filename: `${safeSlug(artifact.name)}.json`,
      warnings: [],
    };
  }

  const md = sanitizeMarkdown(artifactToMarkdown(artifact));
  if (format === "html") {
    const body = parseMarkdownBlocks(md)
      .map((b) => {
        if (b.kind === "h1") return `<h1>${escapeHtml(b.text)}</h1>`;
        if (b.kind === "h2") return `<h2>${escapeHtml(b.text)}</h2>`;
        if (b.kind === "h3") return `<h3>${escapeHtml(b.text)}</h3>`;
        if (b.kind === "code") return `<pre><code>${escapeHtml(b.text)}</code></pre>`;
        if (b.kind === "bullet") return `<li>${escapeHtml(b.text)}</li>`;
        return `<p>${escapeHtml(b.text)}</p>`;
      })
      .join("\n");
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>${escapeHtml(artifact.name)}</title></head><body>${body}</body></html>`;
    return {
      buffer: Buffer.from(html, "utf8"),
      mimeType: "text/html; charset=utf-8",
      extension: "html",
      filename: `${safeSlug(artifact.name)}.html`,
      warnings: [],
    };
  }

  if (format === "txt") {
    const plain = md.replace(/[#`*_>]/g, "");
    return {
      buffer: Buffer.from(plain, "utf8"),
      mimeType: "text/plain; charset=utf-8",
      extension: "txt",
      filename: `${safeSlug(artifact.name)}.txt`,
      warnings: [],
    };
  }

  return {
    buffer: Buffer.from(md, "utf8"),
    mimeType: "text/markdown; charset=utf-8",
    extension: "md",
    filename: `${safeSlug(artifact.name)}.md`,
    warnings: [],
  };
}
