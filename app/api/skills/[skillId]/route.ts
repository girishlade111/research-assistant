import { NextResponse } from "next/server";
import { SkillUpdateSchema } from "@/lib/core/validation";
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

export async function GET(req: Request, context: { params: Promise<{ skillId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_read");
    const actor = actorFromAccessContext(access);
    const { skillId } = await context.params;
    const repo = new SqliteSkillRepository();
    const skill = repo.requireSkill(actor, skillId);
    const versions = repo.listVersions(actor, skill.id);
    const resources = repo.listSkillResources(actor, skill.id);
    const res = NextResponse.json({ skill, versions, resources });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ skillId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_write");
    const actor = actorFromAccessContext(access);
    const { skillId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = SkillUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid skill update", "invalid_request", {
        statusCode: 400,
      });
    }
    const skill = new SqliteSkillRepository().updateSkill(actor, skillId, parsed.data);
    const res = NextResponse.json({ skill });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}

export async function DELETE(req: Request, context: { params: Promise<{ skillId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_write");
    const actor = actorFromAccessContext(access);
    const { skillId } = await context.params;
    const deleted = new SqliteSkillRepository().deleteSkill(actor, skillId);
    const res = NextResponse.json({ deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
