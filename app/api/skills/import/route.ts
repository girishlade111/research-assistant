import { NextResponse } from "next/server";
import { SkillImportPackageSchema } from "@/lib/core/validation";
import { parseSkillMdPackage } from "@/lib/engine/skills/parser";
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

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_import");
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = SkillImportPackageSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid SKILL.md package", "invalid_request", {
        statusCode: 400,
      });
    }

    if (parsed.data.previewOnly) {
      const preview = parseSkillMdPackage({
        rawSkillMd: parsed.data.rawSkillMd,
        resources: parsed.data.resources,
      });
      const res = NextResponse.json({ preview });
      attachSessionCookie(res, access);
      return res;
    }

    const imported = new SqliteSkillRepository().importSkillPackage(actor, parsed.data);
    const res = NextResponse.json(imported, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
