import { NextResponse } from "next/server";
import { KnowledgeBaseCreateSchema } from "@/lib/core/validation";
import type { KnowledgeScope } from "@/lib/core/knowledge";
import { getKnowledgeRepository } from "@/lib/engine/knowledge/repository";
import { listSupportedEmbeddingModels } from "@/lib/engine/knowledge/embeddings";
import { errorJsonResponse } from "@/lib/engine/api/validation";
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

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const scope = url.searchParams.get("scope")?.trim() as KnowledgeScope | undefined;
    const workspaceId = url.searchParams.get("workspaceId")?.trim() || undefined;
    const projectId = url.searchParams.get("projectId")?.trim() || undefined;
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const search = url.searchParams.get("search")?.trim() || undefined;

    const knowledgeBases = getKnowledgeRepository().listKnowledgeBases(actor, {
      scope: scope || undefined,
      workspaceId,
      projectId,
      includeArchived,
      search,
    });

    const res = NextResponse.json({
      success: true,
      knowledgeBases,
      embeddingModels: listSupportedEmbeddingModels(),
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

    const body = await req.json().catch(() => null);
    const parsed = KnowledgeBaseCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid knowledge base payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const knowledgeBase = getKnowledgeRepository().createKnowledgeBase(actor, parsed.data);
    const res = NextResponse.json({ success: true, knowledgeBase }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
