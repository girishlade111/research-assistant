import { NextResponse } from "next/server";
import type { AgentExecutionRecord, AgentExecutionState } from "@/lib/core/agents";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "executions_read");
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const execRepo = new SqliteExecutionRepository();
    const items = execRepo.listExecutions(actor, {
      executionType: (url.searchParams.get("executionType") || undefined) as
        | AgentExecutionRecord["executionType"]
        | undefined,
      agentId: url.searchParams.get("agentId") || undefined,
      workflowId: url.searchParams.get("workflowId") || undefined,
      projectId: url.searchParams.get("projectId") || undefined,
      status: (url.searchParams.get("status") || undefined) as AgentExecutionState | undefined,
      limit: Number(url.searchParams.get("limit") || 40),
    });
    const pendingApprovals = execRepo.listApprovals(actor, { status: "PENDING" });
    const res = NextResponse.json({ items, pendingApprovals });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
