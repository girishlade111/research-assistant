import { NextResponse } from "next/server";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { defaultToolRegistry } from "@/lib/engine/tools/registry";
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
    enforceRateLimit(req, "tools_read");
    const actor = actorFromAccessContext(access);
    const tools = defaultToolRegistry.listAll(actor);
    const pendingApprovals = new SqliteExecutionRepository().listApprovals(actor, {
      status: "PENDING",
    });
    const res = NextResponse.json({ tools, pendingApprovals });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
