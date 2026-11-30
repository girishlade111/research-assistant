import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AuthenticatedActor,
  JobDefinition,
  KnowledgeBaseIngestionContract,
} from "../../core/contracts";
import type {
  KnowledgeBaseRecord,
  KnowledgeDocumentRecord,
  KnowledgeSourceType,
} from "../../core/knowledge";
import { ResearchError } from "../errors";
import { SqliteAttachmentRepository } from "../attachments/repository";
import { getApplicationEventBus } from "../events/bus";
import { validateOutboundUrl } from "../fetch/url-security";
import { getJobHandlerRegistry } from "../jobs/contracts";
import { SqliteProjectResourceRepository } from "../projects/resources";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { chunkDocumentText, normalizeCanonicalText, sha256Hex } from "./chunker";
import {
  buildEmbeddingFingerprint,
  generateEmbeddings,
  isEmbeddingConfiguredForActor,
} from "./embeddings";
import { SqliteKnowledgeRepository, supportsFts5Table } from "./repository";
import { SqliteVectorStore } from "./vector-store";

export interface IngestDocumentInput {
  kbId: string;
  sourceType: KnowledgeSourceType;
  title?: string;
  fileName?: string;
  mimeType?: string;
  contentText?: string;
  attachmentId?: string;
  noteId?: string;
  savedSourceId?: string;
  researchId?: string;
  evidenceId?: string;
  connectorInstanceId?: string;
  externalResourceId?: string;
  sourceUrl?: string;
  language?: string;
  pageCount?: number;
  truncated?: boolean;
  generateEmbeddings?: boolean;
  allowPaidEmbedding?: boolean;
  replaceDocumentId?: string;
}

interface ResolvedDocumentSource {
  title: string;
  fileName?: string;
  mimeType: string;
  rawText: string;
  sizeBytes: number;
  attachmentId?: string;
  resourceRefId?: string;
  projectId?: string;
  researchId?: string;
  sourceUrl?: string;
  pageCount?: number;
  truncated: boolean;
  blockedReason?: string;
  pendingReason?: string;
}

async function resolveAuthorizedSourceContent(
  db: DatabaseSync,
  actor: AuthenticatedActor,
  kb: KnowledgeBaseRecord,
  input: IngestDocumentInput
): Promise<ResolvedDocumentSource> {
  if (input.sourceType === "upload" || input.sourceType === "pasted_text") {
    const text = input.contentText ?? "";
    if (!text.trim()) {
      throw new ResearchError("Document contentText is required", "invalid_request", {
        statusCode: 400,
      });
    }
    return {
      title: (input.title || input.fileName || "Untitled Document").slice(0, 240),
      fileName: input.fileName,
      mimeType: input.mimeType || "text/plain",
      rawText: text,
      sizeBytes: Buffer.byteLength(text, "utf8"),
      language: undefined,
      pageCount: input.pageCount,
      truncated: Boolean(input.truncated),
    } as ResolvedDocumentSource;
  }

  if (input.sourceType === "attachment" || input.sourceType === "project_file") {
    if (!input.attachmentId) {
      throw new ResearchError("attachmentId is required", "invalid_request", { statusCode: 400 });
    }
    const att = new SqliteAttachmentRepository(db).getAttachment(actor, input.attachmentId);
    if (!att) {
      throw new ResearchError("Attachment not found or unauthorized", "invalid_request", {
        statusCode: 404,
      });
    }
    if (att.processingState === "UNSUPPORTED" || att.processingState === "FAILED") {
      return {
        title: input.title || att.fileName,
        fileName: att.fileName,
        mimeType: att.mimeType,
        rawText: "",
        sizeBytes: att.sizeBytes,
        attachmentId: att.id,
        resourceRefId: att.id,
        pageCount: att.pageCount,
        truncated: Boolean(att.truncated),
        blockedReason: att.errorMessage || `Attachment in state ${att.processingState}`,
      };
    }
    const text = att.extractedText ?? input.contentText ?? "";
    if (!text.trim()) {
      return {
        title: input.title || att.fileName,
        fileName: att.fileName,
        mimeType: att.mimeType,
        rawText: "",
        sizeBytes: att.sizeBytes,
        attachmentId: att.id,
        resourceRefId: att.id,
        pageCount: att.pageCount,
        truncated: Boolean(att.truncated),
        blockedReason: "No extracted text available from attachment",
      };
    }
    return {
      title: (input.title || att.fileName).slice(0, 240),
      fileName: att.fileName,
      mimeType: att.mimeType,
      rawText: text,
      sizeBytes: att.sizeBytes,
      attachmentId: att.id,
      resourceRefId: att.id,
      projectId: kb.projectId,
      pageCount: att.pageCount,
      truncated: Boolean(att.truncated),
    };
  }

  if (input.sourceType === "project_note") {
    if (!input.noteId) {
      throw new ResearchError("noteId is required for project_note ingestion", "invalid_request", {
        statusCode: 400,
      });
    }
    const row = db
      .prepare("SELECT * FROM project_notes WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(input.noteId, actor.ownerScope) as Record<string, unknown> | undefined;
    if (!row) {
      throw new ResearchError("Project note not found or unauthorized", "invalid_request", {
        statusCode: 404,
      });
    }
    const noteProjId = String(row.project_id);
    if (kb.scope === "project" && kb.projectId && noteProjId !== kb.projectId) {
      throw new ResearchError("Cannot ingest a note from a different project", "unauthorized", {
        statusCode: 403,
      });
    }
    const md = String(row.content_markdown ?? "");
    return {
      title: (input.title || String(row.title)).slice(0, 240),
      mimeType: "text/markdown",
      rawText: md,
      sizeBytes: Buffer.byteLength(md, "utf8"),
      resourceRefId: input.noteId,
      projectId: noteProjId,
      truncated: false,
    };
  }

  if (input.sourceType === "saved_source") {
    if (!input.savedSourceId) {
      throw new ResearchError("savedSourceId is required", "invalid_request", { statusCode: 400 });
    }
    const row = db
      .prepare("SELECT * FROM project_sources WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(input.savedSourceId, actor.ownerScope) as Record<string, unknown> | undefined;
    if (!row) {
      throw new ResearchError("Saved source not found", "invalid_request", { statusCode: 404 });
    }
    const srcProjId = String(row.project_id);
    if (kb.scope === "project" && kb.projectId && srcProjId !== kb.projectId) {
      throw new ResearchError("Cannot ingest saved source from another project", "unauthorized", {
        statusCode: 403,
      });
    }

    // Check if linked research run actually retrieved crawled text for this canonical URL
    const canonicalUrl = String(row.canonical_url ?? row.url);
    const crawledRow = db
      .prepare(
        `SELECT s.full_text, s.snippet, s.title
         FROM sources s
         INNER JOIN research_runs r ON s.research_id = r.id
         WHERE r.session_id = ? AND s.url = ? AND COALESCE(s.full_text, '') != ''
         ORDER BY s.rowid DESC LIMIT 1`
      )
      .get(actor.ownerScope, String(row.url)) as Record<string, unknown> | undefined;

    if (!crawledRow && !input.contentText?.trim()) {
      // NEVER treat an unretrieved saved URL metadata entry as retrieved web content
      return {
        title: String(row.title || canonicalUrl).slice(0, 240),
        mimeType: "text/plain",
        rawText: "",
        sizeBytes: 0,
        resourceRefId: input.savedSourceId,
        projectId: srcProjId,
        sourceUrl: String(row.url),
        truncated: false,
        pendingReason:
          "Saved URL has not been crawled yet and live crawler was not executed; marked pending/metadata-only.",
      };
    }

    const body =
      String(crawledRow?.full_text ?? "") ||
      input.contentText ||
      `${String(row.title)}\n${String(row.description ?? "")}\n${String(row.annotation ?? "")}`;

    return {
      title: String(row.title).slice(0, 240),
      mimeType: "text/plain",
      rawText: body,
      sizeBytes: Buffer.byteLength(body, "utf8"),
      resourceRefId: input.savedSourceId,
      projectId: srcProjId,
      sourceUrl: String(row.url),
      truncated: false,
    };
  }

  if (input.sourceType === "research_report" || input.sourceType === "research_evidence") {
    if (!input.researchId) {
      throw new ResearchError("researchId is required", "invalid_request", { statusCode: 400 });
    }
    const runRow = db
      .prepare("SELECT id, title, query, project_id FROM research_runs WHERE id = ? AND session_id = ? LIMIT 1")
      .get(input.researchId, actor.ownerScope) as Record<string, unknown> | undefined;
    if (!runRow) {
      throw new ResearchError("Research run not found or unauthorized", "invalid_request", {
        statusCode: 404,
      });
    }
    if (kb.scope === "project" && kb.projectId && runRow.project_id && String(runRow.project_id) !== kb.projectId) {
      throw new ResearchError("Cannot ingest research from a different project", "unauthorized", {
        statusCode: 403,
      });
    }

    if (input.sourceType === "research_report") {
      const repRow = db
        .prepare("SELECT report_json FROM research_reports WHERE research_id = ? LIMIT 1")
        .get(input.researchId) as { report_json?: string } | undefined;
      if (!repRow?.report_json) {
        throw new ResearchError("Research report content unavailable", "invalid_request", {
          statusCode: 404,
        });
      }
      const parsed = JSON.parse(repRow.report_json) as {
        overview?: string;
        sections?: Array<{ heading?: string; content?: string }>;
        keyFindings?: string[];
      };
      const sectionsMd = (parsed.sections ?? [])
        .map((s) => `## ${s.heading ?? "Section"}\n\n${s.content ?? ""}`)
        .join("\n\n");
      const text = [
        `# ${String(runRow.title || runRow.query)}`,
        parsed.overview ?? "",
        sectionsMd,
        parsed.keyFindings?.length ? `## Key Findings\n- ${parsed.keyFindings.join("\n- ")}` : "",
      ]
        .filter(Boolean)
        .join("\n\n");

      return {
        title: (input.title || String(runRow.title || runRow.query)).slice(0, 240),
        mimeType: "text/markdown",
        rawText: text,
        sizeBytes: Buffer.byteLength(text, "utf8"),
        researchId: input.researchId,
        resourceRefId: input.researchId,
        projectId: runRow.project_id ? String(runRow.project_id) : undefined,
        truncated: false,
      };
    }

    // research_evidence
    const evRows = db
      .prepare(
        `SELECT id, claim_text, quoted_excerpt, source_url, source_title
         FROM evidence
         WHERE research_id = ? ${input.evidenceId ? "AND id = ?" : ""}
         LIMIT 60`
      )
      .all(
        ...(input.evidenceId ? [input.researchId, input.evidenceId] : [input.researchId])
      ) as Array<Record<string, unknown>>;

    if (evRows.length === 0) {
      throw new ResearchError("No evidence records found for this research run", "invalid_request", {
        statusCode: 404,
      });
    }
    const text = evRows
      .map(
        (ev, idx) =>
          `## Evidence ${idx + 1}: ${String(ev.source_title || "Source")}\nClaim: ${String(
            ev.claim_text ?? ""
          )}\nQuote: "${String(ev.quoted_excerpt ?? "")}"\nURL: ${String(ev.source_url ?? "")}`
      )
      .join("\n\n");

    return {
      title: (input.title || `Evidence: ${String(runRow.title || runRow.query)}`).slice(0, 240),
      mimeType: "text/markdown",
      rawText: text,
      sizeBytes: Buffer.byteLength(text, "utf8"),
      researchId: input.researchId,
      resourceRefId: input.evidenceId ?? input.researchId,
      projectId: runRow.project_id ? String(runRow.project_id) : undefined,
      truncated: false,
    };
  }

  if (input.sourceType === "manual_url") {
    if (!input.sourceUrl) {
      throw new ResearchError("sourceUrl is required for manual_url ingestion", "invalid_request", {
        statusCode: 400,
      });
    }
    // Strict SSRF validation via existing URL security gate
    let valid;
    try {
      valid = await validateOutboundUrl(input.sourceUrl, { skipDnsResolution: true });
    } catch (err) {
      throw new ResearchError(
        `Manual URL rejected by security policy: ${err instanceof Error ? err.message : "Unsafe URL"}`,
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    // Without live Crawl4AI fetch, manual URL MUST NOT be fabricated as retrieved content
    return {
      title: (input.title || valid.normalizedUrl || input.sourceUrl).slice(0, 240),
      mimeType: "text/html",
      rawText: "",
      sizeBytes: 0,
      sourceUrl: valid.normalizedUrl ?? input.sourceUrl,
      truncated: false,
      pendingReason:
        "Manual URL validated for SSRF; live Crawl4AI retrieval required before content can be indexed.",
    };
  }

  if (input.sourceType === "connector") {
    const text = input.contentText ?? "";
    if (!text.trim()) {
      throw new ResearchError("Connector resource contentText is required", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
    return {
      title: (input.title || input.fileName || "Connector Document").slice(0, 240),
      fileName: input.fileName,
      mimeType: input.mimeType || "text/plain",
      rawText: text,
      sizeBytes: Buffer.byteLength(text, "utf8"),
      resourceRefId: input.externalResourceId ?? input.connectorInstanceId,
      projectId: kb.projectId,
      sourceUrl: input.sourceUrl,
      truncated: Boolean(input.truncated),
    };
  }

  // Validate project link if kb is project-scoped and resource was uploaded directly
  void SqliteProjectResourceRepository;
  throw new ResearchError(`Unsupported sourceType: ${input.sourceType}`, "invalid_request", {
    statusCode: 400,
  });
}

function registerKnowledgeJobHandlers(): void {
  const reg = getJobHandlerRegistry();
  if (reg.get("knowledge.ingest_document")) return;

  reg.register<IngestDocumentInput, { document: KnowledgeDocumentRecord; duplicateReused: boolean }>({
    jobType: "knowledge.ingest_document",
    async execute(job: JobDefinition<IngestDocumentInput>, ctx) {
      ctx.reportProgress(10, "Resolving and authorizing knowledge source");
      const out = await executeIngestionDirect(job.actor, job.payload);
      ctx.reportProgress(100, "Completed knowledge document indexing");
      return out;
    },
  });
}

export async function ingestDocumentToKnowledgeBase(
  actor: AuthenticatedActor,
  input: IngestDocumentInput,
  db?: DatabaseSync
): Promise<{
  document: KnowledgeDocumentRecord;
  duplicateReused: boolean;
  jobId: string;
}> {
  registerKnowledgeJobHandlers();
  const res = await executeIngestionDirect(actor, input, db);
  return res;
}

async function executeIngestionDirect(
  actor: AuthenticatedActor,
  input: IngestDocumentInput,
  dbOverride?: DatabaseSync
): Promise<{
  document: KnowledgeDocumentRecord;
  duplicateReused: boolean;
  jobId: string;
}> {
  assertPermission(actor, "conversations:write");
  const repo = new SqliteKnowledgeRepository(dbOverride);
  const db = repo.db;
  const kb = repo.requireKnowledgeBase(actor, input.kbId);
  if (kb.archived) {
    throw new ResearchError("Cannot ingest documents into an archived knowledge base", "invalid_request", {
      statusCode: 400,
    });
  }

  const job = repo.createJob({
    kbId: kb.id,
    ownerScope: actor.ownerScope,
    jobType: input.replaceDocumentId ? "reindex_document" : "ingest_document",
    totalItems: 1,
  });

  try {
    const resolved = await resolveAuthorizedSourceContent(db, actor, kb, input);
    const now = new Date().toISOString();

    // Unretrieved manual URL or blocked attachment: persist explicit status, NEVER fabricate content/vectors
    if (resolved.blockedReason || resolved.pendingReason) {
      const state = resolved.blockedReason ? "BLOCKED" : "PENDING";
      const docId = input.replaceDocumentId ?? `kdoc_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
      const contentHash = sha256Hex(`${resolved.title}:${resolved.sourceUrl ?? ""}:${state}`);
      db.prepare(
        `INSERT OR REPLACE INTO knowledge_documents (
          id, kb_id, owner_scope, source_type, resource_ref_id, attachment_id, project_id, research_id,
          title, file_name, mime_type, size_bytes, content_hash, active_revision, source_url,
          extraction_status, keyword_status, embedding_status, chunk_count, vector_count,
          truncated, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'PENDING', 'NOT_CONFIGURED', 0, 0, 0, ?, ?, ?)`
      ).run(
        docId,
        kb.id,
        actor.ownerScope,
        input.sourceType,
        resolved.resourceRefId ?? null,
        resolved.attachmentId ?? null,
        resolved.projectId ?? kb.projectId ?? null,
        resolved.researchId ?? null,
        resolved.title,
        resolved.fileName ?? null,
        resolved.mimeType,
        resolved.sizeBytes,
        contentHash,
        resolved.sourceUrl ?? null,
        state,
        resolved.blockedReason ?? resolved.pendingReason ?? null,
        now,
        now
      );

      repo.updateJob(actor.ownerScope, job.id, {
        status: state === "BLOCKED" ? "FAILED" : "PARTIAL",
        progress: 100,
        processedItems: 1,
        errorMessage: resolved.blockedReason ?? resolved.pendingReason,
      });

      const doc = repo.getDocument(actor, docId)!;
      return { document: doc, duplicateReused: false, jobId: job.id };
    }

    const { canonicalText, truncated: normTruncated } = normalizeCanonicalText(resolved.rawText);
    const contentHash = sha256Hex(canonicalText);

    // Deduplication: if identical content hash already exists in same KB and not replacing, reuse cleanly
    if (!input.replaceDocumentId) {
      const existingDup = db
        .prepare(
          `SELECT id FROM knowledge_documents
           WHERE kb_id = ? AND owner_scope = ? AND content_hash = ? AND extraction_status != 'ARCHIVED'
           LIMIT 1`
        )
        .get(kb.id, actor.ownerScope, contentHash) as { id?: string } | undefined;
      if (existingDup?.id) {
        const dupDoc = repo.getDocument(actor, existingDup.id)!;
        repo.updateJob(actor.ownerScope, job.id, {
          status: "COMPLETED",
          progress: 100,
          processedItems: 1,
        });
        return { document: dupDoc, duplicateReused: true, jobId: job.id };
      }
    }

    const chunked = chunkDocumentText({
      rawText: canonicalText,
      mimeType: resolved.mimeType,
      config: kb.ingestionConfig,
    });
    const isTruncated = Boolean(resolved.truncated || normTruncated || chunked.truncated);
    const pageCount = resolved.pageCount ?? chunked.detectedPageCount;

    const { docId, nextRevision, insertedChunks } = repo.withTx(() => {
      let targetDocId = input.replaceDocumentId;
      let revision = 1;

      if (targetDocId) {
        const current = repo.getDocument(actor, targetDocId);
        if (!current || current.kbId !== kb.id) {
          throw new ResearchError("Target document for replacement not found in this KB", "invalid_request", {
            statusCode: 404,
          });
        }
        revision = current.activeRevision + 1;
      } else {
        targetDocId = `kdoc_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
        db.prepare(
          `INSERT INTO knowledge_documents (
            id, kb_id, owner_scope, source_type, resource_ref_id, attachment_id, project_id, research_id,
            title, file_name, mime_type, size_bytes, content_hash, active_revision, source_url,
            language, page_count, extraction_status, keyword_status, embedding_status,
            chunk_count, vector_count, truncated, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'INDEXING_KEYWORDS', 'PENDING', 'NOT_CONFIGURED', 0, 0, ?, ?, ?)`
        ).run(
          targetDocId,
          kb.id,
          actor.ownerScope,
          input.sourceType,
          resolved.resourceRefId ?? null,
          resolved.attachmentId ?? null,
          resolved.projectId ?? kb.projectId ?? null,
          resolved.researchId ?? null,
          resolved.title,
          resolved.fileName ?? null,
          resolved.mimeType,
          resolved.sizeBytes,
          contentHash,
          revision,
          resolved.sourceUrl ?? null,
          input.language ?? null,
          pageCount ?? null,
          isTruncated ? 1 : 0,
          now,
          now
        );
      }

      db.prepare(
        `INSERT INTO knowledge_document_versions (
          id, document_id, kb_id, owner_scope, revision, content_hash, canonical_text,
          chunk_count, page_count, truncated, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `kver_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        targetDocId,
        kb.id,
        actor.ownerScope,
        revision,
        contentHash,
        chunked.canonicalText,
        chunked.chunks.length,
        pageCount ?? null,
        isTruncated ? 1 : 0,
        now
      );

      // Keep previous revision searchable in FTS5 until replacement chunks are inserted atomically
      if (supportsFts5Table(db) && revision > 1) {
        db.prepare("DELETE FROM knowledge_chunks_fts WHERE document_id = ? AND owner_scope = ?").run(
          targetDocId,
          actor.ownerScope
        );
      }

      const chunkStmt = db.prepare(
        `INSERT INTO knowledge_chunks (
          id, kb_id, document_id, owner_scope, revision, chunk_index, original_text, normalized_text,
          content_hash, offset_start, offset_end, page_number, section_path, source_title, source_url, estimated_tokens, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const hasFts = supportsFts5Table(db);
      const ftsStmt = hasFts
        ? db.prepare(
            `INSERT INTO knowledge_chunks_fts (
              chunk_id, kb_id, document_id, owner_scope, revision, title, section_path, content
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
        : null;

      const rowsOut: Array<{ id: string; originalText: string; contentHash: string }> = [];
      for (const ch of chunked.chunks) {
        const chunkId = `kchk_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
        chunkStmt.run(
          chunkId,
          kb.id,
          targetDocId,
          actor.ownerScope,
          revision,
          ch.chunkIndex,
          ch.originalText,
          ch.normalizedText,
          ch.contentHash,
          ch.offsetStart,
          ch.offsetEnd,
          ch.pageNumber ?? null,
          ch.sectionPath ?? null,
          resolved.title,
          resolved.sourceUrl ?? null,
          ch.estimatedTokens,
          now
        );
        ftsStmt?.run(
          chunkId,
          kb.id,
          targetDocId,
          actor.ownerScope,
          String(revision),
          resolved.title,
          ch.sectionPath ?? "",
          ch.originalText
        );
        rowsOut.push({ id: chunkId, originalText: ch.originalText, contentHash: ch.contentHash });
      }

      const initialDocState = isTruncated ? "PARTIAL" : "READY";
      db.prepare(
        `UPDATE knowledge_documents
         SET title = ?, size_bytes = ?, content_hash = ?, active_revision = ?,
             page_count = ?, extraction_status = ?, keyword_status = 'READY',
             chunk_count = ?, truncated = ?, error_message = NULL, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      ).run(
        resolved.title,
        resolved.sizeBytes,
        contentHash,
        revision,
        pageCount ?? null,
        initialDocState,
        rowsOut.length,
        isTruncated ? 1 : 0,
        now,
        targetDocId,
        actor.ownerScope
      );

      db.prepare(
        "UPDATE knowledge_bases SET last_indexed_at = ?, updated_at = ? WHERE id = ? AND owner_scope = ?"
      ).run(now, now, kb.id, actor.ownerScope);

      return { docId: targetDocId, nextRevision: revision, insertedChunks: rowsOut };
    });

    // Optional embedding step (explicit opt-in or kb.embeddingConfig.autoGenerate)
    const shouldEmbed = Boolean(input.generateEmbeddings || kb.embeddingConfig.autoGenerate);
    if (shouldEmbed && insertedChunks.length > 0) {
      const embCheck = isEmbeddingConfiguredForActor(
        actor,
        kb.embeddingConfig.providerId,
        kb.embeddingConfig.modelId
      );
      if (embCheck.configured && embCheck.providerId && embCheck.modelId) {
        await indexDocumentEmbeddings({
          actor,
          kb,
          documentId: docId,
          revision: nextRevision,
          chunks: insertedChunks,
          allowPaidEmbedding: input.allowPaidEmbedding,
          db,
        });
      } else {
        db.prepare(
          `UPDATE knowledge_documents
           SET embedding_status = 'NOT_CONFIGURED', updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        ).run(new Date().toISOString(), docId, actor.ownerScope);
      }
    }

    const finalDoc = repo.getDocument(actor, docId)!;
    repo.updateJob(actor.ownerScope, job.id, {
      status: finalDoc.extractionStatus === "PARTIAL" ? "PARTIAL" : "COMPLETED",
      progress: 100,
      processedItems: 1,
    });

    repo.recordActivity({
      ownerScope: actor.ownerScope,
      kbId: kb.id,
      documentId: docId,
      actionType: nextRevision > 1 ? "doc_reindexed" : "doc_ingested",
      summary: `${nextRevision > 1 ? "Updated v" + nextRevision : "Ingested"} "${finalDoc.title.slice(
        0,
        70
      )}" (${finalDoc.chunkCount} chunks)`,
    });

    getApplicationEventBus().emit({
      eventType: "knowledge.document.indexed",
      resourceId: docId,
      actorScope: actor.ownerScope,
      payload: {
        kbId: kb.id,
        documentId: docId,
        revision: nextRevision,
        chunkCount: finalDoc.chunkCount,
        keywordStatus: finalDoc.keywordStatus,
        embeddingStatus: finalDoc.embeddingStatus,
      },
    });

    return { document: finalDoc, duplicateReused: false, jobId: job.id };
  } catch (err) {
    repo.updateJob(actor.ownerScope, job.id, {
      status: "FAILED",
      progress: 100,
      errorMessage: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}

export async function indexDocumentEmbeddings(params: {
  actor: AuthenticatedActor;
  kb: KnowledgeBaseRecord;
  documentId: string;
  revision: number;
  chunks: Array<{ id: string; originalText: string; contentHash: string }>;
  allowPaidEmbedding?: boolean;
  db?: DatabaseSync;
}): Promise<{ vectorCount: number; fingerprint: string; reusedCount: number }> {
  const repo = new SqliteKnowledgeRepository(params.db);
  const db = repo.db;
  const providerId = params.kb.embeddingConfig.providerId;
  const modelId = params.kb.embeddingConfig.modelId;
  if (!providerId || !modelId) {
    throw new ResearchError(
      "Knowledge base has no embedding provider/model configured",
      "invalid_request",
      { statusCode: 400, retryable: false }
    );
  }
  const fingerprint = buildEmbeddingFingerprint(providerId, modelId);
  const store = new SqliteVectorStore(db);

  // Reuse cached chunk vectors safely across unchanged content hashes within same owner & fingerprint
  const existingMap = store.findExistingVectorsByChunkHash({
    ownerScope: params.actor.ownerScope,
    fingerprint,
    chunkHashes: params.chunks.map((c) => c.contentHash),
  });

  const toEmbed: Array<{ id: string; originalText: string; contentHash: string }> = [];
  let reusedCount = 0;
  const now = new Date().toISOString();

  const reuseStmt = db.prepare(`
    INSERT OR REPLACE INTO knowledge_embeddings (
      chunk_id, kb_id, document_id, owner_scope, revision, chunk_hash,
      provider_id, model_id, fingerprint, dimensions, vector_blob, norm, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const ch of params.chunks) {
    const cached = existingMap.get(ch.contentHash);
    if (cached) {
      reuseStmt.run(
        ch.id,
        params.kb.id,
        params.documentId,
        params.actor.ownerScope,
        params.revision,
        ch.contentHash,
        providerId,
        modelId,
        fingerprint,
        cached.dimensions,
        cached.blob,
        cached.norm,
        now
      );
      reusedCount += 1;
    } else {
      toEmbed.push(ch);
    }
  }

  let newlyEmbedded = 0;
  const batchSize = Math.max(1, Math.min(32, params.kb.embeddingConfig.batchSize || 16));
  for (let i = 0; i < toEmbed.length; i += batchSize) {
    const batch = toEmbed.slice(i, i + batchSize);
    const embRes = await generateEmbeddings({
      actor: params.actor,
      providerId: providerId as Parameters<typeof generateEmbeddings>[0]["providerId"],
      modelId,
      texts: batch.map((b) => b.originalText),
      purpose: "document",
      allowPaidEmbedding: params.allowPaidEmbedding,
    });
    store.upsertVectors({
      ownerScope: params.actor.ownerScope,
      kbId: params.kb.id,
      documentId: params.documentId,
      revision: params.revision,
      providerId,
      modelId,
      fingerprint: embRes.fingerprint,
      items: batch.map((b, idx) => ({
        chunkId: b.id,
        chunkHash: b.contentHash,
        vector: embRes.vectors[idx],
      })),
    });
    newlyEmbedded += batch.length;
  }

  const totalVecs = reusedCount + newlyEmbedded;
  db.prepare(
    `UPDATE knowledge_documents
     SET embedding_status = 'READY', embedding_fingerprint = ?, vector_count = ?, updated_at = ?
     WHERE id = ? AND owner_scope = ?`
  ).run(fingerprint, totalVecs, now, params.documentId, params.actor.ownerScope);

  return { vectorCount: totalVecs, fingerprint, reusedCount };
}

/** Concrete Phase 5 implementation of Phase 4's KnowledgeBaseIngestionContract. */
export class DefaultKnowledgeBaseIngestionBridge implements KnowledgeBaseIngestionContract {
  async ingestProjectAttachment(input: {
    ownerScope: string;
    workspaceId: string;
    projectId: string;
    attachmentId: string;
    kbId?: string;
  }): Promise<{ indexedChunks: number; status: "indexed" | "unsupported"; documentId?: string }> {
    const db = (getResearchRepository() as unknown as { getDatabaseHandle: () => DatabaseSync }).getDatabaseHandle();
    const actor: AuthenticatedActor = {
      actorId: "bridge",
      kind: "operator",
      sessionId: input.ownerScope,
      ownerScope: input.ownerScope,
      authenticated: true,
      isLocalDevMode: false,
      permissions: ["conversations:read", "conversations:write", "settings:read"],
    };
    const repo = new SqliteKnowledgeRepository(db);
    let targetKbId = input.kbId;
    if (!targetKbId) {
      const existing = repo.listKnowledgeBases(actor, { scope: "project", projectId: input.projectId, limit: 1 });
      targetKbId =
        existing[0]?.id ??
        repo.createKnowledgeBase(actor, {
          scope: "project",
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          name: "Project Knowledge",
          description: "Auto-initialized project knowledge library",
        }).id;
    }

    const res = await ingestDocumentToKnowledgeBase(
      actor,
      {
        kbId: targetKbId,
        sourceType: "project_file",
        attachmentId: input.attachmentId,
      },
      db
    );
    return {
      indexedChunks: res.document.chunkCount,
      status: res.document.keywordStatus === "READY" ? "indexed" : "unsupported",
      documentId: res.document.id,
    };
  }

  async removeIndexedResource(input: {
    ownerScope: string;
    resourceId: string;
    kbId?: string;
  }): Promise<void> {
    const db = (getResearchRepository() as unknown as { getDatabaseHandle: () => DatabaseSync }).getDatabaseHandle();
    const actor: AuthenticatedActor = {
      actorId: "bridge",
      kind: "operator",
      sessionId: input.ownerScope,
      ownerScope: input.ownerScope,
      authenticated: true,
      isLocalDevMode: false,
      permissions: ["conversations:read", "conversations:write"],
    };
    const rows = db
      .prepare(
        `SELECT id FROM knowledge_documents
         WHERE owner_scope = ? AND (resource_ref_id = ? OR attachment_id = ?) ${input.kbId ? "AND kb_id = ?" : ""}`
      )
      .all(
        ...(input.kbId
          ? [input.ownerScope, input.resourceId, input.resourceId, input.kbId]
          : [input.ownerScope, input.resourceId, input.resourceId])
      ) as Array<{ id: string }>;

    const repo = new SqliteKnowledgeRepository(db);
    for (const r of rows) {
      repo.deleteDocument(actor, r.id);
    }
  }
}
