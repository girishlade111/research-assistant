import { NextResponse } from "next/server";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
import { getProjectRepository } from "@/lib/engine/projects/repository";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    getProjectRepository().requireProject(actor, projectId);
    const url = new URL(req.url);
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const search = url.searchParams.get("search")?.trim() || undefined;

    const page = getConversationRepository().listConversations(actor, {
      projectId,
      includeArchived,
      search,
      limit: 50,
    });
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

export async function POST(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const body = (await req.json().catch(() => null)) as {
      conversationId?: string;
      detach?: boolean;
    } | null;

    if (!body?.conversationId || typeof body.conversationId !== "string") {
      throw new ResearchError("conversationId is required", "invalid_request", {
        statusCode: 400,
      });
    }

    const result = getProjectRepository().associateConversation(
      actor,
      body.conversationId,
      body.detach ? null : projectId
    );
    const res = NextResponse.json({ success: true, ...result });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
