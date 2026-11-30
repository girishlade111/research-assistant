import { NextResponse } from "next/server";
import type { ArtifactType } from "@/lib/core/artifacts";
import { ArtifactCreateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteArtifactRepository } from "@/lib/engine/artifacts/repository";
import { evaluateWorkbookFormulas } from "@/lib/engine/artifacts/spreadsheet";
import type { SpreadsheetWorkbookModel } from "@/lib/core/artifacts";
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

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:read");
    const url = new URL(req.url);
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const workspaceId = url.searchParams.get("workspaceId") ?? undefined;
    const artifactType = (url.searchParams.get("artifactType") as ArtifactType | null) ?? undefined;
    const search = url.searchParams.get("search") ?? undefined;
    const favoriteOnly = url.searchParams.get("favoriteOnly") === "true";

    const repo = new SqliteArtifactRepository();
    const artifacts = repo.listArtifacts(actor, {
      projectId,
      workspaceId,
      artifactType,
      search,
      favoriteOnly,
    });
    const templates = repo.listTemplates(actor, artifactType);

    const res = NextResponse.json({ artifacts, templates });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");

    const body = await req.json().catch(() => null);
    const parsed = ArtifactCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid artifact payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const d = parsed.data;
    const repo = new SqliteArtifactRepository();
    let structuredData = d.structuredData;
    let verificationStatus = undefined;

    if (d.templateId && !structuredData && !d.contentText) {
      const tpl = repo.listTemplates(actor, d.artifactType).find((t) => t.id === d.templateId);
      if (tpl) {
        structuredData = tpl.defaultContent;
      }
    }

    if (d.artifactType === "SPREADSHEET" && structuredData) {
      structuredData = evaluateWorkbookFormulas(structuredData as SpreadsheetWorkbookModel);
      verificationStatus = "DETERMINISTIC_COMPUTED" as const;
    }

    const artifact = repo.createArtifact(actor, {
      workspaceId: d.workspaceId,
      projectId: d.projectId,
      folderId: d.folderId,
      conversationId: d.conversationId,
      researchId: d.researchId,
      name: d.name,
      description: d.description,
      artifactType: d.artifactType,
      contentFormat: d.contentFormat,
      contentText: d.contentText,
      structuredData,
      creationMethod: d.creationMethod,
      sourceRefs: d.sourceRefs,
      verificationStatus,
      tags: d.tags,
      authorKind: "user",
      changeSummary: "Initial artifact created",
    });

    const res = NextResponse.json({ artifact }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
