import { NextResponse } from "next/server";
import type { SpreadsheetWorkbookModel } from "@/lib/core/artifacts";
import { ArtifactUpdateSchema } from "@/lib/core/validation";
import { resolveActorExecutionApiKeys } from "@/lib/engine/api/actor-keys";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ArtifactGenerator, buildSandboxedHtmlPreview } from "@/lib/engine/artifacts/generator";
import { SqliteArtifactRepository } from "@/lib/engine/artifacts/repository";
import { evaluateWorkbookFormulas } from "@/lib/engine/artifacts/spreadsheet";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: Promise<{ artifactId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:read");
    const { artifactId } = await context.params;
    const url = new URL(req.url);
    const diffFrom = Number(url.searchParams.get("diffFrom") ?? 0);
    const diffTo = Number(url.searchParams.get("diffTo") ?? 0);

    const repo = new SqliteArtifactRepository();
    const artifact = repo.requireArtifact(actor, artifactId);
    const versions = repo.listVersions(actor, artifactId);
    const preview =
      artifact.artifactType === "HTML" && artifact.contentText
        ? buildSandboxedHtmlPreview(artifact.contentText)
        : undefined;
    const diff =
      diffFrom > 0 && diffTo > 0
        ? repo.diffVersions(actor, artifactId, diffFrom, diffTo)
        : undefined;

    const res = NextResponse.json({ artifact, versions, preview, diff });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ artifactId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");
    const { artifactId } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = ArtifactUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid artifact update payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const d = parsed.data;
    const repo = new SqliteArtifactRepository();

    if (d.action === "restore_version") {
      if (!d.version) {
        throw new ResearchError("version is required for restore_version", "invalid_request", {
          statusCode: 400,
        });
      }
      const artifact = repo.restoreVersion(actor, artifactId, d.version);
      const res = NextResponse.json({ artifact, versions: repo.listVersions(actor, artifactId) });
      attachSessionCookie(res, access);
      return res;
    }

    if (d.action === "duplicate") {
      const artifact = repo.duplicateArtifact(actor, artifactId, d.name);
      const res = NextResponse.json({ artifact }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    if (d.action === "ai_edit") {
      if (!d.aiEditInstruction) {
        throw new ResearchError("aiEditInstruction is required for ai_edit", "invalid_request", {
          statusCode: 400,
        });
      }
      const artifact = await new ArtifactGenerator().aiReviseArtifact(actor, {
        artifactId,
        instruction: d.aiEditInstruction,
        selectedSnippet: d.selectedSnippet,
        operation: d.editOperation,
        apiKeys: resolveActorExecutionApiKeys(actor),
        allowPaidModel: d.allowPaidModel,
        signal: req.signal,
      });
      const res = NextResponse.json({ artifact, versions: repo.listVersions(actor, artifactId) });
      attachSessionCookie(res, access);
      return res;
    }

    const existing = repo.requireArtifact(actor, artifactId);
    let nextStructured = d.structuredData;
    if (existing.artifactType === "SPREADSHEET" && nextStructured) {
      nextStructured = evaluateWorkbookFormulas(nextStructured as SpreadsheetWorkbookModel);
    }

    const artifact = repo.updateArtifact(actor, artifactId, {
      name: d.name,
      description: d.description,
      folderId: d.folderId,
      projectId: d.projectId,
      contentText: d.contentText,
      structuredData: nextStructured,
      changeSummary: d.changeSummary,
      tags: d.tags,
      favorite: d.favorite,
      pinned: d.pinned,
      status: d.status,
      authorKind: "user",
    });

    const res = NextResponse.json({ artifact, versions: repo.listVersions(actor, artifactId) });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(req: Request, context: { params: Promise<{ artifactId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");
    const { artifactId } = await context.params;

    const deleted = new SqliteArtifactRepository().deleteArtifact(actor, artifactId);
    if (!deleted) {
      throw new ResearchError("Artifact not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ deleted: true, artifactId });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
