import { NextResponse } from "next/server";
import { AgentUpdateSchema } from "@/lib/core/validation";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { SqliteAgentRepository } from "@/lib/engine/agents/repository";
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

export async function GET(req: Request, context: { params: Promise<{ agentId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_read");
    const actor = actorFromAccessContext(access);
    const { agentId } = await context.params;
    const repo = new SqliteAgentRepository();
    const execRepo = new SqliteExecutionRepository();
    const agent = repo.requireAgent(actor, agentId);
    const stats = repo.getAgentStats(actor, agent.id);
    const versions = repo.listVersions(actor, agent.id);
    const executions = execRepo.listExecutions(actor, { agentId: agent.id, limit: 20 });
    const examples = execRepo.listExampleTasks(actor, agent.id);
    const res = NextResponse.json({ agent, stats, versions, executions, examples });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ agentId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_write");
    const actor = actorFromAccessContext(access);
    const { agentId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = AgentUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid agent update", "invalid_request", {
        statusCode: 400,
      });
    }
    const agent = new SqliteAgentRepository().updateAgent(actor, agentId, parsed.data);
    const res = NextResponse.json({ agent });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function DELETE(req: Request, context: { params: Promise<{ agentId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_write");
    const actor = actorFromAccessContext(access);
    const { agentId } = await context.params;
    const deleted = new SqliteAgentRepository().deleteAgent(actor, agentId);
    const res = NextResponse.json({ deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
