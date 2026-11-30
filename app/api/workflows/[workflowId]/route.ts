import { NextResponse } from "next/server";
import { WorkflowUpdateSchema } from "@/lib/core/validation";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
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

export async function GET(req: Request, context: { params: Promise<{ workflowId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "workflows_read");
    const actor = actorFromAccessContext(access);
    const { workflowId } = await context.params;
    const url = new URL(req.url);
    const repo = new SqliteWorkflowRepository();
    if (url.searchParams.get("export") === "1") {
      const bundle = repo.exportWorkflowBundle(actor, workflowId);
      const res = NextResponse.json(bundle);
      attachSessionCookie(res, access);
      return res;
    }
    const workflow = repo.requireWorkflow(actor, workflowId);
    const versions = repo.listVersions(actor, workflow.id);
    const executions = new SqliteExecutionRepository().listExecutions(actor, {
      workflowId: workflow.id,
      limit: 15,
    });
    const res = NextResponse.json({ workflow, versions, executions });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ workflowId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "workflows_write");
    const actor = actorFromAccessContext(access);
    const { workflowId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = WorkflowUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid workflow update", "invalid_request", {
        statusCode: 400,
      });
    }
    const workflow = new SqliteWorkflowRepository().updateWorkflow(actor, workflowId, parsed.data);
    const res = NextResponse.json({ workflow });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function DELETE(req: Request, context: { params: Promise<{ workflowId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "workflows_write");
    const actor = actorFromAccessContext(access);
    const { workflowId } = await context.params;
    const deleted = new SqliteWorkflowRepository().deleteWorkflow(actor, workflowId);
    const res = NextResponse.json({ deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
