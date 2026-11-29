import { NextResponse } from "next/server";
import { WorkspaceUpdateSchema } from "@/lib/core/validation";
import { getWorkspaceRepository } from "@/lib/engine/workspaces/repository";
import { getProjectRepository } from "@/lib/engine/projects/repository";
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
  context: { params: Promise<{ workspaceId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { workspaceId } = await context.params;
    const wsRepo = getWorkspaceRepository();
    const workspace = wsRepo.requireWorkspace(actor, workspaceId);
    const projects = getProjectRepository().listProjects(actor, {
      workspaceId,
      includeArchived: false,
    });
    const activity = wsRepo.getActivity(actor, workspaceId, 25);

    const res = NextResponse.json({
      success: true,
      workspace,
      projectsCount: projects.length,
      activity,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { workspaceId } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = WorkspaceUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid workspace update payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const updated = getWorkspaceRepository().updateWorkspace(actor, workspaceId, parsed.data);
    if (!updated) {
      throw new ResearchError("Workspace not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const res = NextResponse.json({ success: true, workspace: updated });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ workspaceId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { workspaceId } = await context.params;
    const outcome = getWorkspaceRepository().deleteWorkspace(actor, workspaceId);

    const res = NextResponse.json({ success: true, ...outcome });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
