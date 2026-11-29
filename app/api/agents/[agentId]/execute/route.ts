import { NextResponse } from "next/server";
import { z } from "zod";
import { AgentExecuteSchema } from "@/lib/core/validation";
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

const SaveExampleSchema = z
  .object({
    saveExample: z.literal(true),
    title: z.string().trim().min(1).max(120),
    prompt: z.string().trim().min(1).max(8000),
    skillId: z.string().trim().min(3).max(80).optional(),
    inputs: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export async function POST(req: Request, context: { params: Promise<{ agentId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "agents_execute");
    const actor = actorFromAccessContext(access);
    const { agentId } = await context.params;
    const raw = await req.json().catch(() => null);

    const exampleParsed = SaveExampleSchema.safeParse(raw);
    if (exampleParsed.success) {
      const saved = new SqliteExecutionRepository().saveExampleTask(actor, {
        agentId,
        title: exampleParsed.data.title,
        prompt: exampleParsed.data.prompt,
        skillId: exampleParsed.data.skillId,
        inputs: exampleParsed.data.inputs,
      });
      const res = NextResponse.json({ exampleTask: saved }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    const parsed = AgentExecuteSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid execution payload", "invalid_request", {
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
    const execution = await new AgentRunner().run({
      actor,
      agentId,
      prompt: parsed.data.prompt,
      apiKeys,
      conversationId: parsed.data.conversationId,
      workspaceId: parsed.data.workspaceId,
      projectId: parsed.data.projectId,
      skillIds: parsed.data.skillIds,
      skillInputs: parsed.data.skillInputs,
      kbIds: parsed.data.kbIds,
      modelOverride: parsed.data.modelOverride,
      providerOverride: parsed.data.providerOverride,
      allowPaidModel: parsed.data.allowPaidModel,
      mockMode: parsed.data.mockMode,
      signal: req.signal,
    });

    const res = NextResponse.json({
      execution,
      steps: execRepo.listSteps(actor, execution.id),
      events: execRepo.listEvents(actor, execution.id),
      approvals: execRepo.listApprovals(actor, { executionId: execution.id }),
      toolInvocations: execRepo.listToolInvocations(actor, execution.id),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
