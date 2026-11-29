import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AuthenticatedActor,
  ConversationAttachmentRef,
  ConversationBranchInfo,
  ConversationMessageRecord,
  ConversationRecord,
  ConversationRepository,
  ConversationSummary,
  GenerationPreferences,
  MessageDeliveryStatus,
  MessageUsageMetadata,
  PaginatedResult,
  SearchMode,
  WorkflowMode,
} from "../../core/contracts";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission, assertResourceOwnership } from "../security/authz";

function safeJsonParse<T>(raw: unknown): T | undefined {
  if (typeof raw !== "string" || !raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export function deriveTitleFromQuery(raw: string): string {
  const cleaned = raw
    .replace(/^(please|can you|could you|help me|explain|research|tell me about)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "New conversation";
  const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  return capitalized.length > 80 ? `${capitalized.slice(0, 77)}...` : capitalized;
}

function mapConversationRow(row: Record<string, unknown>): ConversationRecord {
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    workspaceId: row.workspace_id ? String(row.workspace_id) : undefined,
    projectId: row.project_id ? String(row.project_id) : undefined,
    title: String(row.title),
    workflowMode: String(row.workflow_mode) as WorkflowMode,
    searchMode: String(row.search_mode) as SearchMode,
    selectedModel: String(row.selected_model),
    archived: Boolean(row.archived),
    systemInstruction: row.system_instruction ? String(row.system_instruction) : undefined,
    generationSettings: safeJsonParse<Partial<GenerationPreferences>>(row.generation_settings_json),
    activeBranchId: row.active_branch_id ? String(row.active_branch_id) : "main",
    lastMessageAt: row.last_message_at ? String(row.last_message_at) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMessageRow(row: Record<string, unknown>): ConversationMessageRecord {
  return {
    id: String(row.id),
    conversationId: String(row.conversation_id),
    ownerScope: String(row.owner_scope),
    seq: Number(row.seq),
    parentMessageId: row.parent_message_id ? String(row.parent_message_id) : undefined,
    branchId: row.branch_id ? String(row.branch_id) : "main",
    isActiveBranch: row.is_active_branch === undefined ? true : Boolean(row.is_active_branch),
    editedAt: row.edited_at ? String(row.edited_at) : undefined,
    role: String(row.role) as ConversationMessageRecord["role"],
    content: String(row.content ?? ""),
    status: String(row.status) as MessageDeliveryStatus,
    workflowMode: row.workflow_mode ? (String(row.workflow_mode) as WorkflowMode) : undefined,
    model: row.model ? String(row.model) : undefined,
    provider: row.provider ? String(row.provider) : undefined,
    researchId: row.research_id ? String(row.research_id) : undefined,
    attachments: safeJsonParse<ConversationAttachmentRef[]>(row.attachments_json),
    usage: safeJsonParse<MessageUsageMetadata>(row.usage_json),
    errorMessage: row.error_message ? String(row.error_message) : undefined,
    metadata: safeJsonParse<ConversationMessageRecord["metadata"]>(row.metadata_json),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteConversationRepository implements ConversationRepository {
  private readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(db?: DatabaseSync) {
    if (db) {
      this.db = db;
    } else {
      const repo = getResearchRepository() as unknown as {
        getDatabaseHandle?: () => DatabaseSync;
      };
      if (typeof repo?.getDatabaseHandle !== "function") {
        throw new ResearchError("SQLite repository unavailable", "persistence_failure");
      }
      this.db = repo.getDatabaseHandle();
    }
  }

  private withTx<T>(fn: () => T): T {
    const isOuter = this.txDepth === 0;
    if (isOuter) {
      this.db.exec("BEGIN IMMEDIATE");
    }
    this.txDepth += 1;
    try {
      const out = fn();
      this.txDepth -= 1;
      if (isOuter) {
        this.db.exec("COMMIT");
      }
      return out;
    } catch (err) {
      this.txDepth -= 1;
      if (isOuter) {
        try {
          this.db.exec("ROLLBACK");
        } catch {
          // ignore rollback error
        }
      }
      throw err;
    }
  }

  private requireOwnedConversation(
    actor: AuthenticatedActor,
    conversationId: string
  ): ConversationRecord {
    const row = this.db
      .prepare("SELECT * FROM conversations WHERE id = ?")
      .get(conversationId);
    if (!row) {
      throw new ResearchError("Conversation not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const conv = mapConversationRow(row);
    assertResourceOwnership(actor, { ownerScope: conv.ownerScope }, "conversation");
    return conv;
  }

  createConversation(
    actor: AuthenticatedActor,
    input: {
      id?: string;
      title?: string;
      workflowMode?: WorkflowMode;
      searchMode?: SearchMode;
      selectedModel?: string;
      systemInstruction?: string;
      generationSettings?: Partial<GenerationPreferences>;
      legacyRef?: string;
      workspaceId?: string;
      projectId?: string;
      createdAt?: string;
    }
  ): ConversationRecord {
    assertPermission(actor, "conversations:write");
    const id = input.id || `conv_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const now = input.createdAt || new Date().toISOString();
    const title = input.title ? deriveTitleFromQuery(input.title) : "New conversation";

    let resolvedWorkspaceId = input.workspaceId ?? null;
    const resolvedProjectId = input.projectId ?? null;
    if (resolvedProjectId) {
      const pRow = this.db
        .prepare("SELECT workspace_id, owner_scope FROM projects WHERE id = ? LIMIT 1")
        .get(resolvedProjectId) as { workspace_id?: string; owner_scope?: string } | undefined;
      if (!pRow) {
        throw new ResearchError("Project not found", "invalid_request", { statusCode: 404 });
      }
      assertResourceOwnership(actor, { ownerScope: String(pRow.owner_scope ?? "") }, "project");
      resolvedWorkspaceId = String(pRow.workspace_id);
    } else if (resolvedWorkspaceId) {
      const wRow = this.db
        .prepare("SELECT owner_scope FROM workspaces WHERE id = ? LIMIT 1")
        .get(resolvedWorkspaceId) as { owner_scope?: string } | undefined;
      if (!wRow) {
        throw new ResearchError("Workspace not found", "invalid_request", { statusCode: 404 });
      }
      assertResourceOwnership(actor, { ownerScope: String(wRow.owner_scope ?? "") }, "workspace");
    }

    return this.withTx(() => {
      if (input.legacyRef) {
        const existingLegacy = this.db
          .prepare("SELECT * FROM conversations WHERE owner_scope = ? AND legacy_ref = ?")
          .get(actor.ownerScope, input.legacyRef);
        if (existingLegacy) {
          return mapConversationRow(existingLegacy);
        }
      }

      const existing = this.db.prepare("SELECT * FROM conversations WHERE id = ?").get(id);
      if (existing) {
        const record = mapConversationRow(existing);
        assertResourceOwnership(actor, { ownerScope: record.ownerScope }, "conversation");
        return record;
      }

      this.db
        .prepare(
          `INSERT INTO conversations (
            id, owner_scope, workspace_id, project_id, title, workflow_mode, search_mode, selected_model,
            archived, legacy_ref, system_instruction, generation_settings_json, active_branch_id,
            last_message_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'main', NULL, ?, ?)`
        )
        .run(
          id,
          actor.ownerScope,
          resolvedWorkspaceId,
          resolvedProjectId,
          title,
          input.workflowMode ?? "chat",
          input.searchMode ?? "pro",
          input.selectedModel ?? "auto",
          input.legacyRef ?? null,
          input.systemInstruction ?? null,
          input.generationSettings ? JSON.stringify(input.generationSettings) : null,
          now,
          now
        );

      return {
        id,
        ownerScope: actor.ownerScope,
        ...(resolvedWorkspaceId ? { workspaceId: resolvedWorkspaceId } : {}),
        ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
        title,
        workflowMode: input.workflowMode ?? "chat",
        searchMode: input.searchMode ?? "pro",
        selectedModel: input.selectedModel ?? "auto",
        archived: false,
        systemInstruction: input.systemInstruction,
        generationSettings: input.generationSettings,
        activeBranchId: "main",
        createdAt: now,
        updatedAt: now,
      };
    });
  }

  getConversation(actor: AuthenticatedActor, conversationId: string): ConversationRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM conversations WHERE id = ?")
      .get(conversationId);
    if (!row) return null;
    const conv = mapConversationRow(row);
    assertResourceOwnership(actor, { ownerScope: conv.ownerScope }, "conversation");
    return conv;
  }

  listConversations(
    actor: AuthenticatedActor,
    options?: {
      limit?: number;
      cursor?: string;
      includeArchived?: boolean;
      archivedOnly?: boolean;
      search?: string;
      workspaceId?: string;
      projectId?: string;
      standaloneOnly?: boolean;
    }
  ): PaginatedResult<ConversationSummary> {
    assertPermission(actor, "conversations:read");
    const safeLimit = Math.max(1, Math.min(100, options?.limit ?? 30));
    let cursorSortTs: string | null = null;
    let cursorId: string | null = null;

    if (options?.cursor) {
      let decoded: { sortTs?: unknown; id?: unknown };
      try {
        decoded = JSON.parse(
          Buffer.from(options.cursor, "base64url").toString("utf8")
        ) as { sortTs?: unknown; id?: unknown };
      } catch {
        throw new ResearchError("Invalid conversation cursor", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }
      if (
        typeof decoded?.sortTs !== "string" ||
        typeof decoded?.id !== "string" ||
        !decoded.sortTs ||
        !decoded.id
      ) {
        throw new ResearchError("Invalid conversation cursor", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }
      cursorSortTs = decoded.sortTs;
      cursorId = decoded.id;
    }

    const conditions = ["c.owner_scope = ?"];
    const params: Array<string | number> = [actor.ownerScope];

    if (options?.archivedOnly) {
      conditions.push("c.archived = 1");
    } else if (!options?.includeArchived) {
      conditions.push("c.archived = 0");
    }
    if (options?.projectId) {
      conditions.push("c.project_id = ?");
      params.push(options.projectId);
    } else if (options?.standaloneOnly) {
      conditions.push("c.project_id IS NULL");
    }
    if (options?.workspaceId) {
      conditions.push("c.workspace_id = ?");
      params.push(options.workspaceId);
    }
    if (options?.search?.trim()) {
      conditions.push(
        "(LOWER(c.title) LIKE ? OR EXISTS (SELECT 1 FROM conversation_messages ms WHERE ms.conversation_id = c.id AND LOWER(ms.content) LIKE ?))"
      );
      const like = `%${options.search.trim().toLowerCase()}%`;
      params.push(like, like);
    }
    if (cursorSortTs && cursorId) {
      conditions.push(
        "(COALESCE(c.last_message_at, c.created_at) < ? OR (COALESCE(c.last_message_at, c.created_at) = ? AND c.id < ?))"
      );
      params.push(cursorSortTs, cursorSortTs, cursorId);
    }

    params.push(safeLimit + 1);

    const rows = this.db
      .prepare(
        `SELECT c.*,
                COALESCE(c.last_message_at, c.created_at) AS sort_ts,
                (SELECT COUNT(*) FROM conversation_messages m WHERE m.conversation_id = c.id AND m.is_active_branch = 1) AS message_count,
                (SELECT substr(m2.content, 1, 140)
                 FROM conversation_messages m2
                 WHERE m2.conversation_id = c.id AND m2.is_active_branch = 1
                 ORDER BY m2.seq DESC LIMIT 1) AS last_preview
         FROM conversations c
         WHERE ${conditions.join(" AND ")}
         ORDER BY sort_ts DESC, c.id DESC
         LIMIT ?`
      )
      .all(...params);

    const hasMore = rows.length > safeLimit;
    const slice = hasMore ? rows.slice(0, safeLimit) : rows;
    const items: ConversationSummary[] = slice.map((r) => ({
      ...mapConversationRow(r),
      messageCount: Number(r.message_count ?? 0),
      lastPreview: r.last_preview ? String(r.last_preview) : undefined,
    }));

    const tail = slice[slice.length - 1];
    const nextCursor =
      hasMore && tail
        ? Buffer.from(
            JSON.stringify({ sortTs: String(tail.sort_ts), id: String(tail.id) }),
            "utf8"
          ).toString("base64url")
        : null;

    return { items, nextCursor };
  }

  updateConversation(
    actor: AuthenticatedActor,
    conversationId: string,
    patch: Partial<
      Pick<
        ConversationRecord,
        | "title"
        | "archived"
        | "workflowMode"
        | "searchMode"
        | "selectedModel"
        | "systemInstruction"
        | "generationSettings"
        | "activeBranchId"
      >
    > & {
      workspaceId?: string | null;
      projectId?: string | null;
    }
  ): ConversationRecord | null {
    assertPermission(actor, "conversations:write");
    const current = this.requireOwnedConversation(actor, conversationId);
    const now = new Date().toISOString();

    let nextWorkspaceId =
      patch.workspaceId !== undefined ? patch.workspaceId : current.workspaceId;
    const nextProjectId =
      patch.projectId !== undefined ? patch.projectId : current.projectId;
    if (patch.projectId) {
      const pRow = this.db
        .prepare("SELECT workspace_id, owner_scope FROM projects WHERE id = ? LIMIT 1")
        .get(patch.projectId) as { workspace_id?: string; owner_scope?: string } | undefined;
      if (!pRow) {
        throw new ResearchError("Project not found", "invalid_request", { statusCode: 404 });
      }
      assertResourceOwnership(actor, { ownerScope: String(pRow.owner_scope ?? "") }, "project");
      nextWorkspaceId = String(pRow.workspace_id);
    }

    const next: ConversationRecord = {
      ...current,
      workspaceId: nextWorkspaceId ?? undefined,
      projectId: nextProjectId ?? undefined,
      title: patch.title !== undefined ? deriveTitleFromQuery(patch.title) : current.title,
      archived: patch.archived !== undefined ? patch.archived : current.archived,
      workflowMode: patch.workflowMode ?? current.workflowMode,
      searchMode: patch.searchMode ?? current.searchMode,
      selectedModel: patch.selectedModel ?? current.selectedModel,
      systemInstruction:
        patch.systemInstruction !== undefined
          ? patch.systemInstruction
          : current.systemInstruction,
      generationSettings:
        patch.generationSettings !== undefined
          ? { ...(current.generationSettings ?? {}), ...patch.generationSettings }
          : current.generationSettings,
      activeBranchId: patch.activeBranchId ?? current.activeBranchId ?? "main",
      updatedAt: now,
    };

    this.db
      .prepare(
        `UPDATE conversations
         SET title = ?, archived = ?, workspace_id = ?, project_id = ?, workflow_mode = ?, search_mode = ?, selected_model = ?,
             system_instruction = ?, generation_settings_json = ?, active_branch_id = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        next.title,
        next.archived ? 1 : 0,
        next.workspaceId ?? null,
        next.projectId ?? null,
        next.workflowMode,
        next.searchMode,
        next.selectedModel,
        next.systemInstruction ?? null,
        next.generationSettings ? JSON.stringify(next.generationSettings) : null,
        next.activeBranchId ?? "main",
        now,
        conversationId,
        actor.ownerScope
      );

    return next;
  }

  duplicateConversation(
    actor: AuthenticatedActor,
    conversationId: string,
    titleOverride?: string
  ): ConversationRecord {
    assertPermission(actor, "conversations:write");
    const source = this.requireOwnedConversation(actor, conversationId);
    const activeMsgs = this.listMessages(actor, conversationId, { limit: 200 }).items;
    const now = new Date().toISOString();

    return this.withTx(() => {
      const cloned = this.createConversation(actor, {
        title: titleOverride || `Copy of ${source.title}`,
        workflowMode: source.workflowMode,
        searchMode: source.searchMode,
        selectedModel: source.selectedModel,
        systemInstruction: source.systemInstruction,
        generationSettings: source.generationSettings,
        createdAt: now,
      });

      let prevId: string | undefined;
      for (const msg of activeMsgs) {
        const copied = this.appendMessage(actor, cloned.id, {
          role: msg.role,
          content: msg.content,
          status: msg.status,
          parentMessageId: prevId,
          branchId: "main",
          isActiveBranch: true,
          workflowMode: msg.workflowMode,
          model: msg.model,
          provider: msg.provider,
          researchId: msg.researchId,
          attachments: msg.attachments,
          usage: msg.usage,
          errorMessage: msg.errorMessage,
          metadata: msg.metadata,
        });
        prevId = copied.id;
      }
      return this.getConversation(actor, cloned.id)!;
    });
  }

  exportConversation(
    actor: AuthenticatedActor,
    conversationId: string,
    format: "markdown" | "json" = "markdown"
  ): { fileName: string; contentType: string; body: string } {
    assertPermission(actor, "conversations:read");
    const conv = this.requireOwnedConversation(actor, conversationId);
    const messages = this.listMessages(actor, conversationId, { limit: 200 }).items;
    const safeSlug = conv.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || conv.id;

    if (format === "json") {
      return {
        fileName: `${safeSlug}.json`,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ conversation: conv, messages }, null, 2),
      };
    }

    const lines: string[] = [
      `# ${conv.title}`,
      "",
      `- Mode: ${conv.workflowMode}`,
      `- Model: ${conv.selectedModel}`,
      `- Updated: ${conv.updatedAt}`,
      "",
      "---",
      "",
    ];
    for (const msg of messages) {
      const speaker = msg.role === "user" ? "User" : msg.role === "assistant" ? "Assistant" : "System";
      lines.push(`## ${speaker} (${msg.createdAt})`);
      if (msg.model) lines.push(`*Model: ${msg.model}*`);
      lines.push("");
      lines.push(msg.content || "_No content_");
      lines.push("");
    }
    return {
      fileName: `${safeSlug}.md`,
      contentType: "text/markdown; charset=utf-8",
      body: lines.join("\n"),
    };
  }

  deleteConversation(actor: AuthenticatedActor, conversationId: string): boolean {
    assertPermission(actor, "conversations:write");
    this.requireOwnedConversation(actor, conversationId);
    const res = this.db
      .prepare("DELETE FROM conversations WHERE id = ? AND owner_scope = ?")
      .run(conversationId, actor.ownerScope);
    return Number(res.changes) > 0;
  }

  appendMessage(
    actor: AuthenticatedActor,
    conversationId: string,
    input: {
      id?: string;
      role: "user" | "assistant" | "system";
      content: string;
      status?: MessageDeliveryStatus;
      parentMessageId?: string;
      branchId?: string;
      isActiveBranch?: boolean;
      workflowMode?: WorkflowMode;
      model?: string;
      provider?: string;
      researchId?: string;
      attachments?: ConversationAttachmentRef[];
      usage?: MessageUsageMetadata;
      errorMessage?: string;
      metadata?: ConversationMessageRecord["metadata"];
    }
  ): ConversationMessageRecord {
    assertPermission(actor, "conversations:write");
    const conv = this.requireOwnedConversation(actor, conversationId);
    const id = input.id || `msg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const now = new Date().toISOString();
    const status: MessageDeliveryStatus = input.status ?? "COMPLETED";
    const branchId = input.branchId || conv.activeBranchId || "main";
    const isActiveBranch = input.isActiveBranch !== undefined ? input.isActiveBranch : true;

    return this.withTx(() => {
      const existing = this.db
        .prepare("SELECT * FROM conversation_messages WHERE id = ?")
        .get(id);
      if (existing) {
        const rec = mapMessageRow(existing);
        assertResourceOwnership(actor, { ownerScope: rec.ownerScope }, "conversation message");
        if (rec.conversationId !== conversationId) {
          throw new ResearchError("Message belongs to another conversation", "invalid_request", {
            statusCode: 409,
            retryable: false,
          });
        }
        return rec;
      }

      const seqRow = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM conversation_messages WHERE conversation_id = ?")
        .get(conversationId) as { max_seq?: number } | undefined;
      const nextSeq = Number(seqRow?.max_seq ?? 0) + 1;

      this.db
        .prepare(
          `INSERT INTO conversation_messages (
            id, conversation_id, owner_scope, seq, parent_message_id, branch_id, is_active_branch, edited_at,
            role, content, status, workflow_mode, model, provider, research_id,
            attachments_json, usage_json, error_message, metadata_json,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          conversationId,
          actor.ownerScope,
          nextSeq,
          input.parentMessageId ?? null,
          branchId,
          isActiveBranch ? 1 : 0,
          input.role,
          input.content,
          status,
          input.workflowMode ?? null,
          input.model ?? null,
          input.provider ?? null,
          input.researchId ?? null,
          input.attachments ? JSON.stringify(input.attachments) : null,
          input.usage ? JSON.stringify(input.usage) : null,
          input.errorMessage ?? null,
          input.metadata ? JSON.stringify(input.metadata) : null,
          now,
          now
        );

      const nextTitle =
        conv.title === "New conversation" && input.role === "user" && input.content.trim()
          ? deriveTitleFromQuery(input.content)
          : conv.title;

      this.db
        .prepare(
          `UPDATE conversations
           SET title = ?, active_branch_id = ?, last_message_at = ?, updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(nextTitle, branchId, now, now, conversationId, actor.ownerScope);

      try {
        this.db
          .prepare(
            "UPDATE conversation_summaries SET stale = 1, updated_at = ? WHERE conversation_id = ? AND branch_id = ?"
          )
          .run(now, conversationId, branchId);
      } catch {
        // Pre-v7 schemas without conversation_summaries ignore cleanly
      }

      return {
        id,
        conversationId,
        ownerScope: actor.ownerScope,
        seq: nextSeq,
        parentMessageId: input.parentMessageId,
        branchId,
        isActiveBranch,
        role: input.role,
        content: input.content,
        status,
        workflowMode: input.workflowMode,
        model: input.model,
        provider: input.provider,
        researchId: input.researchId,
        attachments: input.attachments,
        usage: input.usage,
        errorMessage: input.errorMessage,
        metadata: input.metadata,
        createdAt: now,
        updatedAt: now,
      };
    });
  }

  /**
   * Edits a user message by creating a new conversation branch that preserves
   * all earlier messages and retains the previous branch history untouched.
   */
  editMessageAndBranch(
    actor: AuthenticatedActor,
    conversationId: string,
    targetMessageId: string,
    newContent: string,
    requestedBranchId?: string
  ): {
    branchId: string;
    editedMessage: ConversationMessageRecord;
    activeMessages: ConversationMessageRecord[];
  } {
    assertPermission(actor, "conversations:write");
    this.requireOwnedConversation(actor, conversationId);

    return this.withTx(() => {
      const targetRow = this.db
        .prepare(
          "SELECT * FROM conversation_messages WHERE id = ? AND conversation_id = ? AND owner_scope = ?"
        )
        .get(targetMessageId, conversationId, actor.ownerScope);
      if (!targetRow) {
        throw new ResearchError("Message not found", "invalid_request", {
          statusCode: 404,
          retryable: false,
        });
      }
      const targetMsg = mapMessageRow(targetRow);
      if (targetMsg.role !== "user") {
        throw new ResearchError("Only user messages can be edited into a branch", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }

      const branchId =
        requestedBranchId || `br_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
      const now = new Date().toISOString();

      // Deactivate target and all subsequent active messages without deleting them
      this.db
        .prepare(
          `UPDATE conversation_messages
           SET is_active_branch = 0, updated_at = ?
           WHERE conversation_id = ? AND owner_scope = ? AND seq >= ?`
        )
        .run(now, conversationId, actor.ownerScope, targetMsg.seq);

      const seqRow = this.db
        .prepare(
          "SELECT COALESCE(MAX(seq), 0) AS max_seq FROM conversation_messages WHERE conversation_id = ?"
        )
        .get(conversationId) as { max_seq?: number } | undefined;
      const nextSeq = Number(seqRow?.max_seq ?? 0) + 1;
      const newId = `msg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

      this.db
        .prepare(
          `INSERT INTO conversation_messages (
            id, conversation_id, owner_scope, seq, parent_message_id, branch_id, is_active_branch, edited_at,
            role, content, status, workflow_mode, model, provider, research_id,
            attachments_json, usage_json, error_message, metadata_json,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 'user', ?, 'COMPLETED', ?, NULL, NULL, NULL, ?, NULL, NULL, NULL, ?, ?)`
        )
        .run(
          newId,
          conversationId,
          actor.ownerScope,
          nextSeq,
          targetMsg.id,
          branchId,
          now,
          newContent,
          targetMsg.workflowMode ?? "chat",
          targetMsg.attachments ? JSON.stringify(targetMsg.attachments) : null,
          now,
          now
        );

      this.db
        .prepare(
          "UPDATE conversations SET active_branch_id = ?, updated_at = ? WHERE id = ? AND owner_scope = ?"
        )
        .run(branchId, now, conversationId, actor.ownerScope);

      try {
        this.db
          .prepare(
            "UPDATE conversation_summaries SET stale = 1, updated_at = ? WHERE conversation_id = ?"
          )
          .run(now, conversationId);
      } catch {
        // ignore if pre-v7
      }

      const editedRow = this.db
        .prepare("SELECT * FROM conversation_messages WHERE id = ?")
        .get(newId)!;
      const activeMessages = this.listMessages(actor, conversationId, { limit: 200 }).items;
      return {
        branchId,
        editedMessage: mapMessageRow(editedRow),
        activeMessages,
      };
    });
  }

  /**
   * Preserves the existing assistant response in its branch and switches to a new active branch
   * anchored at the parent user message so regeneration/alternative responses never overwrite history.
   */
  prepareRegenerateBranch(
    actor: AuthenticatedActor,
    conversationId: string,
    targetAssistantMessageId?: string
  ): { branchId: string; parentMessageId?: string } {
    assertPermission(actor, "conversations:write");
    this.requireOwnedConversation(actor, conversationId);

    return this.withTx(() => {
      const now = new Date().toISOString();
      const activeRows = this.db
        .prepare(
          `SELECT * FROM conversation_messages
           WHERE conversation_id = ? AND owner_scope = ? AND is_active_branch = 1
           ORDER BY seq ASC`
        )
        .all(conversationId, actor.ownerScope) as Array<Record<string, unknown>>;

      const activeMsgs = activeRows.map(mapMessageRow);
      const targetIdx = targetAssistantMessageId
        ? activeMsgs.findIndex((m) => m.id === targetAssistantMessageId)
        : activeMsgs.length - 1;

      if (targetIdx >= 0 && activeMsgs[targetIdx].role === "assistant") {
        const cutoffSeq = activeMsgs[targetIdx].seq;
        this.db
          .prepare(
            `UPDATE conversation_messages
             SET is_active_branch = 0, updated_at = ?
             WHERE conversation_id = ? AND owner_scope = ? AND seq >= ? AND is_active_branch = 1`
          )
          .run(now, conversationId, actor.ownerScope, cutoffSeq);
      }

      const prevUser = [...activeMsgs]
        .slice(0, targetIdx >= 0 ? targetIdx : activeMsgs.length)
        .reverse()
        .find((m) => m.role === "user");

      const branchId = `br_${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
      this.db
        .prepare(
          "UPDATE conversations SET active_branch_id = ?, updated_at = ? WHERE id = ? AND owner_scope = ?"
        )
        .run(branchId, now, conversationId, actor.ownerScope);

      try {
        this.db
          .prepare(
            "UPDATE conversation_summaries SET stale = 1, updated_at = ? WHERE conversation_id = ?"
          )
          .run(now, conversationId);
      } catch {
        // ignore if pre-v7
      }

      return {
        branchId,
        parentMessageId: prevUser?.id,
      };
    });
  }

  listBranches(actor: AuthenticatedActor, conversationId: string): ConversationBranchInfo[] {
    assertPermission(actor, "conversations:read");
    const conv = this.requireOwnedConversation(actor, conversationId);
    const rows = this.db
      .prepare(
        `SELECT COALESCE(branch_id, 'main') AS branch_id,
                MIN(parent_message_id) AS parent_message_id,
                COUNT(*) AS message_count,
                MIN(id) AS first_message_id,
                MAX(created_at) AS last_message_at,
                MAX(is_active_branch) AS has_active
         FROM conversation_messages
         WHERE conversation_id = ? AND owner_scope = ?
         GROUP BY COALESCE(branch_id, 'main')
         ORDER BY MIN(seq) ASC`
      )
      .all(conversationId, actor.ownerScope) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const branchId = String(r.branch_id);
      return {
        branchId,
        parentMessageId: r.parent_message_id ? String(r.parent_message_id) : undefined,
        messageCount: Number(r.message_count ?? 0),
        firstMessageId: String(r.first_message_id),
        lastMessageAt: String(r.last_message_at),
        isActive:
          branchId === (conv.activeBranchId ?? "main") || Boolean(r.has_active),
      };
    });
  }

  switchBranch(
    actor: AuthenticatedActor,
    conversationId: string,
    branchId: string
  ): ConversationMessageRecord[] {
    assertPermission(actor, "conversations:write");
    this.requireOwnedConversation(actor, conversationId);

    return this.withTx(() => {
      const allRows = this.db
        .prepare(
          `SELECT * FROM conversation_messages
           WHERE conversation_id = ? AND owner_scope = ?
           ORDER BY seq ASC`
        )
        .all(conversationId, actor.ownerScope) as Array<Record<string, unknown>>;
      const allMsgs = allRows.map(mapMessageRow);
      const branchMsgs = allMsgs.filter((m) => (m.branchId || "main") === branchId);
      if (branchMsgs.length === 0) {
        throw new ResearchError(`Branch "${branchId}" not found`, "invalid_request", {
          statusCode: 404,
          retryable: false,
        });
      }

      const branchStartSeq = branchMsgs[0].seq;
      const rootOriginSeq = branchMsgs[0].parentMessageId
        ? allMsgs.find((m) => m.id === branchMsgs[0].parentMessageId)?.seq ?? branchStartSeq
        : branchStartSeq;

      const activeIds = new Set<string>();
      for (const m of allMsgs) {
        if ((m.branchId || "main") === branchId) {
          activeIds.add(m.id);
        } else if (m.seq < rootOriginSeq && (m.branchId || "main") === "main") {
          activeIds.add(m.id);
        }
      }

      const now = new Date().toISOString();
      const stmt = this.db.prepare(
        "UPDATE conversation_messages SET is_active_branch = ?, updated_at = ? WHERE id = ?"
      );
      for (const m of allMsgs) {
        stmt.run(activeIds.has(m.id) ? 1 : 0, now, m.id);
      }

      this.db
        .prepare(
          "UPDATE conversations SET active_branch_id = ?, updated_at = ? WHERE id = ? AND owner_scope = ?"
        )
        .run(branchId, now, conversationId, actor.ownerScope);

      try {
        this.db
          .prepare(
            "UPDATE conversation_summaries SET stale = 1, updated_at = ? WHERE conversation_id = ?"
          )
          .run(now, conversationId);
      } catch {
        // ignore if pre-v7
      }

      return this.listMessages(actor, conversationId, { limit: 200 }).items;
    });
  }

  updateMessage(
    actor: AuthenticatedActor,
    conversationId: string,
    messageId: string,
    patch: Partial<
      Pick<
        ConversationMessageRecord,
        | "content"
        | "status"
        | "model"
        | "provider"
        | "researchId"
        | "usage"
        | "errorMessage"
        | "metadata"
        | "isActiveBranch"
        | "editedAt"
      >
    >
  ): ConversationMessageRecord | null {
    assertPermission(actor, "conversations:write");
    this.requireOwnedConversation(actor, conversationId);

    const row = this.db
      .prepare("SELECT * FROM conversation_messages WHERE id = ? AND conversation_id = ?")
      .get(messageId, conversationId);
    if (!row) return null;
    const current = mapMessageRow(row);
    assertResourceOwnership(actor, { ownerScope: current.ownerScope }, "conversation message");

    const now = new Date().toISOString();
    const updated: ConversationMessageRecord = {
      ...current,
      content: patch.content !== undefined ? patch.content : current.content,
      status: patch.status ?? current.status,
      model: patch.model !== undefined ? patch.model : current.model,
      provider: patch.provider !== undefined ? patch.provider : current.provider,
      researchId: patch.researchId !== undefined ? patch.researchId : current.researchId,
      usage: patch.usage !== undefined ? patch.usage : current.usage,
      errorMessage: patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
      metadata: patch.metadata !== undefined ? patch.metadata : current.metadata,
      isActiveBranch:
        patch.isActiveBranch !== undefined ? patch.isActiveBranch : current.isActiveBranch,
      editedAt: patch.editedAt !== undefined ? patch.editedAt : current.editedAt,
      updatedAt: now,
    };

    this.db
      .prepare(
        `UPDATE conversation_messages
         SET content = ?, status = ?, model = ?, provider = ?, research_id = ?,
             usage_json = ?, error_message = ?, metadata_json = ?, is_active_branch = ?,
             edited_at = ?, updated_at = ?
         WHERE id = ? AND conversation_id = ? AND owner_scope = ?`
      )
      .run(
        updated.content,
        updated.status,
        updated.model ?? null,
        updated.provider ?? null,
        updated.researchId ?? null,
        updated.usage ? JSON.stringify(updated.usage) : null,
        updated.errorMessage ?? null,
        updated.metadata ? JSON.stringify(updated.metadata) : null,
        updated.isActiveBranch ? 1 : 0,
        updated.editedAt ?? null,
        now,
        messageId,
        conversationId,
        actor.ownerScope
      );

    this.db
      .prepare("UPDATE conversations SET last_message_at = ?, updated_at = ? WHERE id = ?")
      .run(now, now, conversationId);

    return updated;
  }

  listMessages(
    actor: AuthenticatedActor,
    conversationId: string,
    options?: { limit?: number; cursor?: string; includeAllBranches?: boolean }
  ): PaginatedResult<ConversationMessageRecord> {
    assertPermission(actor, "conversations:read");
    this.requireOwnedConversation(actor, conversationId);
    const safeLimit = Math.max(1, Math.min(200, options?.limit ?? 100));

    let afterSeq = 0;
    if (options?.cursor) {
      const parsed = Number.parseInt(options.cursor, 10);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new ResearchError("Invalid message cursor", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }
      afterSeq = parsed;
    }

    const branchFilter = options?.includeAllBranches ? "" : "AND is_active_branch = 1";
    const rows = this.db
      .prepare(
        `SELECT * FROM conversation_messages
         WHERE conversation_id = ? AND owner_scope = ? AND seq > ? ${branchFilter}
         ORDER BY seq ASC
         LIMIT ?`
      )
      .all(conversationId, actor.ownerScope, afterSeq, safeLimit + 1);

    const hasMore = rows.length > safeLimit;
    const slice = hasMore ? rows.slice(0, safeLimit) : rows;
    const items = slice.map(mapMessageRow);
    const nextCursor =
      hasMore && items.length > 0 ? String(items[items.length - 1].seq) : null;

    return { items, nextCursor };
  }

  importLegacyHistory(
    actor: AuthenticatedActor,
    items: Array<{
      legacyId: string;
      query: string;
      workflowMode: WorkflowMode;
      searchMode: SearchMode;
      model: string;
      researchId?: string;
      timestamp?: number;
      assistantOverview?: string;
    }>
  ): { imported: number; skipped: number; conversations: ConversationRecord[] } {
    assertPermission(actor, "conversations:write");
    let imported = 0;
    let skipped = 0;
    const conversations: ConversationRecord[] = [];

    for (const item of items) {
      const existing = this.db
        .prepare("SELECT * FROM conversations WHERE owner_scope = ? AND legacy_ref = ?")
        .get(actor.ownerScope, item.legacyId);
      if (existing) {
        skipped += 1;
        conversations.push(mapConversationRow(existing));
        continue;
      }

      const createdAt = item.timestamp
        ? new Date(item.timestamp).toISOString()
        : new Date().toISOString();
      const conv = this.createConversation(actor, {
        title: item.query,
        workflowMode: item.workflowMode,
        searchMode: item.searchMode,
        selectedModel: item.model,
        legacyRef: item.legacyId,
        createdAt,
      });

      this.appendMessage(actor, conv.id, {
        role: "user",
        content: item.query,
        status: "COMPLETED",
        workflowMode: item.workflowMode,
      });

      if (item.assistantOverview) {
        this.appendMessage(actor, conv.id, {
          role: "assistant",
          content: item.assistantOverview,
          status: "COMPLETED",
          workflowMode: item.workflowMode,
          model: item.model,
          researchId: item.researchId,
        });
      }

      imported += 1;
      conversations.push(conv);
    }

    return { imported, skipped, conversations };
  }
}

export function getConversationRepository(): SqliteConversationRepository {
  return new SqliteConversationRepository();
}
