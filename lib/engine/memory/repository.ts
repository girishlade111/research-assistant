import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor, ProjectMemoryProvider } from "../../core/contracts";
import type {
  ConversationSummaryRecord,
  MemoryCategory,
  MemoryOrigin,
  MemoryPreferences,
  MemoryRecord,
  MemoryScope,
  MemoryStatus,
} from "../../core/knowledge";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { sha256Hex } from "../knowledge/chunker";
import { SqliteProjectRepository } from "../projects/repository";
import { SqliteWorkspaceRepository } from "../workspaces/repository";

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

function mapMemoryRow(row: Record<string, unknown>): MemoryRecord {
  let sourceRef: MemoryRecord["sourceRef"];
  if (typeof row.source_ref_json === "string" && row.source_ref_json) {
    try {
      sourceRef = JSON.parse(row.source_ref_json) as MemoryRecord["sourceRef"];
    } catch {
      sourceRef = undefined;
    }
  }
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    scope: String(row.scope) as MemoryScope,
    ...(row.workspace_id ? { workspaceId: String(row.workspace_id) } : {}),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    ...(row.agent_id ? { agentId: String(row.agent_id) } : {}),
    ...(row.conversation_id ? { conversationId: String(row.conversation_id) } : {}),
    category: String(row.category) as MemoryCategory,
    content: String(row.content),
    contentHash: String(row.content_hash),
    origin: String(row.origin) as MemoryOrigin,
    confidence: Number(row.confidence ?? 1),
    reviewState: String(row.review_state ?? "confirmed") as MemoryRecord["reviewState"],
    status: String(row.status ?? "active") as MemoryStatus,
    pinned: Boolean(row.pinned),
    ...(sourceRef ? { sourceRef } : {}),
    ...(row.conflict_group_id ? { conflictGroupId: String(row.conflict_group_id) } : {}),
    ...(row.supersedes_id ? { supersedesId: String(row.supersedes_id) } : {}),
    ...(row.expires_at ? { expiresAt: String(row.expires_at) } : {}),
    ...(row.last_used_at ? { lastUsedAt: String(row.last_used_at) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSummaryRow(row: Record<string, unknown>): ConversationSummaryRecord {
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    conversationId: String(row.conversation_id),
    branchId: String(row.branch_id ?? "main"),
    revision: Number(row.revision ?? 1),
    messageStartSeq: Number(row.message_start_seq ?? 1),
    messageEndSeq: Number(row.message_end_seq ?? 0),
    messageCount: Number(row.message_count ?? 0),
    summaryMarkdown: String(row.summary_markdown ?? ""),
    ...(row.model_used ? { modelUsed: String(row.model_used) } : {}),
    stale: Boolean(row.stale),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const SENSITIVE_PII_PATTERNS = [
  /\b(?:\d[ -]*?){13,16}\b/, // Credit-card shaped numbers
  /\b\d{3}-\d{2}-\d{4}\b/, // SSN shaped numbers
  /(?:sk-[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z\-_]{30,}|nvapi-[a-zA-Z0-9_-]{20,})/, // API keys
];

export function containsSensitiveSecretShape(text: string): boolean {
  return SENSITIVE_PII_PATTERNS.some((re) => re.test(text));
}

export class SqliteMemoryRepository implements ProjectMemoryProvider {
  readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  getPreferences(actor: AuthenticatedActor): MemoryPreferences {
    assertPermission(actor, "settings:read");
    const row = this.db
      .prepare("SELECT * FROM memory_preferences WHERE owner_scope = ? LIMIT 1")
      .get(actor.ownerScope) as Record<string, unknown> | undefined;
    if (!row) {
      return {
        memoryEnabled: true,
        projectMemoryEnabled: true,
        autoSuggestEnabled: false,
        defaultRetentionDays: null,
      };
    }
    return {
      memoryEnabled: Boolean(row.memory_enabled),
      projectMemoryEnabled: Boolean(row.project_memory_enabled),
      autoSuggestEnabled: Boolean(row.auto_suggest_enabled),
      defaultRetentionDays:
        row.default_retention_days === null || row.default_retention_days === undefined
          ? null
          : Number(row.default_retention_days),
      ...(row.preferred_embedding_provider
        ? { preferredEmbeddingProvider: String(row.preferred_embedding_provider) }
        : {}),
      ...(row.preferred_embedding_model
        ? { preferredEmbeddingModel: String(row.preferred_embedding_model) }
        : {}),
      updatedAt: String(row.updated_at),
    };
  }

  updatePreferences(
    actor: AuthenticatedActor,
    patch: Partial<{
      memoryEnabled: boolean;
      projectMemoryEnabled: boolean;
      autoSuggestEnabled: boolean;
      defaultRetentionDays: number | null;
      preferredEmbeddingProvider: string | null;
      preferredEmbeddingModel: string | null;
    }>
  ): MemoryPreferences {
    assertPermission(actor, "settings:write");
    const current = this.getPreferences(actor);
    const now = new Date().toISOString();
    const next: MemoryPreferences = {
      memoryEnabled: patch.memoryEnabled ?? current.memoryEnabled,
      projectMemoryEnabled: patch.projectMemoryEnabled ?? current.projectMemoryEnabled,
      autoSuggestEnabled: patch.autoSuggestEnabled ?? current.autoSuggestEnabled,
      defaultRetentionDays:
        patch.defaultRetentionDays !== undefined
          ? patch.defaultRetentionDays
          : current.defaultRetentionDays,
      preferredEmbeddingProvider:
        patch.preferredEmbeddingProvider !== undefined
          ? patch.preferredEmbeddingProvider ?? undefined
          : current.preferredEmbeddingProvider,
      preferredEmbeddingModel:
        patch.preferredEmbeddingModel !== undefined
          ? patch.preferredEmbeddingModel ?? undefined
          : current.preferredEmbeddingModel,
    };

    this.db
      .prepare(
        `INSERT INTO memory_preferences (
          owner_scope, memory_enabled, project_memory_enabled, auto_suggest_enabled,
          default_retention_days, preferred_embedding_provider, preferred_embedding_model, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_scope) DO UPDATE SET
          memory_enabled = excluded.memory_enabled,
          project_memory_enabled = excluded.project_memory_enabled,
          auto_suggest_enabled = excluded.auto_suggest_enabled,
          default_retention_days = excluded.default_retention_days,
          preferred_embedding_provider = excluded.preferred_embedding_provider,
          preferred_embedding_model = excluded.preferred_embedding_model,
          updated_at = excluded.updated_at`
      )
      .run(
        actor.ownerScope,
        next.memoryEnabled ? 1 : 0,
        next.projectMemoryEnabled ? 1 : 0,
        next.autoSuggestEnabled ? 1 : 0,
        next.defaultRetentionDays ?? null,
        next.preferredEmbeddingProvider ?? null,
        next.preferredEmbeddingModel ?? null,
        now
      );

    return this.getPreferences(actor);
  }

  createMemory(
    actor: AuthenticatedActor,
    input: {
      scope?: MemoryScope;
      workspaceId?: string;
      projectId?: string;
      agentId?: string;
      agentId?: string;
      conversationId?: string;
      category: MemoryCategory;
      content: string;
      origin?: MemoryOrigin;
      confidence?: number;
      pinned?: boolean;
      sourceRef?: MemoryRecord["sourceRef"];
      conflictGroupId?: string;
      supersedesId?: string;
      expiresInDays?: number | null;
    }
  ): { memory: MemoryRecord; deduplicated: boolean; detectedConflictIds: string[] } {
    assertPermission(actor, "conversations:write");
    const cleanContent = input.content.trim().slice(0, 2000);
    if (!cleanContent) {
      throw new ResearchError("Memory content cannot be empty", "invalid_request", { statusCode: 400 });
    }
    if (containsSensitiveSecretShape(cleanContent)) {
      throw new ResearchError(
        "Refused to persist potential API key or sensitive financial/identity credential in memory",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const scope = input.scope ?? "personal";
    let workspaceId = input.workspaceId ?? null;
    let projectId = input.projectId ?? null;
    const agentId = scope === "agent" ? input.agentId ?? null : input.agentId ?? null;
    if (scope === "agent" && !agentId) {
      throw new ResearchError("agentId required for agent-scoped memory", "invalid_request", {
        statusCode: 400,
      });
    }
    if (scope === "project") {
      if (!projectId) {
        throw new ResearchError("projectId required for project memory", "invalid_request", { statusCode: 400 });
      }
      const proj = new SqliteProjectRepository(this.db).requireProject(actor, projectId);
      workspaceId = proj.workspaceId;
    } else if (scope === "workspace") {
      if (!workspaceId) {
        throw new ResearchError("workspaceId required for workspace memory", "invalid_request", {
          statusCode: 400,
        });
      }
      new SqliteWorkspaceRepository(this.db).requireWorkspace(actor, workspaceId);
      projectId = null;
    } else if (scope === "personal") {
      workspaceId = null;
      projectId = null;
    }

    const origin: MemoryOrigin = input.origin ?? "USER_CREATED";
    const isSuggestion = origin === "AI_SUGGESTED";
    const status: MemoryStatus = isSuggestion ? "suggested" : "active";
    const reviewState: MemoryRecord["reviewState"] = isSuggestion ? "pending_review" : "confirmed";
    const hash = sha256Hex(`${scope}|${workspaceId ?? ""}|${projectId ?? ""}|${agentId ?? ""}|${input.category}|${cleanContent.toLowerCase()}`);

    // Duplicate detection within same scope/category
    const existingDup = this.db
      .prepare(
        `SELECT * FROM memory_records
         WHERE owner_scope = ? AND content_hash = ? AND status IN ('active', 'suggested')
         LIMIT 1`
      )
      .get(actor.ownerScope, hash) as Record<string, unknown> | undefined;
    if (existingDup) {
      return {
        memory: mapMemoryRow(existingDup),
        deduplicated: true,
        detectedConflictIds: [],
      };
    }

    // Conflict detection: surface existing confirmed active entries in same scope + category (unless explicitly superseding)
    const conflicts = this.db
      .prepare(
        `SELECT id FROM memory_records
         WHERE owner_scope = ? AND scope = ? AND COALESCE(project_id, '') = COALESCE(?, '')
           AND category = ? AND status = 'active'
         LIMIT 10`
      )
      .all(actor.ownerScope, scope, projectId, input.category) as Array<{ id: string }>;
    const detectedConflictIds = conflicts.map((c) => c.id);

    if (input.supersedesId) {
      this.db
        .prepare(
          `UPDATE memory_records SET status = 'superseded', updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(new Date().toISOString(), input.supersedesId, actor.ownerScope);
    }

    const prefs = this.getPreferences(actor);
    const retentionDays =
      input.expiresInDays !== undefined ? input.expiresInDays : prefs.defaultRetentionDays;
    const expiresAt =
      retentionDays && retentionDays > 0
        ? new Date(Date.now() + retentionDays * 86_400_000).toISOString()
        : null;

    const id = `mem_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    const conflictGroupId =
      input.conflictGroupId ?? (detectedConflictIds.length > 0 ? `${scope}:${input.category}` : null);

    this.db
      .prepare(
        `INSERT INTO memory_records (
          id, owner_scope, owner_actor_id, scope, workspace_id, project_id, agent_id, conversation_id,
          category, content, content_hash, origin, confidence, review_state, status,
          pinned, source_ref_json, conflict_group_id, supersedes_id, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        actor.actorId,
        scope,
        workspaceId,
        projectId,
        agentId,
        input.conversationId ?? null,
        input.category,
        cleanContent,
        hash,
        origin,
        input.confidence ?? (isSuggestion ? 0.6 : 1.0),
        reviewState,
        status,
        input.pinned ? 1 : 0,
        input.sourceRef ? JSON.stringify(input.sourceRef) : null,
        conflictGroupId,
        input.supersedesId ?? null,
        expiresAt,
        now,
        now
      );

    return {
      memory: this.getMemory(actor, id)!,
      deduplicated: false,
      detectedConflictIds,
    };
  }

  getMemory(actor: AuthenticatedActor, memoryId: string): MemoryRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM memory_records WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(memoryId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapMemoryRow(row) : null;
  }

  listMemories(
    actor: AuthenticatedActor,
    options?: {
      scope?: MemoryScope;
      workspaceId?: string;
      projectId?: string;
      agentId?: string;
      category?: MemoryCategory;
      status?: MemoryStatus;
      search?: string;
      includeExpired?: boolean;
      limit?: number;
    }
  ): MemoryRecord[] {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?", "status != 'deleted'"];
    const args: Array<string | number> = [actor.ownerScope];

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
    if (options?.agentId) {
      clauses.push("agent_id = ?");
      args.push(options.agentId);
    } else if (!options?.scope) {
      // Never leak agent-private memories into unrelated general queries unless explicitly requested
      clauses.push("(scope != 'agent')");
    }
    if (options?.category) {
      clauses.push("category = ?");
      args.push(options.category);
    }
    if (options?.status) {
      clauses.push("status = ?");
      args.push(options.status);
    }
    if (!options?.includeExpired) {
      clauses.push("(expires_at IS NULL OR expires_at > ?)");
      args.push(new Date().toISOString());
    }
    if (options?.search?.trim()) {
      clauses.push("LOWER(content) LIKE ?");
      args.push(`%${options.search.trim().toLowerCase()}%`);
    }

    args.push(Math.max(1, Math.min(200, options?.limit ?? 80)));

    const rows = this.db
      .prepare(
        `SELECT * FROM memory_records
         WHERE ${clauses.join(" AND ")}
         ORDER BY pinned DESC, updated_at DESC
         LIMIT ?`
      )
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map(mapMemoryRow);
  }

  updateMemory(
    actor: AuthenticatedActor,
    memoryId: string,
    patch: {
      content?: string;
      category?: MemoryCategory;
      pinned?: boolean;
      status?: MemoryStatus;
      reviewState?: MemoryRecord["reviewState"];
      expiresInDays?: number | null;
    }
  ): MemoryRecord | null {
    assertPermission(actor, "conversations:write");
    const existing = this.getMemory(actor, memoryId);
    if (!existing) return null;

    if (patch.content && containsSensitiveSecretShape(patch.content)) {
      throw new ResearchError("Sensitive secret detected in memory content", "invalid_request", {
        statusCode: 400,
      });
    }

    const nextContent = patch.content ? patch.content.trim().slice(0, 2000) : existing.content;
    const nextCategory = patch.category ?? existing.category;
    const nextHash = sha256Hex(
      `${existing.scope}|${existing.workspaceId ?? ""}|${existing.projectId ?? ""}|${nextCategory}|${nextContent.toLowerCase()}`
    );
    const nextExpires =
      patch.expiresInDays === undefined
        ? existing.expiresAt ?? null
        : patch.expiresInDays && patch.expiresInDays > 0
          ? new Date(Date.now() + patch.expiresInDays * 86_400_000).toISOString()
          : null;

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE memory_records
         SET content = ?, content_hash = ?, category = ?, pinned = ?,
             status = ?, review_state = ?, expires_at = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        nextContent,
        nextHash,
        nextCategory,
        (patch.pinned ?? existing.pinned) ? 1 : 0,
        patch.status ?? existing.status,
        patch.reviewState ?? existing.reviewState,
        nextExpires,
        now,
        memoryId,
        actor.ownerScope
      );

    // If text changed, remove derived memory embedding so stale vectors aren't searched
    if (patch.content) {
      this.db
        .prepare("DELETE FROM memory_embeddings WHERE memory_id = ? AND owner_scope = ?")
        .run(memoryId, actor.ownerScope);
    }

    return this.getMemory(actor, memoryId);
  }

  reviewSuggestion(
    actor: AuthenticatedActor,
    memoryId: string,
    decision: "accept" | "reject"
  ): MemoryRecord | null {
    const existing = this.getMemory(actor, memoryId);
    if (!existing) return null;
    if (decision === "accept") {
      return this.updateMemory(actor, memoryId, {
        status: "active",
        reviewState: "confirmed",
      });
    }
    this.db
      .prepare(
        `UPDATE memory_records
         SET status = 'deleted', review_state = 'rejected', updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(new Date().toISOString(), memoryId, actor.ownerScope);
    this.db
      .prepare("DELETE FROM memory_embeddings WHERE memory_id = ? AND owner_scope = ?")
      .run(memoryId, actor.ownerScope);
    return this.getMemory(actor, memoryId);
  }

  deleteMemory(actor: AuthenticatedActor, memoryId: string): boolean {
    assertPermission(actor, "conversations:write");
    const existing = this.getMemory(actor, memoryId);
    if (!existing) return false;
    this.db
      .prepare("DELETE FROM memory_embeddings WHERE memory_id = ? AND owner_scope = ?")
      .run(memoryId, actor.ownerScope);
    const res = this.db
      .prepare("DELETE FROM memory_records WHERE id = ? AND owner_scope = ?")
      .run(memoryId, actor.ownerScope);
    return Number(res.changes ?? 0) > 0;
  }

  clearScopeMemory(
    actor: AuthenticatedActor,
    target: { scope: "personal" | "project"; projectId?: string }
  ): { deletedCount: number; originalSourcesPreserved: true } {
    assertPermission(actor, "conversations:write");
    if (target.scope === "project") {
      if (!target.projectId) {
        throw new ResearchError("projectId required to clear project memory", "invalid_request", {
          statusCode: 400,
        });
      }
      new SqliteProjectRepository(this.db).requireProject(actor, target.projectId);
      this.db
        .prepare(
          `DELETE FROM memory_embeddings WHERE owner_scope = ? AND memory_id IN (
             SELECT id FROM memory_records WHERE owner_scope = ? AND scope = 'project' AND project_id = ?
           )`
        )
        .run(actor.ownerScope, actor.ownerScope, target.projectId);
      const res = this.db
        .prepare(
          "DELETE FROM memory_records WHERE owner_scope = ? AND scope = 'project' AND project_id = ?"
        )
        .run(actor.ownerScope, target.projectId);
      return { deletedCount: Number(res.changes ?? 0), originalSourcesPreserved: true };
    }

    this.db
      .prepare(
        `DELETE FROM memory_embeddings WHERE owner_scope = ? AND memory_id IN (
           SELECT id FROM memory_records WHERE owner_scope = ? AND scope = 'personal'
         )`
      )
      .run(actor.ownerScope, actor.ownerScope);
    const res = this.db
      .prepare("DELETE FROM memory_records WHERE owner_scope = ? AND scope = 'personal'")
      .run(actor.ownerScope);
    return { deletedCount: Number(res.changes ?? 0), originalSourcesPreserved: true };
  }

  exportMemories(actor: AuthenticatedActor, projectId?: string) {
    const records = this.listMemories(actor, { projectId, limit: 200 }).map((m) => {
      const { ownerScope: _os, ownerActorId: _oa, ...rest } = m;
      void _os;
      void _oa;
      return rest;
    });
    return {
      schemaVersion: "resagent-memory-v1",
      exportedAt: new Date().toISOString(),
      memories: records,
    };
  }

  async listProjectMemories(input: {
    ownerScope: string;
    projectId: string;
    query?: string;
    limit?: number;
  }): Promise<Array<{ id: string; summary: string; category?: string; pinned?: boolean }>> {
    const actor: AuthenticatedActor = {
      actorId: "provider",
      kind: "operator",
      sessionId: input.ownerScope,
      ownerScope: input.ownerScope,
      authenticated: true,
      isLocalDevMode: false,
      permissions: ["conversations:read"],
    };
    const items = this.listMemories(actor, {
      scope: "project",
      projectId: input.projectId,
      status: "active",
      search: input.query,
      limit: input.limit ?? 30,
    });
    return items.map((m) => ({
      id: m.id,
      summary: m.content,
      category: m.category,
      pinned: m.pinned,
    }));
  }
}

export class SqliteConversationSummaryRepository {
  readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  getSummary(
    actor: AuthenticatedActor,
    conversationId: string,
    branchId: string = "main"
  ): ConversationSummaryRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare(
        `SELECT * FROM conversation_summaries
         WHERE owner_scope = ? AND conversation_id = ? AND branch_id = ? LIMIT 1`
      )
      .get(actor.ownerScope, conversationId, branchId) as Record<string, unknown> | undefined;
    return row ? mapSummaryRow(row) : null;
  }

  upsertSummary(
    actor: AuthenticatedActor,
    input: {
      conversationId: string;
      branchId: string;
      messageStartSeq: number;
      messageEndSeq: number;
      messageCount: number;
      summaryMarkdown: string;
      modelUsed?: string;
    }
  ): ConversationSummaryRecord {
    assertPermission(actor, "conversations:write");
    const existing = this.getSummary(actor, input.conversationId, input.branchId);
    const id = existing?.id ?? `csum_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const revision = (existing?.revision ?? 0) + 1;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO conversation_summaries (
          id, owner_scope, conversation_id, branch_id, revision,
          message_start_seq, message_end_seq, message_count,
          summary_markdown, model_used, stale, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        ON CONFLICT(conversation_id, branch_id) DO UPDATE SET
          revision = excluded.revision,
          message_start_seq = excluded.message_start_seq,
          message_end_seq = excluded.message_end_seq,
          message_count = excluded.message_count,
          summary_markdown = excluded.summary_markdown,
          model_used = excluded.model_used,
          stale = 0,
          updated_at = excluded.updated_at`
      )
      .run(
        id,
        actor.ownerScope,
        input.conversationId,
        input.branchId,
        revision,
        input.messageStartSeq,
        input.messageEndSeq,
        input.messageCount,
        input.summaryMarkdown.slice(0, 16_000),
        input.modelUsed ?? null,
        existing?.createdAt ?? now,
        now
      );

    return this.getSummary(actor, input.conversationId, input.branchId)!;
  }

  markBranchSummariesStale(conversationId: string, branchId?: string): void {
    const now = new Date().toISOString();
    if (branchId) {
      this.db
        .prepare(
          "UPDATE conversation_summaries SET stale = 1, updated_at = ? WHERE conversation_id = ? AND branch_id = ?"
        )
        .run(now, conversationId, branchId);
    } else {
      this.db
        .prepare("UPDATE conversation_summaries SET stale = 1, updated_at = ? WHERE conversation_id = ?")
        .run(now, conversationId);
    }
  }

  deleteSummary(
    actor: AuthenticatedActor,
    conversationId: string,
    branchId: string = "main"
  ): boolean {
    assertPermission(actor, "conversations:write");
    const res = this.db
      .prepare(
        "DELETE FROM conversation_summaries WHERE owner_scope = ? AND conversation_id = ? AND branch_id = ?"
      )
      .run(actor.ownerScope, conversationId, branchId);
    return Number(res.changes ?? 0) > 0;
  }
}

export function getMemoryRepository(): SqliteMemoryRepository {
  return new SqliteMemoryRepository();
}

export function getConversationSummaryRepository(): SqliteConversationSummaryRepository {
  return new SqliteConversationSummaryRepository();
}
