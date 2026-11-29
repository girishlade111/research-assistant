import { NextResponse } from "next/server";
import { PromptTemplateUpdateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { getPromptRepository } from "@/lib/engine/prompts/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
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
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = PromptTemplateUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid prompt update payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const repo = getPromptRepository();
    const prompt = repo.updatePrompt(actor, id, parsed.data);
    if (!prompt) {
      throw new ResearchError("Prompt template not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const res = NextResponse.json({ success: true, prompt });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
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
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const repo = getPromptRepository();
    const deleted = repo.deletePrompt(actor, id);
    if (!deleted) {
      throw new ResearchError("Prompt template not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const res = NextResponse.json({ success: true, deleted: true });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
