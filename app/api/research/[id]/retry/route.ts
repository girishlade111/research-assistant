import { NextResponse } from "next/server";
import { resumeResearchJob } from "@/lib/engine/run/worker";
import { getResearchRepository } from "@/lib/engine/run/store";
import { getResearchTaskRepository } from "@/lib/engine/research/task-graph";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { validateSameOrigin, attachSessionCookie } from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import {
  errorJsonResponse,
  getApiKeysFromEnv,
  requireAuthorizedRun,
} from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    const { id } = await context.params;
    const { access, run } = requireAuthorizedRun(req, id);
    const repo = getResearchRepository();
    const taskRepo = getResearchTaskRepository();
    const resetTasks = taskRepo.resetFailedTasksForRetry(id, access.sessionId);

    const actor = actorFromAccessContext(access);
    const envKeys = getApiKeysFromEnv();
    const byokKeys = getProviderConfigRepository().resolveExecutionApiKeys(actor);
    const apiKeys = {
      nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
      openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
      providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
      providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
    };

    if (run.state === "FAILED" && resetTasks.length === 0) {
      throw new ResearchError(
        "Research run has no retryable failed tasks",
        "invalid_request",
        { statusCode: 409, retryable: false }
      );
    }

    if (run.state === "FAILED" && resetTasks.length > 0) {
      repo.updateRunState(id, "PAUSED", {
        errorCode: undefined,
        errorMessage: undefined,
        partialReason: "Retrying failed research tasks from checkpoint",
      });
    }

    const { run: resumed } = resumeResearchJob(id, apiKeys, repo);
    const response = NextResponse.json({
      success: true,
      researchId: id,
      state: resumed.state,
      retriedTasks: resetTasks.map((t) => t.planTaskId),
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
