import { NextResponse } from "next/server";
import { WorkspaceCreateSchema } from "@/lib/core/validation";
import { getWorkspaceRepository } from "@/lib/engine/workspaces/repository";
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
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const search = url.searchParams.get("search")?.trim() || undefined;

    const workspaces = getWorkspaceRepository().listWorkspaces(actor, {
      includeArchived,
      search,
    });
    const res = NextResponse.json({ success: true, workspaces });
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
    enforceRateLimit(req, "workspaces_write");
    const actor = actorFromAccessContext(access);

    const body = await req.json().catch(() => null);
    const parsed = WorkspaceCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid workspace payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const workspace = getWorkspaceRepository().createWorkspace(actor, parsed.data);
    const res = NextResponse.json({ success: true, workspace }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
