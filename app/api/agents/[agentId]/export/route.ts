import { NextResponse } from "next/server";
import { SqliteAgentRepository } from "@/lib/engine/agents/repository";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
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
    const bundle = new SqliteAgentRepository().exportAgentBundle(actor, agentId);
    const res = NextResponse.json(bundle);
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
