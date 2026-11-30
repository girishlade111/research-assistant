import { NextResponse } from "next/server";
import { SkillExecuteSchema } from "@/lib/core/validation";
import { executeSkillRuntime } from "@/lib/engine/skills/runtime";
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

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "skills_execute");
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = SkillExecuteSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid skill execution request", "invalid_request", {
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

    const execution = await executeSkillRuntime({
      actor,
      skillId: parsed.data.skillId,
      inputs: parsed.data.inputs,
      workspaceId: parsed.data.workspaceId,
      projectId: parsed.data.projectId,
      conversationId: parsed.data.conversationId,
      kbIds: parsed.data.kbIds,
      modelOverride: parsed.data.modelOverride,
      allowPaidModel: parsed.data.allowPaidModel,
      mockMode: parsed.data.mockMode,
      apiKeys,
      signal: req.signal,
    });

    const res = NextResponse.json({ execution });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
