import { NextResponse } from "next/server";
import { ToolApprovalDecisionSchema } from "@/lib/core/validation";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { AgentRunner } from "@/lib/engine/agents/runner";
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

export async function POST(req: Request, context: { params: Promise<{ approvalId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "tools_approval");
    const actor = actorFromAccessContext(access);
    const { approvalId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = ToolApprovalDecisionSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid approval decision", "invalid_request", {
        statusCode: 400,
      });
    }

    const execRepo = new SqliteExecutionRepository();
    const approval = execRepo.decideApproval(
      actor,
      approvalId,
      parsed.data.decision,
      parsed.data.reason
    );

    const exec = execRepo.requireExecution(actor, approval.executionId);
    let updatedExecution = exec;

    if (
      parsed.data.resumeExecution &&
      exec.status === "WAITING_FOR_APPROVAL" &&
      exec.agentId
    ) {
      const envKeys = getApiKeysFromEnv();
      const byokKeys = getProviderConfigRepository().resolveExecutionApiKeys(actor);
      const apiKeys = {
        nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
        openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
        providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
        providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
      };

      updatedExecution = await new AgentRunner().run({
        actor,
        agentId: exec.agentId,
        prompt: exec.inputPrompt,
        apiKeys,
        conversationId: exec.conversationId,
        workspaceId: exec.workspaceId,
        projectId: exec.projectId,
        kbIds: (exec.inputMetadata.kbIds as string[] | undefined) ?? [],
        skillIds: (exec.inputMetadata.skillIds as string[] | undefined) ?? [],
        modelOverride: exec.inputMetadata.modelOverride as string | undefined,
        resumeExecutionId: exec.id,
        approvedApprovalId: parsed.data.decision === "approve" ? approval.id : undefined,
        signal: req.signal,
      });
    }

    const res = NextResponse.json({
      approval,
      execution: updatedExecution,
      toolInvocations: execRepo.listToolInvocations(actor, exec.id),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
