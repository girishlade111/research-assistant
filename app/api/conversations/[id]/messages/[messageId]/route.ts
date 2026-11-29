import { NextResponse } from "next/server";
import { MessageEditSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
import { ResearchError } from "@/lib/engine/errors";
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
  context: { params: Promise<{ id: string; messageId: string }> }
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
    const { id, messageId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = MessageEditSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid message edit payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const repo = getConversationRepository();
    const result = repo.editMessageAndBranch(
      actor,
      id,
      messageId,
      parsed.data.content,
      parsed.data.branchId
    );
    const branches = repo.listBranches(actor, id);
    const res = NextResponse.json({
      success: true,
      branchId: result.branchId,
      editedMessage: result.editedMessage,
      messages: result.activeMessages,
      branches,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
