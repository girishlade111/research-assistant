import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import {
  BUILTIN_PROJECT_TEMPLATES,
  createDefaultProjectSettings,
  type ProjectRecord,
  type ProjectSettings,
  type ProjectSettingsPatch,
  type ProjectStats,
  type ProjectStatus,
  type ProjectTemplateDefinition,
} from "../../core/projects";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { SqliteWorkspaceRepository } from "../workspaces/repository";
import { listActivitiesByScope, recordProjectActivity } from "./activity";

const ACTIVE_RUN_STATES = new Set([
  "QUEUED",
  "VALIDATING",
  "UNDERSTANDING",
  "PLANNING",
  "SEARCHING",
  "COLLECTING",
  "EXTRACTING",
  "VERIFYING",
  "REFLECTING",
  "SYNTHESIZING",
  "VALIDATING_REPORT",
  "CANCELLING",
]);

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

function safeParseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mergeProjectSettings(
  base: ProjectSettings,
  patch?: ProjectSettingsPatch
): ProjectSettings {
  if (!patch) return base;
  return {
    instructions: { ...base.instructions, ...(patch.instructions ?? {}) },
    ai: { ...base.ai, ...(patch.ai ?? {}) },
    research: { ...base.research, ...(patch.research ?? {}) },
    context: { ...base.context, ...(patch.context ?? {}) },
  };
}

function mapProjectRow(row: Record<string, unknown>): ProjectRecord {
  const defaults = createDefaultProjectSettings();
  const parsedSettings = safeParseJson<Partial<ProjectSettings>>(row.settings_json, {});
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    name: String(row.name),
    description: String(row.description ?? ""),
    icon: String(row.icon ?? "folder"),
    color: String(row.color ?? "#3b82f6"),
    tags: safeParseJson<string[]>(row.tags_json, []),
    ...(row.template_id ? { templateId: String(row.template_id) } : {}),
    status: String(row.status ?? "active") as ProjectStatus,
    favorite: Boolean(row.favorite),
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    ...(row.archived_at ? { archivedAt: String(row.archived_at) } : {}),
    settings: mergeProjectSettings(defaults, parsedSettings),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lastActivityAt: String(row.last_activity_at),
  };
}

export class SqliteProjectRepository {
  private readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  private withTx<T>(fn: () => T): T {
    const outer = this.txDepth === 0;
    if (outer) this.db.exec("BEGIN IMMEDIATE");
    this.txDepth += 1;
    try {
      const res = fn();
      this.txDepth -= 1;
      if (outer) this.db.exec("COMMIT");
      return res;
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

  requireProject(actor: AuthenticatedActor, projectId: string): ProjectRecord {
    const project = this.getProject(actor, projectId);
    if (!project) {
      throw new ResearchError("Project not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    return project;
  }

  getProject(actor: AuthenticatedActor, projectId: string): ProjectRecord | null {
    const row = this.db
      .prepare("SELECT * FROM projects WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(projectId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapProjectRow(row) : null;
  }

  listProjects(
    actor: AuthenticatedActor,
    options?: {
      workspaceId?: string;
      includeArchived?: boolean;
      favoriteOnly?: boolean;
      search?: string;
      tag?: string;
      sort?: "activity" | "updated" | "name" | "created";
      limit?: number;
    }
  ): ProjectRecord[] {
    const clauses = ["owner_scope = ?"];
    const params: Array<string | number> = [actor.ownerScope];

    if (options?.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(options.workspaceId);
    }
    if (!options?.includeArchived) {
      clauses.push("archived = 0");
    }
    if (options?.favoriteOnly) {
      clauses.push("favorite = 1");
    }
    if (options?.search?.trim()) {
      clauses.push("(LOWER(name) LIKE ? OR LOWER(description) LIKE ? OR LOWER(tags_json) LIKE ?)");
      const q = `%${options.search.trim().toLowerCase()}%`;
      params.push(q, q, q);
    }
    if (options?.tag?.trim()) {
      clauses.push("LOWER(tags_json) LIKE ?");
      params.push(`%${options.tag.trim().toLowerCase()}%`);
    }

    const orderBy =
      options?.sort === "name"
        ? "pinned DESC, LOWER(name) ASC"
        : options?.sort === "created"
          ? "pinned DESC, created_at DESC"
          : options?.sort === "updated"
            ? "pinned DESC, updated_at DESC"
            : "pinned DESC, favorite DESC, last_activity_at DESC";

    const limit = Math.max(1, Math.min(200, options?.limit ?? 80));
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM projects
         WHERE ${clauses.join(" AND ")}
         ORDER BY ${orderBy}
         LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapProjectRow);
  }

  listTemplates(actor: AuthenticatedActor): ProjectTemplateDefinition[] {
    const customRows = this.db
      .prepare("SELECT * FROM project_templates WHERE owner_scope = ? ORDER BY updated_at DESC")
      .all(actor.ownerScope) as Array<Record<string, unknown>>;

    const custom: ProjectTemplateDefinition[] = customRows.map((row) => ({
      id: String(row.id),
      name: String(row.name),
      description: String(row.description ?? ""),
      icon: String(row.icon ?? "folder"),
      color: String(row.color ?? "#3b82f6"),
      tags: safeParseJson<string[]>(row.tags_json, []),
      defaultPreset: String(row.default_preset ?? "standard") as ProjectTemplateDefinition["defaultPreset"],
      instructions: safeParseJson<ProjectTemplateDefinition["instructions"]>(row.instructions_json, {}),
      defaultFolders: safeParseJson<string[]>(row.default_folders_json, []),
      starterNotes: [],
      isBuiltIn: false,
    }));

    return [...BUILTIN_PROJECT_TEMPLATES, ...custom];
  }

  createCustomTemplate(
    actor: AuthenticatedActor,
    input: {
      name: string;
      description?: string;
      icon?: string;
      color?: string;
      tags?: string[];
      defaultPreset?: ProjectTemplateDefinition["defaultPreset"];
      instructions?: ProjectTemplateDefinition["instructions"];
      defaultFolders?: string[];
    }
  ): ProjectTemplateDefinition {
    const id = `tpl_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO project_templates (
          id, owner_scope, name, description, icon, color, tags_json,
          default_preset, instructions_json, default_folders_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        input.name.trim().slice(0, 120),
        (input.description ?? "").trim().slice(0, 600),
        input.icon ?? "folder",
        input.color ?? "#3b82f6",
        JSON.stringify(input.tags ?? []),
        input.defaultPreset ?? "standard",
        JSON.stringify(input.instructions ?? {}),
        JSON.stringify(input.defaultFolders ?? []),
        now,
        now
      );

    return this.listTemplates(actor).find((t) => t.id === id)!;
  }

  createProject(
    actor: AuthenticatedActor,
    input: {
      id?: string;
      workspaceId?: string;
      name: string;
      description?: string;
      icon?: string;
      color?: string;
      tags?: string[];
      templateId?: string;
      settings?: ProjectSettingsPatch;
      instructions?: ProjectSettings["instructions"];
    }
  ): ProjectRecord {
    const wsRepo = new SqliteWorkspaceRepository(this.db);
    const ws = input.workspaceId
      ? wsRepo.requireWorkspace(actor, input.workspaceId)
      : wsRepo.ensureDefaultWorkspace(actor);

    if (ws.archived) {
      throw new ResearchError("Cannot create a project inside an archived workspace", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const template = input.templateId
      ? this.listTemplates(actor).find((t) => t.id === input.templateId)
      : undefined;

    const defaults = createDefaultProjectSettings();
    const initialSettings = mergeProjectSettings(defaults, {
      instructions: {
        ...(template?.instructions ?? {}),
        ...(input.instructions ?? {}),
        ...(input.settings?.instructions ?? {}),
      },
      ai: input.settings?.ai,
      research: {
        ...(template ? { defaultPreset: template.defaultPreset } : {}),
        ...(input.settings?.research ?? {}),
      },
      context: input.settings?.context,
    });

    const id = input.id ?? `proj_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();

    return this.withTx(() => {
      this.db
        .prepare(
          `INSERT INTO projects (
            id, workspace_id, owner_scope, owner_actor_id, name, description,
            icon, color, tags_json, template_id, status, favorite, pinned,
            archived, archived_at, settings_json, created_at, updated_at, last_activity_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, 0, 0, NULL, ?, ?, ?, ?)`
        )
        .run(
          id,
          ws.id,
          actor.ownerScope,
          actor.actorId,
          input.name.trim().slice(0, 160),
          (input.description || template?.description || "").trim().slice(0, 1500),
          input.icon || template?.icon || "folder",
          input.color || template?.color || "#3b82f6",
          JSON.stringify(
            Array.from(new Set([...(input.tags ?? []), ...(template?.tags ?? [])]))
          ),
          template?.id ?? null,
          JSON.stringify(initialSettings),
          now,
          now,
          now
        );

      // Seed real starter folders & starter notes only (never fake reports/sources)
      const folderStmt = this.db.prepare(
        `INSERT INTO project_folders (id, project_id, owner_scope, parent_folder_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?)`
      );
      (template?.defaultFolders ?? []).forEach((folderName, idx) => {
        folderStmt.run(
          `fld_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          id,
          actor.ownerScope,
          folderName.slice(0, 120),
          idx,
          now,
          now
        );
      });

      const noteStmt = this.db.prepare(
        `INSERT INTO project_notes (id, project_id, owner_scope, folder_id, title, content_markdown, tags_json, pinned, favorite, created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, '[]', 0, 0, ?, ?)`
      );
      for (const note of template?.starterNotes ?? []) {
        noteStmt.run(
          `note_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          id,
          actor.ownerScope,
          note.title.slice(0, 200),
          note.content,
          now,
          now
        );
      }

      recordProjectActivity(this.db, {
        ownerScope: actor.ownerScope,
        workspaceId: ws.id,
        projectId: id,
        resourceType: "project",
        resourceId: id,
        actionType: "project_created",
        summary: `Created project "${input.name.trim().slice(0, 80)}"`,
        safeMetadata: template ? { templateId: template.id } : undefined,
      });

      return this.getProject(actor, id)!;
    });
  }

  updateProject(
    actor: AuthenticatedActor,
    projectId: string,
    patch: {
      name?: string;
      description?: string;
      icon?: string;
      color?: string;
      tags?: string[];
      status?: ProjectStatus;
      favorite?: boolean;
      pinned?: boolean;
      archived?: boolean;
      workspaceId?: string;
      settings?: ProjectSettingsPatch;
    }
  ): ProjectRecord | null {
    const existing = this.getProject(actor, projectId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const wsRepo = new SqliteWorkspaceRepository(this.db);
    let targetWorkspaceId = existing.workspaceId;

    if (patch.workspaceId && patch.workspaceId !== existing.workspaceId) {
      const targetWs = wsRepo.requireWorkspace(actor, patch.workspaceId);
      if (targetWs.archived) {
        throw new ResearchError("Cannot move project to an archived workspace", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }
      const activeRuns = this.db
        .prepare("SELECT state FROM research_runs WHERE session_id = ? AND project_id = ?")
        .all(actor.ownerScope, projectId) as Array<{ state: string }>;
      if (activeRuns.some((r) => ACTIVE_RUN_STATES.has(r.state))) {
        throw new ResearchError(
          "Cannot move project between workspaces while research runs are actively executing",
          "invalid_request",
          { statusCode: 409, retryable: false }
        );
      }
      targetWorkspaceId = targetWs.id;
    }

    const nextSettings = patch.settings
      ? mergeProjectSettings(existing.settings, patch.settings)
      : existing.settings;

    const nextArchived = patch.archived ?? existing.archived;
    const nextStatus: ProjectStatus =
      patch.archived === true
        ? "archived"
        : patch.archived === false && existing.status === "archived"
          ? "active"
          : (patch.status ?? existing.status);

    const archivedAt =
      patch.archived === true
        ? now
        : patch.archived === false
          ? null
          : existing.archivedAt ?? null;

    return this.withTx(() => {
      this.db
        .prepare(
          `UPDATE projects
           SET workspace_id = ?, name = ?, description = ?, icon = ?, color = ?,
               tags_json = ?, status = ?, favorite = ?, pinned = ?, archived = ?,
               archived_at = ?, settings_json = ?, updated_at = ?, last_activity_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(
          targetWorkspaceId,
          (patch.name ?? existing.name).trim().slice(0, 160),
          (patch.description ?? existing.description).trim().slice(0, 1500),
          patch.icon ?? existing.icon,
          patch.color ?? existing.color,
          JSON.stringify(patch.tags ?? existing.tags),
          nextStatus,
          (patch.favorite ?? existing.favorite) ? 1 : 0,
          (patch.pinned ?? existing.pinned) ? 1 : 0,
          nextArchived ? 1 : 0,
          archivedAt,
          JSON.stringify(nextSettings),
          now,
          now,
          projectId,
          actor.ownerScope
        );

      if (targetWorkspaceId !== existing.workspaceId) {
        this.db
          .prepare("UPDATE conversations SET workspace_id = ? WHERE owner_scope = ? AND project_id = ?")
          .run(targetWorkspaceId, actor.ownerScope, projectId);
        this.db
          .prepare("UPDATE research_runs SET workspace_id = ? WHERE session_id = ? AND project_id = ?")
          .run(targetWorkspaceId, actor.ownerScope, projectId);
      }

      recordProjectActivity(this.db, {
        ownerScope: actor.ownerScope,
        workspaceId: targetWorkspaceId,
        projectId,
        resourceType: "project",
        resourceId: projectId,
        actionType:
          targetWorkspaceId !== existing.workspaceId
            ? "project_moved"
            : patch.settings
              ? "project_settings_updated"
              : "project_updated",
        summary: `Updated project "${(patch.name ?? existing.name).slice(0, 80)}"`,
      });

      return this.getProject(actor, projectId);
    });
  }

  duplicateProject(
    actor: AuthenticatedActor,
    sourceProjectId: string,
    options?: {
      name?: string;
      workspaceId?: string;
      includeNotes?: boolean;
      includeSources?: boolean;
      includeFolders?: boolean;
      includeFileRefs?: boolean;
    }
  ): ProjectRecord {
    const src = this.requireProject(actor, sourceProjectId);
    const targetWorkspaceId = options?.workspaceId ?? src.workspaceId;
    const copyName = options?.name?.trim() || `${src.name} (Copy)`;

    return this.withTx(() => {
      const duplicated = this.createProject(actor, {
        workspaceId: targetWorkspaceId,
        name: copyName,
        description: src.description,
        icon: src.icon,
        color: src.color,
        tags: src.tags,
        settings: {
          instructions: src.settings.instructions,
          ai: src.settings.ai,
          research: src.settings.research,
        },
      });

      const now = new Date().toISOString();
      const folderMap = new Map<string, string>();

      if (options?.includeFolders !== false) {
        const folders = this.db
          .prepare(
            "SELECT * FROM project_folders WHERE project_id = ? AND owner_scope = ? ORDER BY created_at ASC"
          )
          .all(sourceProjectId, actor.ownerScope) as Array<Record<string, unknown>>;

        for (const f of folders) {
          folderMap.set(String(f.id), `fld_${randomUUID().replace(/-/g, "").slice(0, 12)}`);
        }
        const fStmt = this.db.prepare(
          `INSERT INTO project_folders (id, project_id, owner_scope, parent_folder_id, name, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const f of folders) {
          const newId = folderMap.get(String(f.id))!;
          const parentId = f.parent_folder_id
            ? folderMap.get(String(f.parent_folder_id)) ?? null
            : null;
          fStmt.run(
            newId,
            duplicated.id,
            actor.ownerScope,
            parentId,
            String(f.name),
            Number(f.sort_order ?? 0),
            now,
            now
          );
        }
      }

      if (options?.includeNotes !== false) {
        const notes = this.db
          .prepare("SELECT * FROM project_notes WHERE project_id = ? AND owner_scope = ?")
          .all(sourceProjectId, actor.ownerScope) as Array<Record<string, unknown>>;
        const nStmt = this.db.prepare(
          `INSERT INTO project_notes (id, project_id, owner_scope, folder_id, title, content_markdown, tags_json, pinned, favorite, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const n of notes) {
          const mappedFolder = n.folder_id ? folderMap.get(String(n.folder_id)) ?? null : null;
          nStmt.run(
            `note_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            duplicated.id,
            actor.ownerScope,
            mappedFolder,
            String(n.title),
            String(n.content_markdown ?? ""),
            String(n.tags_json ?? "[]"),
            Number(n.pinned ?? 0),
            Number(n.favorite ?? 0),
            now,
            now
          );
        }
      }

      if (options?.includeSources !== false) {
        const sources = this.db
          .prepare("SELECT * FROM project_sources WHERE project_id = ? AND owner_scope = ?")
          .all(sourceProjectId, actor.ownerScope) as Array<Record<string, unknown>>;
        const sStmt = this.db.prepare(
          `INSERT INTO project_sources (id, project_id, owner_scope, folder_id, url, canonical_url, title, description, source_type, domain, author, published_at, retrieval_status, annotation, tags_json, bookmarked, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const s of sources) {
          const mappedFolder = s.folder_id ? folderMap.get(String(s.folder_id)) ?? null : null;
          sStmt.run(
            `psrc_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            duplicated.id,
            actor.ownerScope,
            mappedFolder,
            String(s.url),
            String(s.canonical_url),
            String(s.title),
            String(s.description ?? ""),
            String(s.source_type ?? "manual"),
            String(s.domain ?? ""),
            s.author ? String(s.author) : null,
            s.published_at ? String(s.published_at) : null,
            String(s.retrieval_status ?? "unverified_manual"),
            s.annotation ? String(s.annotation) : null,
            String(s.tags_json ?? "[]"),
            Number(s.bookmarked ?? 0),
            now,
            now
          );
        }
      }

      if (options?.includeFileRefs !== false) {
        const files = this.db
          .prepare("SELECT * FROM project_files WHERE project_id = ? AND owner_scope = ?")
          .all(sourceProjectId, actor.ownerScope) as Array<Record<string, unknown>>;
        const pfStmt = this.db.prepare(
          `INSERT INTO project_files (id, project_id, owner_scope, attachment_id, folder_id, display_name, tags_json, added_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const pf of files) {
          const mappedFolder = pf.folder_id ? folderMap.get(String(pf.folder_id)) ?? null : null;
          pfStmt.run(
            `pfile_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            duplicated.id,
            actor.ownerScope,
            String(pf.attachment_id),
            mappedFolder,
            String(pf.display_name),
            String(pf.tags_json ?? "[]"),
            now,
            now
          );
        }
      }

      return this.getProject(actor, duplicated.id)!;
    });
  }

  deleteProject(
    actor: AuthenticatedActor,
    projectId: string
  ): { deleted: boolean; detachedConversations: number; detachedRuns: number } {
    const existing = this.requireProject(actor, projectId);

    const activeRuns = this.db
      .prepare("SELECT state FROM research_runs WHERE session_id = ? AND project_id = ?")
      .all(actor.ownerScope, projectId) as Array<{ state: string }>;

    if (activeRuns.some((r) => ACTIVE_RUN_STATES.has(r.state))) {
      throw new ResearchError(
        "Cannot delete project while research runs are actively executing",
        "invalid_request",
        { statusCode: 409, retryable: false }
      );
    }

    return this.withTx(() => {
      const convRes = this.db
        .prepare(
          "UPDATE conversations SET project_id = NULL WHERE owner_scope = ? AND project_id = ?"
        )
        .run(actor.ownerScope, projectId);

      const runRes = this.db
        .prepare(
          "UPDATE research_runs SET project_id = NULL WHERE session_id = ? AND project_id = ?"
        )
        .run(actor.ownerScope, projectId);

      this.db
        .prepare(
          "UPDATE research_plan_drafts SET project_id = NULL WHERE owner_scope = ? AND project_id = ?"
        )
        .run(actor.ownerScope, projectId);

      const delRes = this.db
        .prepare("DELETE FROM projects WHERE id = ? AND owner_scope = ?")
        .run(projectId, actor.ownerScope);

      recordProjectActivity(this.db, {
        ownerScope: actor.ownerScope,
        workspaceId: existing.workspaceId,
        resourceType: "project",
        resourceId: projectId,
        actionType: "project_deleted",
        summary: `Deleted project "${existing.name.slice(0, 80)}"`,
      });

      return {
        deleted: Number(delRes.changes) > 0,
        detachedConversations: Number(convRes.changes ?? 0),
        detachedRuns: Number(runRes.changes ?? 0),
      };
    });
  }

  getProjectStats(actor: AuthenticatedActor, projectId: string): ProjectStats {
    this.requireProject(actor, projectId);
    const countQuery = (sql: string, ...args: string[]) =>
      Number((this.db.prepare(sql).get(...args) as { cnt?: number } | undefined)?.cnt ?? 0);

    return {
      conversationCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM conversations WHERE owner_scope = ? AND project_id = ?",
        actor.ownerScope,
        projectId
      ),
      researchRunCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM research_runs WHERE session_id = ? AND project_id = ?",
        actor.ownerScope,
        projectId
      ),
      completedResearchCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM research_runs WHERE session_id = ? AND project_id = ? AND state = 'COMPLETED'",
        actor.ownerScope,
        projectId
      ),
      partialResearchCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM research_runs WHERE session_id = ? AND project_id = ? AND state = 'PARTIAL'",
        actor.ownerScope,
        projectId
      ),
      fileCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM project_files WHERE owner_scope = ? AND project_id = ?",
        actor.ownerScope,
        projectId
      ),
      folderCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM project_folders WHERE owner_scope = ? AND project_id = ?",
        actor.ownerScope,
        projectId
      ),
      savedSourceCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM project_sources WHERE owner_scope = ? AND project_id = ?",
        actor.ownerScope,
        projectId
      ),
      reportCount: countQuery(
        `SELECT COUNT(*) AS cnt FROM research_reports rr
         INNER JOIN research_runs r ON rr.research_id = r.id
         WHERE r.session_id = ? AND r.project_id = ?`,
        actor.ownerScope,
        projectId
      ),
      noteCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM project_notes WHERE owner_scope = ? AND project_id = ?",
        actor.ownerScope,
        projectId
      ),
      collectionCount: countQuery(
        "SELECT COUNT(*) AS cnt FROM project_collections WHERE owner_scope = ? AND project_id = ?",
        actor.ownerScope,
        projectId
      ),
    };
  }

  associateConversation(
    actor: AuthenticatedActor,
    conversationId: string,
    targetProjectId: string | null
  ): { conversationId: string; workspaceId: string | null; projectId: string | null } {
    const conv = this.db
      .prepare("SELECT * FROM conversations WHERE id = ? AND owner_scope = ?")
      .get(conversationId, actor.ownerScope) as Record<string, unknown> | undefined;
    if (!conv) {
      throw new ResearchError("Conversation not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    let nextWorkspaceId: string | null = conv.workspace_id ? String(conv.workspace_id) : null;
    let nextProjectId: string | null = null;

    if (targetProjectId) {
      const project = this.requireProject(actor, targetProjectId);
      if (project.archived) {
        throw new ResearchError("Cannot move conversation into an archived project", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }
      nextWorkspaceId = project.workspaceId;
      nextProjectId = project.id;
    }

    // Refuse moving a conversation that has actively running research
    const linkedActive = this.db
      .prepare(
        `SELECT state FROM research_runs
         WHERE session_id = ? AND conversation_id = ?`
      )
      .all(actor.ownerScope, conversationId) as Array<{ state: string }>;
    if (linkedActive.some((r) => ACTIVE_RUN_STATES.has(r.state))) {
      throw new ResearchError(
        "Cannot move conversation while a linked research run is actively executing",
        "invalid_request",
        { statusCode: 409, retryable: false }
      );
    }

    return this.withTx(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE conversations
           SET workspace_id = ?, project_id = ?, updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(nextWorkspaceId, nextProjectId, now, conversationId, actor.ownerScope);

      this.db
        .prepare(
          `UPDATE research_runs
           SET workspace_id = ?, project_id = ?, updated_at = ?
           WHERE session_id = ? AND conversation_id = ?`
        )
        .run(nextWorkspaceId, nextProjectId, now, actor.ownerScope, conversationId);

      if (nextProjectId && nextWorkspaceId) {
        recordProjectActivity(this.db, {
          ownerScope: actor.ownerScope,
          workspaceId: nextWorkspaceId,
          projectId: nextProjectId,
          resourceType: "conversation",
          resourceId: conversationId,
          actionType: "conversation_moved",
          summary: `Associated conversation "${String(conv.title).slice(0, 70)}" with project`,
        });
      }

      return {
        conversationId,
        workspaceId: nextWorkspaceId,
        projectId: nextProjectId,
      };
    });
  }

  getActivity(actor: AuthenticatedActor, projectId: string, limit = 40) {
    this.requireProject(actor, projectId);
    return listActivitiesByScope(this.db, actor.ownerScope, { projectId, limit });
  }
}

export function getProjectRepository(): SqliteProjectRepository {
  return new SqliteProjectRepository();
}
