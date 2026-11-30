import { NextResponse } from "next/server";
import type { SkillScope, SkillStatus } from "@/lib/core/skills";
import { SkillCreateSchema } from "@/lib/core/validation";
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

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_read");
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const repo = new SqliteSkillRepository();
    const discoverQuery = url.searchParams.get("discover");
    const projectId = url.searchParams.get("projectId") || undefined;

    if (discoverQuery) {
      const suggestions = repo.discoverMatchingSkills(actor, discoverQuery, {
        projectId,
        limit: 8,
      });
      const res = NextResponse.json({ suggestions });
      attachSessionCookie(res, access);
      return res;
    }

    const items = repo.listSkills(actor, {
      scope: (url.searchParams.get("scope") || undefined) as SkillScope | undefined,
      workspaceId: url.searchParams.get("workspaceId") || undefined,
      projectId,
      category: url.searchParams.get("category") || undefined,
      tag: url.searchParams.get("tag") || undefined,
      search: url.searchParams.get("search") || undefined,
      status: (url.searchParams.get("status") || undefined) as SkillStatus | undefined,
      favoriteOnly: url.searchParams.get("favorite") === "true",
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
    enforceRateLimit(req, "skills_write");
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = SkillCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid skill payload", "invalid_request", {
        statusCode: 400,
      });
    }
    const skill = new SqliteSkillRepository().createSkill(actor, parsed.data);
    const res = NextResponse.json({ skill }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
