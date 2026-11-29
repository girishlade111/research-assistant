import { NextResponse } from "next/server";
import { ProjectFileAttachSchema, ProjectFilePatchSchema } from "@/lib/core/validation";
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
    const url = new URL(req.url);
    const folderId = url.searchParams.get("folderId")?.trim() || undefined;
    const modality = url.searchParams.get("modality")?.trim() || undefined;
    const search = url.searchParams.get("search")?.trim() || undefined;

    const files = getProjectResourceRepository().listProjectFiles(actor, projectId, {
      folderId,
      modality,
      search,
    });
    const res = NextResponse.json({ success: true, files });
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
    const parsed = ProjectFileAttachSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid project file attachment payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const file = getProjectResourceRepository().attachFileToProject(
      actor,
      projectId,
      parsed.data
    );
    const res = NextResponse.json({ success: true, file }, { status: 201 });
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
    const body = (await req.json().catch(() => null)) as { id?: string } | null;
    const fileRefId = body?.id;
    if (!fileRefId || typeof fileRefId !== "string") {
      throw new ResearchError("File reference id is required", "invalid_request", { statusCode: 400 });
    }
    const { id: _ignored, ...rest } = body;
    void _ignored;
    const parsed = ProjectFilePatchSchema.safeParse(rest);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid file update",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const file = getProjectResourceRepository().updateProjectFileRef(
      actor,
      projectId,
      fileRefId,
      parsed.data
    );
    if (!file) {
      throw new ResearchError("Project file reference not found", "invalid_request", {
        statusCode: 404,
      });
    }
    const res = NextResponse.json({ success: true, file });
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
    const url = new URL(req.url);
    const fileId = url.searchParams.get("fileId");
    const purgeBlob = url.searchParams.get("purge") === "true";
    if (!fileId) {
      throw new ResearchError("fileId query parameter required", "invalid_request", { statusCode: 400 });
    }

    const outcome = getProjectResourceRepository().removeProjectFileRef(
      actor,
      projectId,
      fileId,
      purgeBlob
    );
    const res = NextResponse.json({ success: true, ...outcome });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
