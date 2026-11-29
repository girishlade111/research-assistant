import { NextResponse } from "next/server";
import { PlanDraftPatchSchema } from "@/lib/core/validation";
import type { EditableResearchPlan } from "@/lib/core/research";
import { getResearchPlanRepository } from "@/lib/engine/research/plans-repository";
import {
  authenticateRequest,
  attachSessionCookie,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ planId: string }> }
) {
  try {
    const access = authenticateRequest(req);
    const { planId } = await context.params;
    const draft = getResearchPlanRepository().getDraft(planId, access.sessionId);
    if (!draft) {
      throw new ResearchError("Research plan draft not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const response = NextResponse.json({ success: true, draft });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ planId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const { planId } = await context.params;
    const rawBody = await req.json().catch(() => null);
    const parsed = PlanDraftPatchSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid plan update payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const planRepo = getResearchPlanRepository();
    const existing = planRepo.getDraft(planId, access.sessionId);
    if (!existing) {
      throw new ResearchError("Research plan draft not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const mergedPlan: EditableResearchPlan | undefined = parsed.data.plan
      ? {
          ...parsed.data.plan,
          config: {
            ...existing.plan.config,
            ...(parsed.data.plan.config ?? {}),
          } as EditableResearchPlan["config"],
        }
      : undefined;

    let updated;
    if (
      existing.status === "APPROVED" ||
      existing.status === "EXECUTING" ||
      existing.status === "COMPLETED"
    ) {
      updated = planRepo.reviseAsNewDraft(planId, access.sessionId, {
        title: parsed.data.title,
        plan: mergedPlan,
        revisionPrompt: parsed.data.revisionPrompt,
      });
    } else {
      updated = planRepo.updateDraft(planId, access.sessionId, {
        title: parsed.data.title,
        plan: mergedPlan,
        revisionPrompt: parsed.data.revisionPrompt,
        status: parsed.data.status,
      });
    }

    const response = NextResponse.json({ success: true, draft: updated });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("Invalid task graph:")) {
      return errorJsonResponse(
        new ResearchError(err.message, "invalid_request", { statusCode: 400, retryable: false }),
        access
      );
    }
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ planId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const { planId } = await context.params;
    const planRepo = getResearchPlanRepository();
    const draft = planRepo.getDraft(planId, access.sessionId);
    if (!draft) {
      throw new ResearchError("Research plan draft not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    if (draft.status === "APPROVED" || draft.status === "EXECUTING") {
      throw new ResearchError(
        `Cannot delete plan draft in ${draft.status} state`,
        "invalid_request",
        { statusCode: 409, retryable: false }
      );
    }
    const cancelled = planRepo.updateDraft(planId, access.sessionId, {
      status: "CANCELLED",
    });
    const response = NextResponse.json({ success: true, draft: cancelled });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
