import { NextResponse } from "next/server";
import { getKnowledgeRepository } from "@/lib/engine/knowledge/repository";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ kbId: string; docId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { kbId, docId } = await context.params;
    const repo = getKnowledgeRepository();
    repo.requireKnowledgeBase(actor, kbId);
    const document = repo.getDocument(actor, docId);
    if (!document || document.kbId !== kbId) {
      throw new ResearchError("Document not found", "invalid_request", { statusCode: 404 });
    }
    const url = new URL(req.url);
    const revParam = url.searchParams.get("revision");
    const revision = revParam ? Number.parseInt(revParam, 10) : document.activeRevision;

    const version = repo.getDocumentVersion(actor, docId, revision);
    const chunks = repo.listDocumentChunks(actor, docId, revision);

    const res = NextResponse.json({
      success: true,
      document,
      revision,
      previewText: version?.canonicalText.slice(0, 16_000) ?? "",
      chunks,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
