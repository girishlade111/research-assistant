import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import {
  createDefaultKnowledgeSettings,
  type KnowledgeActivityRecord,
  type KnowledgeBaseRecord,
  type KnowledgeBaseStats,
  type KnowledgeChunkRecord,
  type KnowledgeDocumentRecord,
  type KnowledgeDocumentVersionRecord,
  type KnowledgeEmbeddingConfig,
  type KnowledgeIngestionConfig,
  type KnowledgeIngestionJobRecord,
  type KnowledgeJobStatus,
  type KnowledgeRetrievalConfig,
  type KnowledgeScope,
} from "../../core/knowledge";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { SqliteWorkspaceRepository } from "../workspaces/repository";
import { SqliteProjectRepository } from "../projects/repository";
import { buildEmbeddingFingerprint } from "./embeddings";

function getDbHandle(db?: DatabaseSync): DatabaseSync {
  if (db) return db;
  const repo = getResearchRepository() as unknown as {
    getDatabaseHandle?: () => DatabaseSync;
  };
  if (typeof repo?.getDatabaseHandle !== "function") {
    throw new ResearchError("SQLite repository unavailable", "persistence_failure");
  }
  return repo.getDatabaseHandle();
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function supportsFts5Table(db: DatabaseSync): boolean {
  try {
    const row = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'knowledge_chunks_fts'")
      .get() as { name?: string } | undefined;
    return Boolean(row?.name);
  } catch {
    return false;
  }
}

function mapKnowledgeBaseRow(db: DatabaseSync, row: Record<string, unknown>): KnowledgeBaseRecord {
  const defaults = createDefaultKnowledgeSettings();
  const id = String(row.id);
  const emb = safeJsonParse<Partial<KnowledgeEmbeddingConfig>>(row.embedding_config_json, {});
  const ret = safeJsonParse<Partial<KnowledgeRetrievalConfig>>(row.retrieval_config_json, {});
  const ing = safeJsonParse<Partial<KnowledgeIngestionConfig>>(row.ingestion_config_json, {});

  const counts = db
    .prepare(
      `SELECT
         COUNT(*) AS doc_count,
         COALESCE(SUM(chunk_count), 0) AS chunk_sum,
         COALESCE(SUM(vector_count), 0) AS vec_sum
       FROM knowledge_documents
       WHERE kb_id = ? AND extraction_status != 'ARCHIVED'`
    )
    .get(id) as { doc_count?: number; chunk_sum?: number; vec_sum?: number } | undefined;

  const fingerprint =
    emb.providerId && emb.modelId ? buildEmbeddingFingerprint(emb.providerId, emb.modelId) : undefined;

  return {
    id,
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    scope: String(row.scope) as KnowledgeScope,
    ...(row.workspace_id ? { workspaceId: String(row.workspace_id) } : {}),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    name: String(row.name),
    description: String(row.description ?? ""),
    icon: String(row.icon ?? "database"),
    color: String(row.color ?? "#6366f1"),
    tags: safeJsonParse<string[]>(row.tags_json, []),
    favorite: Boolean(row.favorite),
    archived: Boolean(row.archived),
    ...(row.archived_at ? { archivedAt: String(row.archived_at) } : {}),
    embeddingConfig: { ...defaults.embeddingConfig, ...emb, ...(fingerprint ? { fingerprint } : {}) },
    retrievalConfig: { ...defaults.retrievalConfig, ...ret },
    ingestionConfig: { ...defaults.ingestionConfig, ...ing },
    status: String(row.status ?? "active") as KnowledgeBaseRecord["status"],
    documentCount: Number(counts?.doc_count ?? 0),
    chunkCount: Number(counts?.chunk_sum ?? 0),
    vectorCount: Number(counts?.vec_sum ?? 0),
    ...(row.last_indexed_at ? { lastIndexedAt: String(row.last_indexed_at) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapKnowledgeDocumentRow(row: Record<string, unknown>): KnowledgeDocumentRecord {
  return {
    id: String(row.id),
    kbId: String(row.kb_id),
    ownerScope: String(row.owner_scope),
    sourceType: String(row.source_type) as KnowledgeDocumentRecord["sourceType"],
    ...(row.resource_ref_id ? { resourceRefId: String(row.resource_ref_id) } : {}),
    ...(row.attachment_id ? { attachmentId: String(row.attachment_id) } : {}),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    ...(row.research_id ? { researchId: String(row.research_id) } : {}),
    title: String(row.title),
    ...(row.file_name ? { fileName: String(row.file_name) } : {}),
    mimeType: String(row.mime_type ?? "text/plain"),
    sizeBytes: Number(row.size_bytes ?? 0),
    contentHash: String(row.content_hash),
    activeRevision: Number(row.active_revision ?? 1),
    ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
    ...(row.language ? { language: String(row.language) } : {}),
    ...(row.page_count !== null && row.page_count !== undefined
      ? { pageCount: Number(row.page_count) }
      : {}),
    extractionStatus: String(row.extraction_status) as KnowledgeDocumentRecord["extractionStatus"],
    keywordStatus: String(row.keyword_status) as KnowledgeDocumentRecord["keywordStatus"],
    embeddingStatus: String(row.embedding_status) as KnowledgeDocumentRecord["embeddingStatus"],
    ...(row.embedding_fingerprint ? { embeddingFingerprint: String(row.embedding_fingerprint) } : {}),
    chunkCount: Number(row.chunk_count ?? 0),
    vectorCount: Number(row.vector_count ?? 0),
    truncated: Boolean(row.truncated),
    ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
    ...(row.metadata_json
      ? {
          metadata: safeJsonParse<Record<string, string | number | boolean | null>>(
            row.metadata_json,
            {}
          ),
        }
      : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function mapKnowledgeChunkRow(row: Record<string, unknown>): KnowledgeChunkRecord {
  return {
    id: String(row.id),
    kbId: String(row.kb_id),
    documentId: String(row.document_id),
    revision: Number(row.revision ?? 1),
    chunkIndex: Number(row.chunk_index ?? 0),
    originalText: String(row.original_text),
    normalizedText: String(row.normalized_text),
    contentHash: String(row.content_hash),
    offsetStart: Number(row.offset_start ?? 0),
    offsetEnd: Number(row.offset_end ?? 0),
    ...(row.page_number !== null && row.page_number !== undefined
      ? { pageNumber: Number(row.page_number) }
      : {}),
    ...(row.section_path ? { sectionPath: String(row.section_path) } : {}),
    sourceTitle: String(row.source_title ?? ""),
    ...(row.source_url ? { sourceUrl: String(row.source_url) } : {}),
    estimatedTokens: Number(row.estimated_tokens ?? 0),
    createdAt: String(row.created_at),
  };
}

export class SqliteKnowledgeRepository {
  readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
    this.recoverStaleRunningJobs();
  }

  withTx<T>(fn: () => T): T {
    const outer = this.txDepth === 0;
    if (outer) this.db.exec("BEGIN IMMEDIATE");
    this.txDepth += 1;
    try {
      const result = fn();
      this.txDepth -= 1;
      if (outer) this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.txDepth -= 1;
      if (outer) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // ignore
        }
      }
      throw err;
    }
  }

  /** Prevents interrupted ingestion jobs from staying permanently RUNNING after restart. */
  private recoverStaleRunningJobs(): void {
    try {
      const cutoff = new Date(Date.now() - 5 * 60_000).toISOString();
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE knowledge_index_jobs
           SET status = 'FAILED', error_message = COALESCE(error_message, 'Interrupted during worker shutdown; retryable'), updated_at = ?, completed_at = ?
           WHERE status = 'RUNNING' AND updated_at < ?`
        )
        .run(now, now, cutoff);
    } catch {
      // Ignore if table not yet migrated in legacy DB tests
    }
  }

  recordActivity(input: {
    ownerScope: string;
    kbId: string;
    documentId?: string;
    actionType: string;
    summary: string;
  }): void {
    const id = `kact_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO knowledge_activities (id, owner_scope, kb_id, document_id, action_type, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.ownerScope,
        input.kbId,
        input.documentId ?? null,
        input.actionType,
        input.summary.slice(0, 240),
        now
      );
  }

  listActivity(actor: AuthenticatedActor, kbId: string, limit: number = 25): KnowledgeActivityRecord[] {
    this.requireKnowledgeBase(actor, kbId);
    const rows = this.db
      .prepare(
        `SELECT * FROM knowledge_activities
         WHERE owner_scope = ? AND kb_id = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(actor.ownerScope, kbId, Math.max(1, Math.min(100, limit))) as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      id: String(r.id),
      ownerScope: String(r.owner_scope),
      kbId: String(r.kb_id),
      ...(r.document_id ? { documentId: String(r.document_id) } : {}),
      actionType: String(r.action_type),
      summary: String(r.summary),
      createdAt: String(r.created_at),
    }));
  }

  createKnowledgeBase(
    actor: AuthenticatedActor,
    input: {
      scope?: KnowledgeScope;
      workspaceId?: string;
      projectId?: string;
      name: string;
      description?: string;
      icon?: string;
      color?: string;
      tags?: string[];
      embeddingConfig?: Partial<KnowledgeEmbeddingConfig>;
      retrievalConfig?: Partial<KnowledgeRetrievalConfig>;
      ingestionConfig?: Partial<KnowledgeIngestionConfig>;
    }
  ): KnowledgeBaseRecord {
    assertPermission(actor, "conversations:write");
    const scope = input.scope ?? "personal";
    let resolvedWorkspaceId = input.workspaceId ?? null;
    let resolvedProjectId = input.projectId ?? null;

    if (scope === "project") {
      if (!resolvedProjectId) {
        throw new ResearchError("projectId is required for project-scoped knowledge base", "invalid_request", {
          statusCode: 400,
        });
      }
      const proj = new SqliteProjectRepository(this.db).requireProject(actor, resolvedProjectId);
      resolvedWorkspaceId = proj.workspaceId;
    } else if (scope === "workspace") {
      if (!resolvedWorkspaceId) {
        throw new ResearchError("workspaceId is required for workspace-scoped knowledge base", "invalid_request", {
          statusCode: 400,
        });
      }
      new SqliteWorkspaceRepository(this.db).requireWorkspace(actor, resolvedWorkspaceId);
      resolvedProjectId = null;
    } else {
      resolvedWorkspaceId = null;
      resolvedProjectId = null;
    }

    const defaults = createDefaultKnowledgeSettings();
    const emb = { ...defaults.embeddingConfig, ...(input.embeddingConfig ?? {}) };
    if (emb.providerId && emb.modelId) {
      emb.fingerprint = buildEmbeddingFingerprint(emb.providerId, emb.modelId);
    }
    const ret = { ...defaults.retrievalConfig, ...(input.retrievalConfig ?? {}) };
    const ing = { ...defaults.ingestionConfig, ...(input.ingestionConfig ?? {}) };

    const id = `kb_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO knowledge_bases (
          id, owner_scope, owner_actor_id, scope, workspace_id, project_id,
          name, description, icon, color, tags_json, favorite, archived,
          embedding_config_json, retrieval_config_json, ingestion_config_json,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 'active', ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        actor.actorId,
        scope,
        resolvedWorkspaceId,
        resolvedProjectId,
        input.name.trim().slice(0, 160),
        (input.description ?? "").trim().slice(0, 1500),
        input.icon ?? "database",
        input.color ?? "#6366f1",
        JSON.stringify(input.tags ?? []),
        JSON.stringify(emb),
        JSON.stringify(ret),
        JSON.stringify(ing),
        now,
        now
      );

    this.recordActivity({
      ownerScope: actor.ownerScope,
      kbId: id,
      actionType: "kb_created",
      summary: `Created ${scope} knowledge base "${input.name.trim().slice(0, 80)}"`,
    });

    return this.requireKnowledgeBase(actor, id);
  }

  getKnowledgeBase(actor: AuthenticatedActor, kbId: string): KnowledgeBaseRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM knowledge_bases WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(kbId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapKnowledgeBaseRow(this.db, row) : null;
  }

  requireKnowledgeBase(actor: AuthenticatedActor, kbId: string): KnowledgeBaseRecord {
    const kb = this.getKnowledgeBase(actor, kbId);
    if (!kb) {
      throw new ResearchError("Knowledge base not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    return kb;
  }

  /**
   * Resolves authorized KB IDs for retrieval, strictly isolating projects from other projects.
   */
  resolveAuthorizedKbIds(
    actor: AuthenticatedActor,
    options?: {
      kbIds?: string[];
      workspaceId?: string;
      projectId?: string;
      includeArchived?: boolean;
    }
  ): KnowledgeBaseRecord[] {
    if (options?.kbIds && options.kbIds.length > 0) {
      const kbs: KnowledgeBaseRecord[] = [];
      for (const id of Array.from(new Set(options.kbIds))) {
        const kb = this.requireKnowledgeBase(actor, id);
        if (!options.includeArchived && kb.archived) continue;
        // Strict isolation: if caller explicitly scopes to projectId, reject foreign project KBs
        if (options.projectId && kb.scope === "project" && kb.projectId !== options.projectId) {
          throw new ResearchError(
            `Knowledge base ${id} belongs to a different project`,
            "unauthorized",
            { statusCode: 403, retryable: false }
          );
        }
        kbs.push(kb);
      }
      return kbs;
    }

    const clauses = ["owner_scope = ?"];
    const args: string[] = [actor.ownerScope];
    if (!options?.includeArchived) {
      clauses.push("archived = 0");
    }

    if (options?.projectId) {
      clauses.push("(project_id = ? OR (scope = 'workspace' AND workspace_id = (SELECT workspace_id FROM projects WHERE id = ? AND owner_scope = ?)))");
      args.push(options.projectId, options.projectId, actor.ownerScope);
    } else if (options?.workspaceId) {
      clauses.push("(workspace_id = ? OR scope = 'personal')");
      args.push(options.workspaceId);
    }

    const rows = this.db
      .prepare(`SELECT * FROM knowledge_bases WHERE ${clauses.join(" AND ")} ORDER BY favorite DESC, updated_at DESC LIMIT 50`)
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map((r) => mapKnowledgeBaseRow(this.db, r));
  }

  listKnowledgeBases(
    actor: AuthenticatedActor,
    options?: {
      scope?: KnowledgeScope;
      workspaceId?: string;
      projectId?: string;
      includeArchived?: boolean;
      search?: string;
      limit?: number;
    }
  ): KnowledgeBaseRecord[] {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?"];
    const args: Array<string | number> = [actor.ownerScope];
    if (!options?.includeArchived) {
      clauses.push("archived = 0");
    }
    if (options?.scope) {
      clauses.push("scope = ?");
      args.push(options.scope);
    }
    if (options?.workspaceId) {
      clauses.push("workspace_id = ?");
      args.push(options.workspaceId);
    }
    if (options?.projectId) {
      clauses.push("project_id = ?");
      args.push(options.projectId);
    }
    if (options?.search?.trim()) {
      const like = `%${options.search.trim().toLowerCase()}%`;
      clauses.push("(LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(tags_json) LIKE ?)");
      args.push(like, like, like);
    }
    args.push(Math.max(1, Math.min(100, options?.limit ?? 60)));

    const rows = this.db
      .prepare(
        `SELECT * FROM knowledge_bases
         WHERE ${clauses.join(" AND ")}
         ORDER BY favorite DESC, updated_at DESC
         LIMIT ?`
      )
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map((r) => mapKnowledgeBaseRow(this.db, r));
  }

  updateKnowledgeBase(
    actor: AuthenticatedActor,
    kbId: string,
    patch: {
      name?: string;
      description?: string;
      icon?: string;
      color?: string;
      tags?: string[];
      favorite?: boolean;
      archived?: boolean;
      embeddingConfig?: Partial<KnowledgeEmbeddingConfig>;
      retrievalConfig?: Partial<KnowledgeRetrievalConfig>;
      ingestionConfig?: Partial<KnowledgeIngestionConfig>;
    }
  ): KnowledgeBaseRecord | null {
    assertPermission(actor, "conversations:write");
    const existing = this.getKnowledgeBase(actor, kbId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextEmb = { ...existing.embeddingConfig, ...(patch.embeddingConfig ?? {}) };
    if (nextEmb.providerId && nextEmb.modelId) {
      nextEmb.fingerprint = buildEmbeddingFingerprint(nextEmb.providerId, nextEmb.modelId);
    }
    const nextRet = { ...existing.retrievalConfig, ...(patch.retrievalConfig ?? {}) };
    const nextIng = { ...existing.ingestionConfig, ...(patch.ingestionConfig ?? {}) };
    const nextArchived = patch.archived ?? existing.archived;
    const archivedAt =
      patch.archived === true ? now : patch.archived === false ? null : existing.archivedAt ?? null;
    const nextStatus =
      patch.archived === true
        ? "archived"
        : patch.archived === false && existing.status === "archived"
          ? "active"
          : existing.status;

    this.db
      .prepare(
        `UPDATE knowledge_bases
         SET name = ?, description = ?, icon = ?, color = ?, tags_json = ?,
             favorite = ?, archived = ?, archived_at = ?,
             embedding_config_json = ?, retrieval_config_json = ?, ingestion_config_json = ?,
             status = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        (patch.name ?? existing.name).trim().slice(0, 160),
        (patch.description ?? existing.description).trim().slice(0, 1500),
        patch.icon ?? existing.icon,
        patch.color ?? existing.color,
        JSON.stringify(patch.tags ?? existing.tags),
        (patch.favorite ?? existing.favorite) ? 1 : 0,
        nextArchived ? 1 : 0,
        archivedAt,
        JSON.stringify(nextEmb),
        JSON.stringify(nextRet),
        JSON.stringify(nextIng),
        nextStatus,
        now,
        kbId,
        actor.ownerScope
      );

    // If embedding space changed, mark existing ready embeddings stale without deleting keyword search
    if (
      patch.embeddingConfig &&
      existing.embeddingConfig.fingerprint &&
      nextEmb.fingerprint &&
      existing.embeddingConfig.fingerprint !== nextEmb.fingerprint
    ) {
      this.db
        .prepare(
          `UPDATE knowledge_documents
           SET embedding_status = CASE WHEN embedding_status = 'READY' THEN 'STALE' ELSE embedding_status END, updated_at = ?
           WHERE kb_id = ? AND owner_scope = ?`
        )
        .run(now, kbId, actor.ownerScope);
    }

    this.recordActivity({
      ownerScope: actor.ownerScope,
      kbId,
      actionType:
        patch.archived === true
          ? "kb_archived"
          : patch.archived === false
            ? "kb_restored"
            : "kb_updated",
      summary: `Updated knowledge base "${(patch.name ?? existing.name).slice(0, 80)}"`,
    });

    return this.getKnowledgeBase(actor, kbId);
  }

  duplicateKnowledgeBase(
    actor: AuthenticatedActor,
    sourceKbId: string,
    nameOverride?: string
  ): KnowledgeBaseRecord {
    const src = this.requireKnowledgeBase(actor, sourceKbId);
    const docs = this.listDocuments(actor, sourceKbId);

    return this.withTx(() => {
      const cloned = this.createKnowledgeBase(actor, {
        scope: src.scope,
        workspaceId: src.workspaceId,
        projectId: src.projectId,
        name: nameOverride || `${src.name} (Copy)`,
        description: src.description,
        icon: src.icon,
        color: src.color,
        tags: src.tags,
        embeddingConfig: src.embeddingConfig,
        retrievalConfig: src.retrievalConfig,
        ingestionConfig: src.ingestionConfig,
      });

      const now = new Date().toISOString();
      const docStmt = this.db.prepare(
        `INSERT INTO knowledge_documents (
          id, kb_id, owner_scope, source_type, resource_ref_id, attachment_id, project_id, research_id,
          title, file_name, mime_type, size_bytes, content_hash, active_revision, source_url,
          language, page_count, extraction_status, keyword_status, embedding_status,
          embedding_fingerprint, chunk_count, vector_count, truncated, metadata_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
      );
      const verStmt = this.db.prepare(
        `INSERT INTO knowledge_document_versions (
          id, document_id, kb_id, owner_scope, revision, content_hash, canonical_text, chunk_count, page_count, truncated, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const chunkStmt = this.db.prepare(
        `INSERT INTO knowledge_chunks (
          id, kb_id, document_id, owner_scope, revision, chunk_index, original_text, normalized_text,
          content_hash, offset_start, offset_end, page_number, section_path, source_title, source_url, estimated_tokens, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const hasFts = supportsFts5Table(this.db);
      const ftsStmt = hasFts
        ? this.db.prepare(
            `INSERT INTO knowledge_chunks_fts (chunk_id, kb_id, document_id, owner_scope, revision, title, section_path, content)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
        : null;

      for (const doc of docs) {
        const newDocId = `kdoc_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
        docStmt.run(
          newDocId,
          cloned.id,
          actor.ownerScope,
          doc.sourceType,
          doc.resourceRefId ?? null,
          doc.attachmentId ?? null,
          doc.projectId ?? null,
          doc.researchId ?? null,
          doc.title,
          doc.fileName ?? null,
          doc.mimeType,
          doc.sizeBytes,
          doc.contentHash,
          doc.activeRevision,
          doc.sourceUrl ?? null,
          doc.language ?? null,
          doc.pageCount ?? null,
          doc.extractionStatus,
          doc.keywordStatus,
          doc.embeddingStatus === "READY" ? "PENDING" : doc.embeddingStatus,
          null,
          doc.chunkCount,
          doc.truncated ? 1 : 0,
          doc.metadata ? JSON.stringify(doc.metadata) : null,
          now,
          now
        );
        const ver = this.getDocumentVersion(actor, doc.id, doc.activeRevision);
        if (ver) {
          verStmt.run(
            `kver_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            newDocId,
            cloned.id,
            actor.ownerScope,
            ver.revision,
            ver.contentHash,
            ver.canonicalText,
            ver.chunkCount,
            ver.pageCount ?? null,
            ver.truncated ? 1 : 0,
            now
          );
        }
        const chunks = this.listDocumentChunks(actor, doc.id, doc.activeRevision);
        for (const ch of chunks) {
          const newChunkId = `kchk_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
          chunkStmt.run(
            newChunkId,
            cloned.id,
            newDocId,
            actor.ownerScope,
            ch.revision,
            ch.chunkIndex,
            ch.originalText,
            ch.normalizedText,
            ch.contentHash,
            ch.offsetStart,
            ch.offsetEnd,
            ch.pageNumber ?? null,
            ch.sectionPath ?? null,
            ch.sourceTitle,
            ch.sourceUrl ?? null,
            ch.estimatedTokens,
            now
          );
          ftsStmt?.run(
            newChunkId,
            cloned.id,
            newDocId,
            actor.ownerScope,
            String(ch.revision),
            ch.sourceTitle,
            ch.sectionPath ?? "",
            ch.originalText
          );
        }
      }

      return this.requireKnowledgeBase(actor, cloned.id);
    });
  }

  deleteKnowledgeBase(actor: AuthenticatedActor, kbId: string): boolean {
    assertPermission(actor, "conversations:write");
    const existing = this.getKnowledgeBase(actor, kbId);
    if (!existing) return false;

    return this.withTx(() => {
      if (supportsFts5Table(this.db)) {
        this.db
          .prepare("DELETE FROM knowledge_chunks_fts WHERE kb_id = ? AND owner_scope = ?")
          .run(kbId, actor.ownerScope);
      }
      const res = this.db
        .prepare("DELETE FROM knowledge_bases WHERE id = ? AND owner_scope = ?")
        .run(kbId, actor.ownerScope);
      return Number(res.changes ?? 0) > 0;
    });
  }

  getKnowledgeBaseStats(actor: AuthenticatedActor, kbId: string): KnowledgeBaseStats {
    this.requireKnowledgeBase(actor, kbId);
    const docs = this.listDocuments(actor, kbId, { includeArchived: true });
    const tokRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(c.estimated_tokens), 0) AS tok
         FROM knowledge_chunks c
         INNER JOIN knowledge_documents d ON d.id = c.document_id AND d.active_revision = c.revision
         WHERE c.kb_id = ? AND c.owner_scope = ? AND d.extraction_status != 'ARCHIVED'`
      )
      .get(kbId, actor.ownerScope) as { tok?: number } | undefined;

    return {
      documentCount: docs.filter((d) => d.extractionStatus !== "ARCHIVED").length,
      readyDocumentCount: docs.filter((d) => d.extractionStatus === "READY").length,
      partialDocumentCount: docs.filter((d) => d.extractionStatus === "PARTIAL").length,
      failedDocumentCount: docs.filter((d) => d.extractionStatus === "FAILED").length,
      blockedDocumentCount: docs.filter((d) => d.extractionStatus === "BLOCKED").length,
      chunkCount: docs.reduce((s, d) => s + (d.extractionStatus !== "ARCHIVED" ? d.chunkCount : 0), 0),
      vectorCount: docs.reduce((s, d) => s + (d.extractionStatus !== "ARCHIVED" ? d.vectorCount : 0), 0),
      totalEstimatedTokens: Number(tokRow?.tok ?? 0),
      totalSizeBytes: docs.reduce((s, d) => s + (d.extractionStatus !== "ARCHIVED" ? d.sizeBytes : 0), 0),
      keywordReadyCount: docs.filter((d) => d.keywordStatus === "READY").length,
      semanticReadyCount: docs.filter((d) => d.embeddingStatus === "READY").length,
    };
  }

  listDocuments(
    actor: AuthenticatedActor,
    kbId: string,
    options?: { includeArchived?: boolean; search?: string }
  ): KnowledgeDocumentRecord[] {
    this.requireKnowledgeBase(actor, kbId);
    const clauses = ["kb_id = ?", "owner_scope = ?"];
    const args: string[] = [kbId, actor.ownerScope];
    if (!options?.includeArchived) {
      clauses.push("extraction_status != 'ARCHIVED'");
    }
    if (options?.search?.trim()) {
      const like = `%${options.search.trim().toLowerCase()}%`;
      clauses.push("(LOWER(title) LIKE ? OR LOWER(COALESCE(file_name, '')) LIKE ?)");
      args.push(like, like);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM knowledge_documents
         WHERE ${clauses.join(" AND ")}
         ORDER BY updated_at DESC LIMIT 200`
      )
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map(mapKnowledgeDocumentRow);
  }

  getDocument(actor: AuthenticatedActor, documentId: string): KnowledgeDocumentRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM knowledge_documents WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(documentId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapKnowledgeDocumentRow(row) : null;
  }

  getDocumentVersion(
    actor: AuthenticatedActor,
    documentId: string,
    revision?: number
  ): KnowledgeDocumentVersionRecord | null {
    const doc = this.getDocument(actor, documentId);
    if (!doc) return null;
    const targetRev = revision ?? doc.activeRevision;
    const row = this.db
      .prepare(
        `SELECT * FROM knowledge_document_versions
         WHERE document_id = ? AND owner_scope = ? AND revision = ? LIMIT 1`
      )
      .get(documentId, actor.ownerScope, targetRev) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      documentId: String(row.document_id),
      kbId: String(row.kb_id),
      revision: Number(row.revision),
      contentHash: String(row.content_hash),
      canonicalText: String(row.canonical_text),
      chunkCount: Number(row.chunk_count ?? 0),
      ...(row.page_count !== null && row.page_count !== undefined
        ? { pageCount: Number(row.page_count) }
        : {}),
      truncated: Boolean(row.truncated),
      createdAt: String(row.created_at),
    };
  }

  listDocumentChunks(
    actor: AuthenticatedActor,
    documentId: string,
    revision?: number
  ): KnowledgeChunkRecord[] {
    const doc = this.getDocument(actor, documentId);
    if (!doc) return [];
    const targetRev = revision ?? doc.activeRevision;
    const rows = this.db
      .prepare(
        `SELECT * FROM knowledge_chunks
         WHERE document_id = ? AND owner_scope = ? AND revision = ?
         ORDER BY chunk_index ASC LIMIT 450`
      )
      .all(documentId, actor.ownerScope, targetRev) as Array<Record<string, unknown>>;
    return rows.map(mapKnowledgeChunkRow);
  }

  deleteDocument(actor: AuthenticatedActor, documentId: string): boolean {
    assertPermission(actor, "conversations:write");
    const doc = this.getDocument(actor, documentId);
    if (!doc) return false;

    return this.withTx(() => {
      if (supportsFts5Table(this.db)) {
        this.db
          .prepare("DELETE FROM knowledge_chunks_fts WHERE document_id = ? AND owner_scope = ?")
          .run(documentId, actor.ownerScope);
      }
      const res = this.db
        .prepare("DELETE FROM knowledge_documents WHERE id = ? AND owner_scope = ?")
        .run(documentId, actor.ownerScope);

      this.recordActivity({
        ownerScope: actor.ownerScope,
        kbId: doc.kbId,
        documentId,
        actionType: "doc_deleted",
        summary: `Removed document "${doc.title.slice(0, 80)}" (underlying attachments preserved)`,
      });
      return Number(res.changes ?? 0) > 0;
    });
  }

  createJob(input: {
    kbId: string;
    documentId?: string;
    ownerScope: string;
    jobType: KnowledgeIngestionJobRecord["jobType"];
    totalItems?: number;
  }): KnowledgeIngestionJobRecord {
    const id = `kjob_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO knowledge_index_jobs (
          id, kb_id, document_id, owner_scope, job_type, status, progress, total_items, processed_items, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 'RUNNING', 0, ?, 0, ?, ?)`
      )
      .run(id, input.kbId, input.documentId ?? null, input.ownerScope, input.jobType, input.totalItems ?? 1, now, now);

    return this.getJob(input.ownerScope, id)!;
  }

  updateJob(
    ownerScope: string,
    jobId: string,
    patch: {
      status?: KnowledgeJobStatus;
      progress?: number;
      processedItems?: number;
      errorMessage?: string;
    }
  ): KnowledgeIngestionJobRecord | null {
    const existing = this.getJob(ownerScope, jobId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const status = patch.status ?? existing.status;
    const completedAt =
      status === "COMPLETED" || status === "PARTIAL" || status === "FAILED" || status === "CANCELLED"
        ? now
        : existing.completedAt ?? null;
    this.db
      .prepare(
        `UPDATE knowledge_index_jobs
         SET status = ?, progress = ?, processed_items = ?, error_message = ?, updated_at = ?, completed_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        status,
        patch.progress ?? existing.progress,
        patch.processedItems ?? existing.processedItems,
        patch.errorMessage ?? existing.errorMessage ?? null,
        now,
        completedAt,
        jobId,
        ownerScope
      );
    return this.getJob(ownerScope, jobId);
  }

  getJob(ownerScope: string, jobId: string): KnowledgeIngestionJobRecord | null {
    const row = this.db
      .prepare("SELECT * FROM knowledge_index_jobs WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(jobId, ownerScope) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      id: String(row.id),
      kbId: String(row.kb_id),
      ...(row.document_id ? { documentId: String(row.document_id) } : {}),
      ownerScope: String(row.owner_scope),
      jobType: String(row.job_type) as KnowledgeIngestionJobRecord["jobType"],
      status: String(row.status) as KnowledgeJobStatus,
      progress: Number(row.progress ?? 0),
      totalItems: Number(row.total_items ?? 1),
      processedItems: Number(row.processed_items ?? 0),
      ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      ...(row.completed_at ? { completedAt: String(row.completed_at) } : {}),
    };
  }

  listJobs(actor: AuthenticatedActor, kbId: string, limit: number = 15): KnowledgeIngestionJobRecord[] {
    this.requireKnowledgeBase(actor, kbId);
    const rows = this.db
      .prepare(
        `SELECT * FROM knowledge_index_jobs
         WHERE kb_id = ? AND owner_scope = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(kbId, actor.ownerScope, Math.max(1, Math.min(50, limit))) as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => this.getJob(actor.ownerScope, String(r.id))!);
  }
}

export function getKnowledgeRepository(): SqliteKnowledgeRepository {
  return new SqliteKnowledgeRepository();
}
