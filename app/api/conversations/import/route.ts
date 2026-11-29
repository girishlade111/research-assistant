import { NextResponse } from "next/server";
import { LegacyHistoryImportSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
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
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_import");
    const actor = actorFromAccessContext(access);

    const body = await req.json().catch(() => null);
    const parsed = LegacyHistoryImportSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid legacy history import payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const outcome = getConversationRepository().importLegacyHistory(actor, parsed.data.items);
    const res = NextResponse.json({
      success: true,
      imported: outcome.imported,
      skipped: outcome.skipped,
      conversations: outcome.conversations,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
