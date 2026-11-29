import type { CitationFormatStyle } from "../../core/research";
import type { ResearchWorkspaceSnapshot } from "../research/workspace-repository";
import { applyCitationStyleToMarkdown } from "./formatter";

export type ResearchExportFormat =
  | "markdown"
  | "html"
  | "json"
  | "csv_sources"
  | "csv_evidence"
  | "csv_claims"
  | "bibtex"
  | "ris";

export interface ExportArtifact {
  content: string;
  mimeType: string;
  extension: string;
  filename: string;
}

const FORMULA_PREFIX_REGEX = /^[\s\t\r]*[=+\-@]/;

/**
 * Prevents CSV / Excel / Sheets formula injection (CWE-1236) by prefixing
 * potentially dangerous leading formula characters with a single quote.
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const normalized = raw.replace(/\r?\n/g, " ");
  const escapedFormula = FORMULA_PREFIX_REGEX.test(normalized)
    ? `'${normalized}`
    : normalized;
  return `"${escapedFormula.replace(/"/g, '""')}"`;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderSafeMarkdownParagraphsToHtml(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("### ")) {
      out.push(`<h3>${escapeHtml(trimmed.slice(4))}</h3>`);
    } else if (trimmed.startsWith("## ")) {
      out.push(`<h2>${escapeHtml(trimmed.slice(3))}</h2>`);
    } else if (trimmed.startsWith("# ")) {
      out.push(`<h1>${escapeHtml(trimmed.slice(2))}</h1>`);
    } else if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      out.push(`<li>${escapeHtml(trimmed.slice(2))}</li>`);
    } else if (/^\d+\.\s+/.test(trimmed)) {
      out.push(`<li>${escapeHtml(trimmed)}</li>`);
    } else if (trimmed.startsWith("> ")) {
      out.push(`<blockquote>${escapeHtml(trimmed.slice(2))}</blockquote>`);
    } else {
      out.push(`<p>${escapeHtml(trimmed)}</p>`);
    }
  }
  return out.join("\n");
}

function slugifyFilePart(title: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "research-export"
  );
}

export function exportResearchBundle(
  snapshot: ResearchWorkspaceSnapshot,
  format: ResearchExportFormat,
  citationStyle: CitationFormatStyle = "numbered"
): ExportArtifact {
  const slug = slugifyFilePart(snapshot.run.title || snapshot.run.query);
  const latestVersion = snapshot.reportVersions[0];
  const baseMarkdown =
    latestVersion?.markdown || snapshot.report?.overview || `# ${snapshot.run.query}\n`;
  const styledMarkdown = applyCitationStyleToMarkdown(
    baseMarkdown,
    snapshot.sources,
    citationStyle
  );

  switch (format) {
    case "markdown": {
      const reviewBanner = latestVersion?.needsReview
        ? `> NOTICE: This report version has unverified or edited sections (needs review).\n\n`
        : "";
      return {
        content: `${reviewBanner}${styledMarkdown}`,
        mimeType: "text/markdown; charset=utf-8",
        extension: "md",
        filename: `${slug}.md`,
      };
    }

    case "html": {
      const safeTitle = escapeHtml(snapshot.run.title || snapshot.run.query);
      const reviewNotice = latestVersion?.needsReview
        ? `<div class="notice">Notice: Report contains edited or unverified claims pending re-verification.</div>`
        : "";
      const bodyHtml = renderSafeMarkdownParagraphsToHtml(styledMarkdown);
      const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; max-width: 820px; margin: 2rem auto; padding: 0 1.25rem; color: #18181b; }
  h1, h2, h3 { line-height: 1.25; margin-top: 1.5em; }
  blockquote { border-left: 3px solid #d4d4d8; margin: 1rem 0; padding: 0.25rem 1rem; color: #3f3f46; }
  .meta { font-size: 0.875rem; color: #52525b; border-bottom: 1px solid #e4e4e7; padding-bottom: 0.75rem; margin-bottom: 1.5rem; }
  .notice { padding: 0.75rem 1rem; border: 1px solid #d97706; border-radius: 6px; margin-bottom: 1rem; font-size: 0.875rem; }
  @media print { body { margin: 0; max-width: none; } }
</style>
</head>
<body>
  <div class="meta">
    <strong>${safeTitle}</strong><br />
    Status: ${escapeHtml(snapshot.run.state)} | Preset: ${escapeHtml(snapshot.run.preset || "deep")} | Sources: ${snapshot.sources.length} | Generated: ${escapeHtml(snapshot.run.updatedAt)}
  </div>
  ${reviewNotice}
  ${bodyHtml}
</body>
</html>`;
      return {
        content: html,
        mimeType: "text/html; charset=utf-8",
        extension: "html",
        filename: `${slug}.html`,
      };
    }

    case "csv_sources": {
      const headers = [
        "CitationKey",
        "Title",
        "Domain",
        "URL",
        "Type",
        "Credibility",
        "PublishedAt",
        "FetchedAt",
        "InclusionState",
        "Note",
      ];
      const rows = snapshot.sources.map((s) =>
        [
          sanitizeCsvCell(s.citationKey ?? ""),
          sanitizeCsvCell(s.title),
          sanitizeCsvCell(s.domain),
          sanitizeCsvCell(s.url),
          sanitizeCsvCell(s.sourceType ?? ""),
          sanitizeCsvCell(s.credibilityLabel ?? ""),
          sanitizeCsvCell(s.publishedAt ?? ""),
          sanitizeCsvCell(s.fetchedAt ?? ""),
          sanitizeCsvCell(s.inclusionState),
          sanitizeCsvCell(s.note ?? ""),
        ].join(",")
      );
      return {
        content: [headers.map(sanitizeCsvCell).join(","), ...rows].join("\n"),
        mimeType: "text/csv; charset=utf-8",
        extension: "csv",
        filename: `${slug}-sources.csv`,
      };
    }

    case "csv_evidence": {
      const headers = [
        "EvidenceID",
        "SourceID",
        "QuestionID",
        "ClaimText",
        "ExactQuote",
        "QuoteVerified",
        "OriginKind",
        "Note",
      ];
      const rows = snapshot.evidence.map((e) =>
        [
          sanitizeCsvCell(e.id),
          sanitizeCsvCell(e.sourceId),
          sanitizeCsvCell(e.researchQuestionId),
          sanitizeCsvCell(e.claimText),
          sanitizeCsvCell(e.exactQuote),
          sanitizeCsvCell(e.quoteVerified ? "true" : "false"),
          sanitizeCsvCell(e.originKind),
          sanitizeCsvCell(e.note ?? ""),
        ].join(",")
      );
      return {
        content: [headers.map(sanitizeCsvCell).join(","), ...rows].join("\n"),
        mimeType: "text/csv; charset=utf-8",
        extension: "csv",
        filename: `${slug}-evidence.csv`,
      };
    }

    case "csv_claims": {
      const headers = [
        "ClaimID",
        "QuestionID",
        "ClaimText",
        "VerificationStatus",
        "IndependentSourceCount",
        "Contested",
        "NeedsReview",
        "Reason",
      ];
      const rows = snapshot.claims.map((c) =>
        [
          sanitizeCsvCell(c.id),
          sanitizeCsvCell(c.researchQuestionId),
          sanitizeCsvCell(c.text),
          sanitizeCsvCell(c.verificationStatus),
          sanitizeCsvCell(c.independentSourceCount),
          sanitizeCsvCell(c.contested ? "true" : "false"),
          sanitizeCsvCell(c.needsReview ? "true" : "false"),
          sanitizeCsvCell(c.verificationReason ?? ""),
        ].join(",")
      );
      return {
        content: [headers.map(sanitizeCsvCell).join(","), ...rows].join("\n"),
        mimeType: "text/csv; charset=utf-8",
        extension: "csv",
        filename: `${slug}-claims.csv`,
      };
    }

    case "bibtex": {
      const entries = snapshot.sources.map((s, idx) => {
        const key = `${slug.replace(/-/g, "_").slice(0, 20)}_ref${idx + 1}`;
        const yearMatch = s.publishedAt?.match(/\b(19|20)\d{2}\b/);
        const fields = [
          `  title = {${s.title.replace(/[{}]/g, "")}}`,
          s.author ? `  author = {${s.author.replace(/[{}]/g, "")}}` : null,
          yearMatch ? `  year = {${yearMatch[0]}}` : null,
          `  howpublished = {\\url{${s.url}}}`,
          s.fetchedAt ? `  urldate = {${s.fetchedAt.slice(0, 10)}}` : null,
        ].filter(Boolean);
        return `@misc{${key},\n${fields.join(",\n")}\n}`;
      });
      return {
        content: entries.join("\n\n"),
        mimeType: "application/x-bibtex; charset=utf-8",
        extension: "bib",
        filename: `${slug}.bib`,
      };
    }

    case "ris": {
      const entries = snapshot.sources.map((s) => {
        const yearMatch = s.publishedAt?.match(/\b(19|20)\d{2}\b/);
        const lines = [
          s.sourceType === "academic" ? "TY  - JOUR" : "TY  - ELEC",
          `TI  - ${s.title.replace(/[\r\n]+/g, " ")}`,
          s.author ? `AU  - ${s.author.replace(/[\r\n]+/g, " ")}` : null,
          yearMatch ? `PY  - ${yearMatch[0]}` : null,
          `UR  - ${s.url}`,
          s.fetchedAt ? `Y2  - ${s.fetchedAt.slice(0, 10)}` : null,
          "ER  - ",
        ].filter(Boolean);
        return lines.join("\n");
      });
      return {
        content: entries.join("\n\n"),
        mimeType: "application/x-research-info-systems; charset=utf-8",
        extension: "ris",
        filename: `${slug}.ris`,
      };
    }

    case "json":
    default: {
      return {
        content: JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            citationStyle,
            run: snapshot.run,
            plan: snapshot.plan,
            planDraft: snapshot.planDraft,
            tasks: snapshot.tasks,
            sources: snapshot.sources,
            evidence: snapshot.evidence,
            claims: snapshot.claims,
            contradictions: snapshot.contradictions,
            knowledgeGaps: snapshot.knowledgeGaps,
            annotations: snapshot.annotations,
            reportVersions: snapshot.reportVersions,
            budgetUsage: snapshot.budgetUsage,
          },
          null,
          2
        ),
        mimeType: "application/json; charset=utf-8",
        extension: "json",
        filename: `${slug}.json`,
      };
    }
  }
}
