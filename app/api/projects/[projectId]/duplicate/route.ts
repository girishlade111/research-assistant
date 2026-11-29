import { NextResponse } from "next/server";
import { ProjectDuplicateSchema } from "@/lib/core/validation";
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

export async function POST(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const body = await req.json().catch(() => ({}));
    const parsed = ProjectDuplicateSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid duplicate payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const project = getProjectRepository().duplicateProject(actor, projectId, parsed.data);
    const res = NextResponse.json({ success: true, project }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
