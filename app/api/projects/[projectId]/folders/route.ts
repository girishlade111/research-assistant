import { NextResponse } from "next/server";
import { ProjectFolderCreateSchema, ProjectFolderUpdateSchema } from "@/lib/core/validation";
import { getProjectResourceRepository } from "@/lib/engine/projects/resources";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const folders = getProjectResourceRepository().listFolders(actor, projectId);
    const res = NextResponse.json({ success: true, folders });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = ProjectFolderCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid folder payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const folder = getProjectResourceRepository().createFolder(actor, projectId, parsed.data);
    const res = NextResponse.json({ success: true, folder }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const body = await req.json().catch(() => null) as { id?: string } | null;
    const folderId = body?.id;
    if (!folderId || typeof folderId !== "string") {
      throw new ResearchError("Folder id is required", "invalid_request", { statusCode: 400 });
    }
    const { id: _ignored, ...rest } = body;
    void _ignored;
    const parsed = ProjectFolderUpdateSchema.safeParse(rest);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid folder update",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const folder = getProjectResourceRepository().updateFolder(
      actor,
      projectId,
      folderId,
      parsed.data
    );
    const res = NextResponse.json({ success: true, folder });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const folderId = new URL(req.url).searchParams.get("folderId");
    if (!folderId) {
      throw new ResearchError("folderId query parameter required", "invalid_request", { statusCode: 400 });
    }
    const deleted = getProjectResourceRepository().deleteFolder(actor, projectId, folderId);
    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
