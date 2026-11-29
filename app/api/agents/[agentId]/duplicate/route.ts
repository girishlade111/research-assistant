import { NextResponse } from "next/server";
import { z } from "zod";
import { AGENT_SCOPES } from "@/lib/core/agents";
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

const DuplicateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    scope: z.enum(AGENT_SCOPES).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export async function POST(req: Request, context: { params: Promise<{ agentId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_write");
    const actor = actorFromAccessContext(access);
    const { agentId } = await context.params;
    const raw = await req.json().catch(() => ({}));
    const parsed = DuplicateSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ResearchError("Invalid duplicate request", "invalid_request", { statusCode: 400 });
    }
    const agent = new SqliteAgentRepository().duplicateAgent(actor, agentId, parsed.data);
    const res = NextResponse.json({ agent }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
