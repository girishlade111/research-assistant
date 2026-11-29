import { NextResponse } from "next/server";
import { ConversationUpdateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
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

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const repo = getConversationRepository();
    const conversation = repo.getConversation(actor, id);
    if (!conversation) {
      throw new ResearchError("Conversation not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const messages = repo.listMessages(actor, id, { limit: 200 });
    const branches = repo.listBranches(actor, id);
    const res = NextResponse.json({
      success: true,
      conversation,
      messages: messages.items,
      branches,
      nextCursor: messages.nextCursor,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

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
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = ConversationUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid conversation update payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const conversation = getConversationRepository().updateConversation(actor, id, parsed.data);
    const res = NextResponse.json({ success: true, conversation });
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
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;

    const deleted = getConversationRepository().deleteConversation(actor, id);
    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
