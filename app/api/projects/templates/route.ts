import { NextResponse } from "next/server";
import { ProjectTemplateCreateSchema } from "@/lib/core/validation";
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

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const templates = getProjectRepository().listTemplates(actor);
    const res = NextResponse.json({ success: true, templates });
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
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = ProjectTemplateCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid template payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const template = getProjectRepository().createCustomTemplate(actor, parsed.data);
    const res = NextResponse.json({ success: true, template }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
