import { NextResponse } from "next/server";
import { ProjectCreateSchema } from "@/lib/core/validation";
import { getProjectRepository } from "@/lib/engine/projects/repository";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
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
    const url = new URL(req.url);
    const workspaceId = url.searchParams.get("workspaceId")?.trim() || undefined;
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const favoriteOnly = url.searchParams.get("favorite") === "true";
    const search = url.searchParams.get("search")?.trim() || undefined;
    const tag = url.searchParams.get("tag")?.trim() || undefined;
    const sort = (url.searchParams.get("sort")?.trim() || "activity") as
      | "activity"
      | "updated"
      | "name"
      | "created";

    const projects = getProjectRepository().listProjects(actor, {
      workspaceId,
      includeArchived,
      favoriteOnly,
      search,
      tag,
      sort,
    });
    const res = NextResponse.json({ success: true, projects });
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
    enforceRateLimit(req, "projects_write");
    const actor = actorFromAccessContext(access);

    const body = await req.json().catch(() => null);
    const parsed = ProjectCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid project payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const project = getProjectRepository().createProject(actor, parsed.data);
    const res = NextResponse.json({ success: true, project }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
