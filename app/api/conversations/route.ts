import { NextResponse } from "next/server";
import { ConversationCreateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
import { ResearchError } from "@/lib/engine/errors";
import { withLogContext } from "@/lib/engine/logger";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const limitParam = url.searchParams.get("limit");
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 30;
    if (limitParam && (!Number.isFinite(parsedLimit) || parsedLimit < 1)) {
      throw new ResearchError("Invalid limit query parameter", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const cursor = url.searchParams.get("cursor")?.trim() || undefined;
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const archivedOnly = url.searchParams.get("archivedOnly") === "true";
    const search = url.searchParams.get("search")?.trim() || undefined;
    const workspaceId = url.searchParams.get("workspaceId")?.trim() || undefined;
    const projectId = url.searchParams.get("projectId")?.trim() || undefined;
    const standaloneOnly = url.searchParams.get("standaloneOnly") === "true";

    const repo = getConversationRepository();
    const page = withLogContext(
      { actorScope: actor.ownerScope, operation: "conversations.list" },
      () =>
        repo.listConversations(actor, {
          limit: parsedLimit,
          cursor,
          includeArchived,
          archivedOnly,
          search,
          workspaceId,
          projectId,
          standaloneOnly,
        })
    );

    const res = NextResponse.json({
      success: true,
      conversations: page.items,
      nextCursor: page.nextCursor,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(req: Request) {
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

    const body = await req.json().catch(() => ({}));
    const parsed = ConversationCreateSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid conversation payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const repo = getConversationRepository();
    const conversation = withLogContext(
      { actorScope: actor.ownerScope, operation: "conversations.create" },
      () => repo.createConversation(actor, parsed.data)
    );

    const res = NextResponse.json({ success: true, conversation }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
