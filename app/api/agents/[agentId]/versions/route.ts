import { NextResponse } from "next/server";
import { z } from "zod";
import { SqliteAgentRepository } from "@/lib/engine/agents/repository";
import { defaultToolRegistry } from "@/lib/engine/tools/registry";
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

const RestoreSchema = z.object({ versionNumber: z.number().int().min(1) }).strict();

export async function GET(req: Request, context: { params: Promise<{ agentId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_read");
    const actor = actorFromAccessContext(access);
    const { agentId } = await context.params;
    const versions = new SqliteAgentRepository().listVersions(actor, agentId);
    const res = NextResponse.json({ versions });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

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
    const body = await req.json().catch(() => null);
    const parsed = RestoreSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError("versionNumber is required", "invalid_request", { statusCode: 400 });
    }
    const availableIds = new Set(
      defaultToolRegistry
        .listAll(actor)
        .filter((t) => t.availability === "AVAILABLE")
        .map((t) => t.id)
    );
    const agent = new SqliteAgentRepository().restoreVersion(actor, agentId, parsed.data.versionNumber, {
      permittedToolIds: availableIds,
    });
    const res = NextResponse.json({ agent });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
