import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { exportArtifactBinary, type ArtifactExportFormat } from "@/lib/engine/artifacts/exporters";
import { SqliteArtifactRepository } from "@/lib/engine/artifacts/repository";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_FORMATS = new Set<ArtifactExportFormat>([
  "docx",
  "pdf",
  "markdown",
  "html",
  "txt",
  "xlsx",
  "csv",
  "pptx",
  "json",
  "svg",
]);

export async function GET(req: Request, context: { params: Promise<{ artifactId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_read");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:read");
    const { artifactId } = await context.params;
    const url = new URL(req.url);
    const fmt = (url.searchParams.get("format") || "markdown").toLowerCase() as ArtifactExportFormat;

    if (!ALLOWED_FORMATS.has(fmt)) {
      throw new ResearchError(`Unsupported export format "${fmt}"`, "invalid_request", {
        statusCode: 400,
      });
    }

    const repo = new SqliteArtifactRepository();
    const artifact = repo.requireArtifact(actor, artifactId);
    const exported = await exportArtifactBinary(artifact, fmt);

    const res = new NextResponse(new Uint8Array(exported.buffer), {
      status: 200,
      headers: {
        "Content-Type": exported.mimeType,
        "Content-Disposition": `attachment; filename="${exported.filename}"`,
        "X-Export-Warnings": JSON.stringify(exported.warnings),
      },
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
