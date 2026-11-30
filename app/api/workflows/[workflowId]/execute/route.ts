import { NextResponse } from "next/server";
import { WorkflowExecuteSchema } from "@/lib/core/validation";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { executeWorkflowRuntime } from "@/lib/engine/workflows/runner";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import { errorJsonResponse, getApiKeysFromEnv } from "@/lib/engine/api/validation";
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

export async function POST(req: Request, context: { params: Promise<{ workflowId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "workflows_execute");
    const actor = actorFromAccessContext(access);
    const { workflowId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = WorkflowExecuteSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid workflow execution request", "invalid_request", {
        statusCode: 400,
      });
    }

    const envKeys = getApiKeysFromEnv();
    const byokKeys = getProviderConfigRepository().resolveExecutionApiKeys(actor);
    const apiKeys = {
      nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
      openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
      providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
      providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
    };

    const execRepo = new SqliteExecutionRepository();
    const execution = await executeWorkflowRuntime({
      actor,
      workflowId,
      inputs: parsed.data.inputs,
      workspaceId: parsed.data.workspaceId,
      projectId: parsed.data.projectId,
      conversationId: parsed.data.conversationId,
      allowPaidModel: parsed.data.allowPaidModel,
      mockMode: parsed.data.mockMode,
      apiKeys,
      signal: req.signal,
    });

    const res = NextResponse.json({
      execution,
      steps: execRepo.listSteps(actor, execution.id),
      events: execRepo.listEvents(actor, execution.id),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
