import { NextResponse } from "next/server";
import { ProjectSourceCreateSchema, ProjectSourceUpdateSchema } from "@/lib/core/validation";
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
    const sourceType = url.searchParams.get("sourceType")?.trim() || undefined;
    const search = url.searchParams.get("search")?.trim() || undefined;

    const sources = getProjectResourceRepository().listSavedSources(actor, projectId, {
      folderId,
      sourceType,
      search,
    });
    const res = NextResponse.json({ success: true, sources });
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
    const parsed = ProjectSourceCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid saved source payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const source = await getProjectResourceRepository().saveSource(
      actor,
      projectId,
      parsed.data
    );
    const res = NextResponse.json({ success: true, source }, { status: 201 });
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
    const sourceId = body?.id;
    if (!sourceId || typeof sourceId !== "string") {
      throw new ResearchError("Source id is required", "invalid_request", { statusCode: 400 });
    }
    const { id: _ignored, ...rest } = body;
    void _ignored;
    const parsed = ProjectSourceUpdateSchema.safeParse(rest);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid source update",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const source = getProjectResourceRepository().updateSavedSource(
      actor,
      projectId,
      sourceId,
      parsed.data
    );
    if (!source) {
      throw new ResearchError("Saved source not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ success: true, source });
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
    const sourceId = new URL(req.url).searchParams.get("sourceId");
    if (!sourceId) {
      throw new ResearchError("sourceId query parameter required", "invalid_request", { statusCode: 400 });
    }
    const deleted = getProjectResourceRepository().deleteSavedSource(actor, projectId, sourceId);
    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
