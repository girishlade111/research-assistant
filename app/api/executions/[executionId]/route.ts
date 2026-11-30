import { NextResponse } from "next/server";
import { ExecutionActionSchema } from "@/lib/core/validation";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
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

export async function GET(req: Request, context: { params: Promise<{ executionId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "executions_read");
    const actor = actorFromAccessContext(access);
    const { executionId } = await context.params;
    const execRepo = new SqliteExecutionRepository();
    const execution = execRepo.requireExecution(actor, executionId);
    const steps = execRepo.listSteps(actor, execution.id);
    const events = execRepo.listEvents(actor, execution.id);
    const toolInvocations = execRepo.listToolInvocations(actor, execution.id);
    const approvals = execRepo.listApprovals(actor, { executionId: execution.id });
    const res = NextResponse.json({
      execution,
      steps,
      events,
      toolInvocations,
      approvals,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function POST(req: Request, context: { params: Promise<{ executionId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "executions_write");
    const actor = actorFromAccessContext(access);
    const { executionId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = ExecutionActionSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError("Invalid execution action", "invalid_request", { statusCode: 400 });
    }

    const execRepo = new SqliteExecutionRepository();
    if (parsed.data.action === "cancel") {
      const execution = execRepo.requestCancel(actor, executionId);
      const res = NextResponse.json({ execution });
      attachSessionCookie(res, access);
      return res;
    }
    if (parsed.data.action === "pause") {
      const execution = execRepo.requestPause(actor, executionId);
      const res = NextResponse.json({ execution });
      attachSessionCookie(res, access);
      return res;
    }
    throw new ResearchError(
      "Direct resume/retry requires resolving pending approvals via /api/tools/approvals/[approvalId] or starting a new run cleanly without duplicate side effects.",
      "invalid_request",
      { statusCode: 400 }
    );
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
