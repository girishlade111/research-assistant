import { NextResponse } from "next/server";
import { PlanApproveSchema } from "@/lib/core/validation";
import { getResearchPlanRepository } from "@/lib/engine/research/plans-repository";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import { enqueueResearchJob } from "@/lib/engine/run/worker";
import { getResearchRepository } from "@/lib/engine/run/store";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import {
  authenticateRequest,
  attachSessionCookie,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { errorJsonResponse, getApiKeysFromEnv } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ planId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const { planId } = await context.params;

    const rawBody = await req.json().catch(() => ({}));
    const parsed = PlanApproveSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid plan approval payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const planRepo = getResearchPlanRepository();
    const approved = planRepo.approveDraft(planId, access.sessionId);
    if (!approved) {
      throw new ResearchError("Research plan draft not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    if (!parsed.data.startExecution || approved.researchId) {
      const response = NextResponse.json({
        success: true,
        draft: approved,
        researchId: approved.researchId ?? null,
      });
      attachSessionCookie(response, access);
      return response;
    }

    const actor = actorFromAccessContext(access);
    const providerRepo = getProviderConfigRepository();
    const envKeys = getApiKeysFromEnv();
    const byokKeys = providerRepo.resolveExecutionApiKeys(actor);
    const apiKeys = {
      nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
      openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
      providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
      providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
    };

    const snapshot = approved.approvedSnapshot ?? approved.plan;
    const { run } = enqueueResearchJob({
      sessionId: access.sessionId,
      workspaceId: approved.workspaceId,
      projectId: approved.projectId,
      conversationId: approved.conversationId,
      title: approved.title,
      query: approved.intake.question,
      workflowMode: "research",
      mode: snapshot.config.searchMode,
      preset: snapshot.config.preset,
      planDraftId: approved.id,
      approvedPlanVersion: approved.version,
      approvedPlan: snapshot,
      researchConfig: snapshot.config,
      selectedModel: parsed.data.model ?? "auto",
      webSearchEnabled: snapshot.config.sourceMode !== "documents",
      files: [],
      apiKeys,
      repository: getResearchRepository(),
    });

    planRepo.linkExecution(approved.id, access.sessionId, run.id);

    const response = NextResponse.json({
      success: true,
      draft: planRepo.getDraft(approved.id, access.sessionId),
      researchId: run.id,
      status: run.state,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
