import { NextResponse } from "next/server";
import { z } from "zod";
import { SqliteSkillRepository } from "@/lib/engine/skills/repository";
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

export async function GET(req: Request, context: { params: Promise<{ skillId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_read");
    const actor = actorFromAccessContext(access);
    const { skillId } = await context.params;
    const versions = new SqliteSkillRepository().listVersions(actor, skillId);
    const res = NextResponse.json({ versions });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function POST(req: Request, context: { params: Promise<{ skillId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_write");
    const actor = actorFromAccessContext(access);
    const { skillId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = RestoreSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError("versionNumber required", "invalid_request", { statusCode: 400 });
    }
    const skill = new SqliteSkillRepository().restoreVersion(actor, skillId, parsed.data.versionNumber);
    const res = NextResponse.json({ skill });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
