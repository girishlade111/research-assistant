import { NextResponse } from "next/server";
import { ResearchIntakeSchema } from "@/lib/core/validation";
import type { PlanDraftStatus } from "@/lib/core/research";
import { getEngineEnvConfig } from "@/lib/engine/config";
import { buildPlanDraftFromIntake } from "@/lib/engine/research/intake";
import { getResearchPlanRepository } from "@/lib/engine/research/plans-repository";
import {
  authenticateRequest,
  attachSessionCookie,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const access = authenticateRequest(req);
    const url = new URL(req.url);
    const conversationId = url.searchParams.get("conversationId")?.trim() || undefined;
    const status = (url.searchParams.get("status")?.trim() || undefined) as
      | PlanDraftStatus
      | undefined;

    const drafts = getResearchPlanRepository().listDrafts(access.sessionId, {
      conversationId,
      status,
    });
    const response = NextResponse.json({ success: true, drafts });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}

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
    enforceRateLimit(req, "research_plans_post");

    const rawBody = await req.json().catch(() => null);
    const parsed = ResearchIntakeSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid research plan payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const { conversationId, ...intake } = parsed.data;
    const built = buildPlanDraftFromIntake(intake, getEngineEnvConfig());
    const draft = getResearchPlanRepository().createDraft({
      ownerScope: access.sessionId,
      conversationId,
      title: built.title,
      intake,
      plan: built.plan,
      status: "AWAITING_APPROVAL",
    });

    const response = NextResponse.json({ success: true, draft }, { status: 201 });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
