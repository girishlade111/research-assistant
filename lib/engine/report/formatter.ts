import type { CitationFormatStyle } from "../../core/research";
import type { ApiKeys, Evidence, ResearchClaim, ResearchSource } from "../types";
import { getEngineEnvConfig, resolveStageModelChain } from "../config";
import { generateAIResponse } from "../providers";
import { validateAndNormalizeReportCitations } from "../verify/citations";

function extractYear(publishedAt?: string): string | null {
  if (!publishedAt) return null;
  const match = publishedAt.match(/\b(19|20)\d{2}\b/);
  return match ? match[0] : null;
}

/**
 * Formats a single source citation in the requested style using ONLY verified
 * metadata present on the source record. Missing authors/dates are never fabricated.
 */
export function formatCitation(
  source: ResearchSource,
  style: CitationFormatStyle,
  index: number
): string {
  const num = index + 1;
  const author = source.author?.trim() || source.domain?.trim() || "Unspecified source";
  const title = source.title?.trim() || source.url;
  const year = extractYear(source.publishedAt);
  const accessDate = source.fetchedAt ? source.fetchedAt.slice(0, 10) : undefined;
  const hasHttpUrl = source.url.startsWith("http://") || source.url.startsWith("https://");

  switch (style) {
    case "apa": {
      const datePart = year ? `(${year}).` : "(n.d.).";
      const urlPart = hasHttpUrl ? ` ${source.url}` : "";
      const sitePart = source.domain && source.domain !== author ? ` *${source.domain}*.` : "";
      return `${author} ${datePart} *${title}*.${sitePart}${urlPart}`;
    }
    case "mla": {
      const container = source.domain ? ` *${source.domain}*,` : "";
      const datePart = source.publishedAt ? ` ${source.publishedAt.slice(0, 10)},` : "";
      const urlPart = hasHttpUrl ? ` ${source.url}.` : ".";
      const accessedPart = accessDate ? ` Accessed ${accessDate}.` : "";
      return `${author}. "${title}."${container}${datePart}${urlPart}${accessedPart}`;
    }
    case "chicago": {
      const datePart = source.publishedAt ? ` ${source.publishedAt.slice(0, 10)}.` : "";
      const accessedPart = accessDate ? ` Accessed ${accessDate}.` : "";
      const urlPart = hasHttpUrl ? ` ${source.url}.` : "";
      return `${num}. ${author}. "${title}." ${source.domain || ""}.${datePart}${accessedPart}${urlPart}`;
    }
    case "ieee": {
      const datePart = year ? `, ${year}` : "";
      const accessedPart = accessDate ? ` (accessed ${accessDate})` : "";
      const urlPart = hasHttpUrl ? `. [Online]. Available: ${source.url}` : "";
      return `[${num}] ${author}, "${title}," *${source.domain || "Web"}*${datePart}${urlPart}${accessedPart}.`;
    }
    case "numbered":
    default: {
      const meta: string[] = [];
      if (source.domain) meta.push(source.domain);
      if (source.publishedAt) meta.push(`published ${source.publishedAt.slice(0, 10)}`);
      if (accessDate) meta.push(`retrieved ${accessDate}`);
      if (source.credibilityLabel) meta.push(source.credibilityLabel.replace(/_/g, " "));
      const metaStr = meta.length > 0 ? ` — *${meta.join(", ")}*` : "";
      return hasHttpUrl
        ? `${num}. [${title}](${source.url})${metaStr}`
        : `${num}. ${title}${metaStr}`;
    }
  }
}

export function buildFormattedBibliography(
  sources: ResearchSource[],
  style: CitationFormatStyle = "numbered"
): string {
  if (sources.length === 0) return "";
  const heading =
    style === "apa" || style === "mla" || style === "ieee"
      ? "## References"
      : style === "chicago"
        ? "## Bibliography"
        : "## Verified Sources";

  const lines = [heading, ""];
  sources.forEach((src, idx) => {
    lines.push(formatCitation(src, style, idx));
  });
  return lines.join("\n");
}

export function applyCitationStyleToMarkdown(
  markdown: string,
  sources: ResearchSource[],
  style: CitationFormatStyle
): string {
  const bibHeadingPattern = /\n##\s+(?:Verified Sources|References|Bibliography)\b[\s\S]*$/i;
  const body = markdown.replace(bibHeadingPattern, "").trimEnd();
  const bibliography = buildFormattedBibliography(sources, style);
  return [body, bibliography].filter(Boolean).join("\n\n");
}

export async function regenerateReportSection(params: {
  currentMarkdown: string;
  sectionHeading: string;
  instruction?: string;
  sources: ResearchSource[];
  evidence: Evidence[];
  claims: ResearchClaim[];
  selectedModel?: string;
  apiKeys?: ApiKeys;
}): Promise<{
  markdown: string;
  citationValidation: ReturnType<typeof validateAndNormalizeReportCitations>["validation"];
}> {
  const escapedHeading = params.sectionHeading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sectionRegex = new RegExp(
    `(^#{1,3}\\s+${escapedHeading}\\s*$)([\\s\\S]*?)(?=\\n#{1,3}\\s+|$)`,
    "im"
  );

  const evidenceContext = params.evidence
    .slice(0, 24)
    .map((ev) => {
      const idx = params.sources.findIndex((s) => s.id === ev.sourceId);
      const cite = idx >= 0 ? `[${idx + 1}]` : "";
      return `- ${ev.claimText} ${cite} ("${ev.exactQuote.slice(0, 180)}")`;
    })
    .join("\n");

  let newBody = "";
  if (params.apiKeys && Object.values(params.apiKeys).some(Boolean)) {
    try {
      const env = getEngineEnvConfig();
      const { primary } = resolveStageModelChain(
        "synthesis",
        params.selectedModel || "auto",
        "research",
        params.apiKeys,
        env.allowPaidModelFallback
      );
      const response = await generateAIResponse({
        model: primary.id,
        provider: primary.provider,
        stream: false,
        apiKeys: params.apiKeys,
        temperature: 0.2,
        maxTokens: 1600,
        messages: [
          {
            role: "system",
            content:
              "You are rewriting ONLY one section of a verified research report. Cite ONLY valid [N] indices provided below. Never invent facts or citations.",
          },
          {
            role: "user",
            content: [
              `Target Section: ## ${params.sectionHeading}`,
              params.instruction ? `Operator instruction: ${params.instruction}` : "",
              "",
              "Verified evidence pool:",
              evidenceContext || "No extracted evidence.",
              "",
              "Write concise, well-cited markdown prose for this section (without repeating the heading).",
            ]
              .filter(Boolean)
              .join("\n"),
          },
        ],
      });
      newBody = response.content.trim();
    } catch {
      newBody = "";
    }
  }

  if (!newBody) {
    const bulletSummary = params.evidence
      .slice(0, 8)
      .map((ev) => {
        const idx = params.sources.findIndex((s) => s.id === ev.sourceId);
        const cite = idx >= 0 ? ` [${idx + 1}]` : "";
        return `- ${ev.claimText}${cite}`;
      })
      .join("\n");

    newBody = bulletSummary
      ? `Updated synthesis for **${params.sectionHeading}**${
          params.instruction ? ` (${params.instruction})` : ""
        }:\n\n${bulletSummary}`
      : `No additional verified evidence was available to expand **${params.sectionHeading}**.`;
  }

  const replaced = sectionRegex.test(params.currentMarkdown)
    ? params.currentMarkdown.replace(sectionRegex, `$1\n\n${newBody}\n\n`)
    : `${params.currentMarkdown.trimEnd()}\n\n## ${params.sectionHeading}\n\n${newBody}\n`;

  const validated = validateAndNormalizeReportCitations({
    reportMarkdown: replaced,
    sources: params.sources,
    claims: params.claims,
    evidence: params.evidence,
  });

  return {
    markdown: validated.normalizedMarkdown,
    citationValidation: validated.validation,
  };
}
