import { NextResponse } from "next/server";
import { AppSettingsPatchSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { withLogContext } from "@/lib/engine/logger";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { getSettingsRepository } from "@/lib/engine/settings/repository";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const envelope = withLogContext(
      { actorScope: actor.ownerScope, operation: "settings.get" },
      () => getSettingsRepository().getSettings(actor)
    );
    const res = NextResponse.json({ success: true, ...envelope });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PUT(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PUT rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "settings_write");
    const actor = actorFromAccessContext(access);

    const body = await req.json().catch(() => null);
    const parsed = AppSettingsPatchSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid settings payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const envelope = withLogContext(
      { actorScope: actor.ownerScope, operation: "settings.update" },
      () => getSettingsRepository().updateSettings(actor, parsed.data)
    );
    const res = NextResponse.json({ success: true, ...envelope });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
