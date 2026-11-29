import { NextResponse } from "next/server";
import type { AgentScope, AgentStatus } from "@/lib/core/agents";
import { AgentCreateSchema } from "@/lib/core/validation";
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

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_read");
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const scope = (url.searchParams.get("scope") || undefined) as AgentScope | undefined;
    const workspaceId = url.searchParams.get("workspaceId") || undefined;
    const projectId = url.searchParams.get("projectId") || undefined;
    const category = url.searchParams.get("category") || undefined;
    const status = (url.searchParams.get("status") || undefined) as AgentStatus | undefined;
    const search = url.searchParams.get("search") || undefined;
    const favoriteOnly = url.searchParams.get("favorite") === "true";

    const items = new SqliteAgentRepository().listAgents(actor, {
      scope,
      workspaceId,
      projectId,
      category,
      status,
      search,
      favoriteOnly,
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
    enforceRateLimit(req, "agents_write");
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = AgentCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid agent payload", "invalid_request", {
        statusCode: 400,
      });
    }
    const agent = new SqliteAgentRepository().createAgent(actor, parsed.data);
    const res = NextResponse.json({ agent }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
