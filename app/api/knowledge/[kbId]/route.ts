import { NextResponse } from "next/server";
import { KnowledgeBaseUpdateSchema } from "@/lib/core/validation";
import { getKnowledgeRepository } from "@/lib/engine/knowledge/repository";
import { indexDocumentEmbeddings } from "@/lib/engine/knowledge/ingestion";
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
  context: { params: Promise<{ kbId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { kbId } = await context.params;
    const repo = getKnowledgeRepository();
    const knowledgeBase = repo.requireKnowledgeBase(actor, kbId);
    const stats = repo.getKnowledgeBaseStats(actor, kbId);
    const documents = repo.listDocuments(actor, kbId, { includeArchived: true });
    const activity = repo.listActivity(actor, kbId, 25);
    const jobs = repo.listJobs(actor, kbId, 15);

    const res = NextResponse.json({
      success: true,
      knowledgeBase,
      stats,
      documents,
      activity,
      jobs,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ kbId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { kbId } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = KnowledgeBaseUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid knowledge base update",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const repo = getKnowledgeRepository();
    if (parsed.data.action === "duplicate") {
      const cloned = repo.duplicateKnowledgeBase(actor, kbId, parsed.data.duplicateName);
      const res = NextResponse.json({ success: true, knowledgeBase: cloned }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    if (parsed.data.action === "reindex") {
      const kb = repo.requireKnowledgeBase(actor, kbId);
      const docs = repo.listDocuments(actor, kbId).slice(0, 20);
      let indexedDocs = 0;
      for (const doc of docs) {
        if (kb.embeddingConfig.providerId && kb.embeddingConfig.modelId) {
          const chunks = repo.listDocumentChunks(actor, doc.id, doc.activeRevision);
          await indexDocumentEmbeddings({
            actor,
            kb,
            documentId: doc.id,
            revision: doc.activeRevision,
            chunks,
            allowPaidEmbedding: true,
          });
          indexedDocs += 1;
        }
      }
      const res = NextResponse.json({
        success: true,
        knowledgeBase: repo.requireKnowledgeBase(actor, kbId),
        reindexedDocuments: indexedDocs,
      });
      attachSessionCookie(res, access);
      return res;
    }

    const { action: _act, duplicateName: _dn, ...patchFields } = parsed.data;
    void _act;
    void _dn;
    const knowledgeBase = repo.updateKnowledgeBase(actor, kbId, patchFields);
    if (!knowledgeBase) {
      throw new ResearchError("Knowledge base not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ success: true, knowledgeBase });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ kbId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { kbId } = await context.params;
    const deleted = getKnowledgeRepository().deleteKnowledgeBase(actor, kbId);
    if (!deleted) {
      throw new ResearchError("Knowledge base not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ success: true, deleted: true });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
