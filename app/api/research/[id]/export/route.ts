import { NextResponse } from "next/server";
import { CITATION_FORMAT_STYLES, type CitationFormatStyle } from "@/lib/core/research";
import { getResearchWorkspaceRepository } from "@/lib/engine/research/workspace-repository";
import { exportResearchBundle, type ResearchExportFormat } from "@/lib/engine/report/exports";
import { attachSessionCookie } from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import { errorJsonResponse, requireAuthorizedRun } from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_EXPORT_FORMATS = new Set<ResearchExportFormat>([
  "markdown",
  "html",
  "json",
  "csv_sources",
  "csv_evidence",
  "csv_claims",
  "bibtex",
  "ris",
]);

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { access } = requireAuthorizedRun(req, id);
    const url = new URL(req.url);
    const formatParam = (url.searchParams.get("format") || "markdown") as ResearchExportFormat;
    if (!ALLOWED_EXPORT_FORMATS.has(formatParam)) {
      throw new ResearchError(`Unsupported export format: ${formatParam}`, "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const rawCitation = url.searchParams.get("citationStyle") || "numbered";
    const citationStyle = CITATION_FORMAT_STYLES.includes(rawCitation as CitationFormatStyle)
      ? (rawCitation as CitationFormatStyle)
      : "numbered";

    const snapshot = getResearchWorkspaceRepository().getWorkspaceSnapshot(id, access.sessionId);
    if (!snapshot) {
      throw new ResearchError("Research workspace not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const artifact = exportResearchBundle(snapshot, formatParam, citationStyle);
    const response = new NextResponse(artifact.content, {
      status: 200,
      headers: {
        "Content-Type": artifact.mimeType,
        "Content-Disposition": `attachment; filename="${artifact.filename}"`,
      },
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
