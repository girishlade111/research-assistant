import { NextResponse } from "next/server";
import { MessageCreateSchema } from "@/lib/core/validation";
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
    const url = new URL(req.url);
    const limitParam = url.searchParams.get("limit");
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 100;
    if (limitParam && (!Number.isFinite(parsedLimit) || parsedLimit < 1)) {
      throw new ResearchError("Invalid limit query parameter", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
    const cursor = url.searchParams.get("cursor")?.trim() || undefined;

    const page = getConversationRepository().listMessages(actor, id, {
      limit: parsedLimit,
      cursor,
    });
    const res = NextResponse.json({
      success: true,
      messages: page.items,
      nextCursor: page.nextCursor,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = MessageCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid message payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const message = getConversationRepository().appendMessage(actor, id, parsed.data);
    const res = NextResponse.json({ success: true, message }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
