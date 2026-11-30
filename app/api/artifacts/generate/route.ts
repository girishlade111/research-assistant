import { NextResponse } from "next/server";
import { ArtifactGenerateSchema } from "@/lib/core/validation";
import { resolveActorExecutionApiKeys } from "@/lib/engine/api/actor-keys";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ArtifactGenerator } from "@/lib/engine/artifacts/generator";
import { ResearchError } from "@/lib/engine/errors";
import { SqliteNotificationRepository } from "@/lib/engine/notifications/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");

    const body = await req.json().catch(() => null);
    const parsed = ArtifactGenerateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid artifact generate request",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const d = parsed.data;
    const apiKeys = resolveActorExecutionApiKeys(actor);
    const artifact = await new ArtifactGenerator().generate(actor, {
      artifactType: d.artifactType,
      name: d.name,
      prompt: d.prompt,
      templateId: d.templateId,
      workspaceId: d.workspaceId,
      projectId: d.projectId,
      conversationId: d.conversationId,
      researchId: d.researchId,
      kbIds: d.kbIds,
      apiKeys,
      model: d.model,
      allowPaidModel: d.allowPaidModel,
      mockMode: d.mockMode,
      signal: req.signal,
    });

    new SqliteNotificationRepository().createNotification(actor, {
      category: "artifact_generated",
      title: `Artifact created: ${artifact.name}`,
      description: `Generated ${artifact.artifactType} (${artifact.verificationStatus})`,
      priority: "normal",
      resourceKind: "artifact",
      resourceId: artifact.id,
      projectId: artifact.projectId,
    });

    const res = NextResponse.json({ artifact }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
