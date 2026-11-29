import { NextResponse } from "next/server";
import { ProjectUpdateSchema } from "@/lib/core/validation";
import { getProjectRepository } from "@/lib/engine/projects/repository";
import { resolveProjectAiContext } from "@/lib/engine/projects/context";
import { getSettingsRepository } from "@/lib/engine/settings/repository";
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
    const projectRepo = getProjectRepository();
    const project = projectRepo.requireProject(actor, projectId);
    const stats = projectRepo.getProjectStats(actor, projectId);
    const activity = projectRepo.getActivity(actor, projectId, 20);
    const settingsEnvelope = getSettingsRepository().getSettings(actor);
    const resolvedCtx = resolveProjectAiContext({
      actor,
      settings: settingsEnvelope.settings,
      selection: { workspaceId: project.workspaceId, projectId: project.id },
    });

    const res = NextResponse.json({
      success: true,
      project,
      stats,
      activity,
      effectiveSettings: resolvedCtx.effectiveSettings,
      contextMetadata: resolvedCtx.metadata,
    });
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
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = ProjectUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid project update payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const updated = getProjectRepository().updateProject(actor, projectId, parsed.data);
    if (!updated) {
      throw new ResearchError("Project not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const res = NextResponse.json({ success: true, project: updated });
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
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const outcome = getProjectRepository().deleteProject(actor, projectId);

    const res = NextResponse.json({ success: true, ...outcome });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
