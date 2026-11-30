import { NextResponse } from "next/server";
import type { WorkflowRecord } from "@/lib/core/workflows";
import { WorkflowCreateSchema } from "@/lib/core/validation";
import { SqliteWorkflowRepository } from "@/lib/engine/workflows/repository";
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
    enforceRateLimit(req, "workflows_read");
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const items = new SqliteWorkflowRepository().listWorkflows(actor, {
      scope: (url.searchParams.get("scope") || undefined) as WorkflowRecord["scope"] | undefined,
      workspaceId: url.searchParams.get("workspaceId") || undefined,
      projectId: url.searchParams.get("projectId") || undefined,
      status: (url.searchParams.get("status") || undefined) as WorkflowRecord["status"] | undefined,
    });
    const res = NextResponse.json({ items });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "workflows_write");
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = WorkflowCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid workflow payload", "invalid_request", {
        statusCode: 400,
      });
    }
    const workflow = new SqliteWorkflowRepository().createWorkflow(actor, parsed.data);
    const res = NextResponse.json({ workflow }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
