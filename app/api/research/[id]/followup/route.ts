import { NextResponse } from "next/server";
import { FollowUpRequestSchema } from "@/lib/core/validation";
import { executeResearchFollowUp } from "@/lib/engine/research/followup";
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
    const { access } = requireAuthorizedRun(req, id);
    const rawBody = await req.json().catch(() => null);
    const parsed = FollowUpRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid follow-up payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const actor = actorFromAccessContext(access);
    const envKeys = getApiKeysFromEnv();
    const byokKeys = getProviderConfigRepository().resolveExecutionApiKeys(actor);
    const apiKeys = {
      nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
      openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
      providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
      providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
    };

    const outcome = await executeResearchFollowUp({
      researchId: id,
      sessionId: access.sessionId,
      question: parsed.data.question,
      mode: parsed.data.mode,
      preset: parsed.data.preset,
      model: parsed.data.model,
      apiKeys,
    });

    const response = NextResponse.json({ success: true, ...outcome });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
