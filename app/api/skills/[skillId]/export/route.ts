import { NextResponse } from "next/server";
import { SqliteSkillRepository } from "@/lib/engine/skills/repository";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: Promise<{ skillId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_read");
    const actor = actorFromAccessContext(access);
    const { skillId } = await context.params;
    const pkg = new SqliteSkillRepository().exportSkillPackage(actor, skillId);
    const res = NextResponse.json(pkg);
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
