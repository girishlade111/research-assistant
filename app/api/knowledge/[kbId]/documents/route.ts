import { NextResponse } from "next/server";
import { KnowledgeDocumentIngestSchema, KnowledgeDocumentUpdateSchema } from "@/lib/core/validation";
import { SqliteAttachmentRepository } from "@/lib/engine/attachments/repository";
import { parseFile } from "@/lib/engine/file-parser";
import { getKnowledgeRepository } from "@/lib/engine/knowledge/repository";
import {
  indexDocumentEmbeddings,
  ingestDocumentToKnowledgeBase,
} from "@/lib/engine/knowledge/ingestion";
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

export async function GET(
  req: Request,
  context: { params: Promise<{ kbId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { kbId } = await context.params;
    const url = new URL(req.url);
    const includeArchived = url.searchParams.get("includeArchived") === "true";
    const search = url.searchParams.get("search")?.trim() || undefined;

    const documents = getKnowledgeRepository().listDocuments(actor, kbId, {
      includeArchived,
      search,
    });
    const res = NextResponse.json({ success: true, documents });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ kbId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    const { kbId } = await context.params;

    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const uploaded = formData.get("file");
      if (!uploaded || !(uploaded instanceof File)) {
        throw new ResearchError("Multipart field 'file' is required", "invalid_request", {
          statusCode: 400,
        });
      }
      const bytes = new Uint8Array(await uploaded.arrayBuffer());
      const parsedFile = await parseFile(uploaded);
      const att = new SqliteAttachmentRepository().storeAttachment(actor, {
        fileName: uploaded.name,
        mimeType: uploaded.type || "application/octet-stream",
        bytes,
        preExtractedText: parsedFile.content,
        truncated: parsedFile.truncated,
        pageCount: parsedFile.pageCount,
        processedPages: parsedFile.processedPages,
        width: parsedFile.width,
        height: parsedFile.height,
      });

      const genEmb = formData.get("generateEmbeddings") === "true";
      const allowPaid = formData.get("allowPaidEmbedding") === "true";
      const out = await ingestDocumentToKnowledgeBase(actor, {
        kbId,
        sourceType: "upload",
        attachmentId: att.id,
        title: (formData.get("title") as string | null) || uploaded.name,
        fileName: uploaded.name,
        mimeType: att.mimeType,
        contentText: att.extractedText || parsedFile.content,
        pageCount: att.pageCount,
        truncated: att.truncated,
        generateEmbeddings: genEmb,
        allowPaidEmbedding: allowPaid,
      });
      const res = NextResponse.json(
        { success: true, ...out, attachment: att },
        { status: out.duplicateReused ? 200 : 201 }
      );
      attachSessionCookie(res, access);
      return res;
    }

    const body = await req.json().catch(() => null);
    const parsed = KnowledgeDocumentIngestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid knowledge document payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const out = await ingestDocumentToKnowledgeBase(actor, {
      kbId,
      ...parsed.data,
    });
    const res = NextResponse.json(
      { success: true, ...out },
      { status: out.duplicateReused ? 200 : 201 }
    );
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
    const repo = getKnowledgeRepository();
    const kb = repo.requireKnowledgeBase(actor, kbId);

    const body = await req.json().catch(() => null);
    const parsed = KnowledgeDocumentUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid document update payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const doc = repo.getDocument(actor, parsed.data.documentId);
    if (!doc || doc.kbId !== kbId) {
      throw new ResearchError("Document not found in this knowledge base", "invalid_request", {
        statusCode: 404,
      });
    }

    if (parsed.data.action === "archive" || parsed.data.action === "restore") {
      const nextState = parsed.data.action === "archive" ? "ARCHIVED" : "READY";
      repo.db
        .prepare(
          "UPDATE knowledge_documents SET extraction_status = ?, updated_at = ? WHERE id = ? AND owner_scope = ?"
        )
        .run(nextState, new Date().toISOString(), doc.id, actor.ownerScope);
      const res = NextResponse.json({ success: true, document: repo.getDocument(actor, doc.id) });
      attachSessionCookie(res, access);
      return res;
    }

    if (parsed.data.action === "rename" && parsed.data.title) {
      const now = new Date().toISOString();
      repo.db
        .prepare("UPDATE knowledge_documents SET title = ?, updated_at = ? WHERE id = ? AND owner_scope = ?")
        .run(parsed.data.title.slice(0, 240), now, doc.id, actor.ownerScope);
      repo.db
        .prepare("UPDATE knowledge_chunks SET source_title = ? WHERE document_id = ? AND owner_scope = ?")
        .run(parsed.data.title.slice(0, 240), doc.id, actor.ownerScope);
      const res = NextResponse.json({ success: true, document: repo.getDocument(actor, doc.id) });
      attachSessionCookie(res, access);
      return res;
    }

    if (parsed.data.action === "generate_embeddings") {
      const chunks = repo.listDocumentChunks(actor, doc.id, doc.activeRevision);
      const embRes = await indexDocumentEmbeddings({
        actor,
        kb,
        documentId: doc.id,
        revision: doc.activeRevision,
        chunks,
        allowPaidEmbedding: parsed.data.allowPaidEmbedding,
        db: repo.db,
      });
      const res = NextResponse.json({
        success: true,
        document: repo.getDocument(actor, doc.id),
        embeddings: embRes,
      });
      attachSessionCookie(res, access);
      return res;
    }

    // Re-index or update content as a new transactional revision
    const ver = repo.getDocumentVersion(actor, doc.id, doc.activeRevision);
    const out = await ingestDocumentToKnowledgeBase(actor, {
      kbId,
      sourceType: parsed.data.contentText ? "pasted_text" : doc.sourceType,
      title: parsed.data.title ?? doc.title,
      mimeType: doc.mimeType,
      contentText: parsed.data.contentText ?? ver?.canonicalText,
      attachmentId: doc.attachmentId,
      noteId: doc.sourceType === "project_note" ? doc.resourceRefId : undefined,
      savedSourceId: doc.sourceType === "saved_source" ? doc.resourceRefId : undefined,
      researchId: doc.researchId,
      replaceDocumentId: doc.id,
      allowPaidEmbedding: parsed.data.allowPaidEmbedding,
    });
    const res = NextResponse.json({ success: true, ...out });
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
    const url = new URL(req.url);
    const documentId = url.searchParams.get("documentId")?.trim();
    if (!documentId) {
      throw new ResearchError("documentId query parameter is required", "invalid_request", {
        statusCode: 400,
      });
    }
    const repo = getKnowledgeRepository();
    const doc = repo.getDocument(actor, documentId);
    if (!doc || doc.kbId !== kbId) {
      throw new ResearchError("Document not found in knowledge base", "invalid_request", {
        statusCode: 404,
      });
    }
    const deleted = repo.deleteDocument(actor, documentId);
    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
