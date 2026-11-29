import { NextResponse } from "next/server";
import { AnnotationUpsertSchema } from "@/lib/core/validation";
import { getResearchWorkspaceRepository } from "@/lib/engine/research/workspace-repository";
import { validateSameOrigin, attachSessionCookie } from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import { errorJsonResponse, requireAuthorizedRun } from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { access } = requireAuthorizedRun(req, id);
    const snapshot = getResearchWorkspaceRepository().getWorkspaceSnapshot(id, access.sessionId);
    if (!snapshot) {
      throw new ResearchError("Research workspace not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const response = NextResponse.json({ success: true, workspace: snapshot });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    const { id } = await context.params;
    const { access } = requireAuthorizedRun(req, id);
    const rawBody = await req.json().catch(() => null);
    const parsed = AnnotationUpsertSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid annotation payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const result = getResearchWorkspaceRepository().upsertAnnotation(
      id,
      access.sessionId,
      parsed.data
    );
    const response = NextResponse.json({ success: true, ...result });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  return POST(req, context);
}
