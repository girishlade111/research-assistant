import { NextResponse } from "next/server";
import { AgentImportSchema } from "@/lib/core/validation";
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

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_import");
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = AgentImportSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid import payload", "invalid_request", {
        statusCode: 400,
      });
    }
    const result = new SqliteAgentRepository().importAgentBundle(actor, parsed.data);
    const res = NextResponse.json(result, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
