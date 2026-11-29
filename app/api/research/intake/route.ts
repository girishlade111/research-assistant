import { NextResponse } from "next/server";
import { ResearchIntakeSchema } from "@/lib/core/validation";
import { getEngineEnvConfig } from "@/lib/engine/config";
import { assessResearchIntake, buildPlanDraftFromIntake } from "@/lib/engine/research/intake";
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
    enforceRateLimit(req, "research_intake_post");

    const rawBody = await req.json().catch(() => null);
    const parsed = ResearchIntakeSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid research intake payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const { createDraft, conversationId, workspaceId, projectId, ...intake } = parsed.data;
    const assessment = assessResearchIntake(intake);

    let draft = null;
    if (createDraft !== false && (!assessment.needsClarification || intake.skippedClarification)) {
      const built = buildPlanDraftFromIntake(intake, getEngineEnvConfig());
      draft = getResearchPlanRepository().createDraft({
        ownerScope: access.sessionId,
        workspaceId,
        projectId,
        conversationId,
        title: built.title,
        intake,
        plan: built.plan,
        status: "AWAITING_APPROVAL",
      });
    }

    const response = NextResponse.json({
      success: true,
      assessment,
      draft,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
