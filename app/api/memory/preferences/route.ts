import { NextResponse } from "next/server";
import { MemoryPreferencesSchema } from "@/lib/core/validation";
import { getMemoryRepository } from "@/lib/engine/memory/repository";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const preferences = getMemoryRepository().getPreferences(actor);
    const res = NextResponse.json({ success: true, preferences });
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
      throw new ResearchError("Cross-origin PUT rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = MemoryPreferencesSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid memory preferences",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const preferences = getMemoryRepository().updatePreferences(actor, parsed.data);
    const res = NextResponse.json({ success: true, preferences });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
