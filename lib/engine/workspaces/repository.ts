import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  WorkspacePreferences,
  WorkspaceRecord,
  WorkspaceType,
} from "../../core/projects";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { listActivitiesByScope, recordProjectActivity } from "../projects/activity";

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

function mapWorkspaceRow(row: Record<string, unknown>): WorkspaceRecord {
  let preferences: WorkspacePreferences = {};
  if (typeof row.preferences_json === "string" && row.preferences_json) {
    try {
      preferences = JSON.parse(row.preferences_json) as WorkspacePreferences;
    } catch {
      preferences = {};
    }
  }
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    name: String(row.name),
    description: String(row.description ?? ""),
    workspaceType: String(row.workspace_type) as WorkspaceType,
    icon: String(row.icon ?? "briefcase"),
    color: String(row.color ?? "#3b82f6"),
    favorite: Boolean(row.favorite),
    isDefault: Boolean(row.is_default),
    archived: Boolean(row.archived),
    ...(row.archived_at ? { archivedAt: String(row.archived_at) } : {}),
    preferences,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteWorkspaceRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  private withTx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const res = fn();
      this.db.exec("COMMIT");
      return res;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  ensureDefaultWorkspace(actor: AuthenticatedActor): WorkspaceRecord {
    const existingDefault = this.db
      .prepare(
        `SELECT * FROM workspaces
         WHERE owner_scope = ? AND archived = 0
         ORDER BY is_default DESC, created_at ASC
         LIMIT 1`
      )
      .get(actor.ownerScope) as Record<string, unknown> | undefined;

    if (existingDefault) return mapWorkspaceRow(existingDefault);

    return this.createWorkspace(actor, {
      name: "Personal Workspace",
      description: "Default personal workspace for research and conversations.",
      workspaceType: "personal",
      icon: "briefcase",
      color: "#3b82f6",
      isDefault: true,
      preferences: {},
    });
  }

  listWorkspaces(
    actor: AuthenticatedActor,
    options?: { includeArchived?: boolean; search?: string; limit?: number }
  ): WorkspaceRecord[] {
    // Ensure at least one default personal workspace exists for this actor
    if (!options?.includeArchived) {
      const countRow = this.db
        .prepare("SELECT COUNT(*) AS cnt FROM workspaces WHERE owner_scope = ?")
        .get(actor.ownerScope) as { cnt?: number } | undefined;
      if (Number(countRow?.cnt ?? 0) === 0) {
        this.ensureDefaultWorkspace(actor);
      }
    }

    const clauses = ["owner_scope = ?"];
    const params: Array<string | number> = [actor.ownerScope];

    if (!options?.includeArchived) {
      clauses.push("archived = 0");
    }
    if (options?.search?.trim()) {
      clauses.push("(LOWER(name) LIKE ? OR LOWER(description) LIKE ?)");
      const q = `%${options.search.trim().toLowerCase()}%`;
      params.push(q, q);
    }
    const limit = Math.max(1, Math.min(100, options?.limit ?? 50));
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM workspaces
         WHERE ${clauses.join(" AND ")}
         ORDER BY favorite DESC, is_default DESC, updated_at DESC
         LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapWorkspaceRow);
  }

  getWorkspace(actor: AuthenticatedActor, workspaceId: string): WorkspaceRecord | null {
    const row = this.db
      .prepare("SELECT * FROM workspaces WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(workspaceId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapWorkspaceRow(row) : null;
  }

  requireWorkspace(actor: AuthenticatedActor, workspaceId: string): WorkspaceRecord {
    const ws = this.getWorkspace(actor, workspaceId);
    if (!ws) {
      throw new ResearchError("Workspace not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    return ws;
  }

  createWorkspace(
    actor: AuthenticatedActor,
    input: {
      id?: string;
      name: string;
      description?: string;
      workspaceType?: WorkspaceType;
      icon?: string;
      color?: string;
      isDefault?: boolean;
      preferences?: WorkspacePreferences;
    }
  ): WorkspaceRecord {
    const id = input.id ?? `ws_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();

    return this.withTx(() => {
      if (input.isDefault) {
        this.db
          .prepare("UPDATE workspaces SET is_default = 0 WHERE owner_scope = ?")
          .run(actor.ownerScope);
      }
      this.db
        .prepare(
          `INSERT INTO workspaces (
            id, owner_scope, owner_actor_id, name, description, workspace_type,
            icon, color, favorite, is_default, archived, archived_at,
            preferences_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, NULL, ?, ?, ?)`
        )
        .run(
          id,
          actor.ownerScope,
          actor.actorId,
          input.name.trim().slice(0, 120),
          (input.description ?? "").trim().slice(0, 1000),
          input.workspaceType ?? "personal",
          input.icon ?? "briefcase",
          input.color ?? "#3b82f6",
          input.isDefault ? 1 : 0,
          JSON.stringify(input.preferences ?? {}),
          now,
          now
        );

      recordProjectActivity(this.db, {
        ownerScope: actor.ownerScope,
        workspaceId: id,
        resourceType: "workspace",
        resourceId: id,
        actionType: "workspace_created",
        summary: `Created workspace "${input.name.trim().slice(0, 80)}"`,
      });

      return this.getWorkspace(actor, id)!;
    });
  }

  updateWorkspace(
    actor: AuthenticatedActor,
    workspaceId: string,
    patch: {
      name?: string;
      description?: string;
      workspaceType?: WorkspaceType;
      icon?: string;
      color?: string;
      favorite?: boolean;
      isDefault?: boolean;
      archived?: boolean;
      preferences?: WorkspacePreferences;
    }
  ): WorkspaceRecord | null {
    const existing = this.getWorkspace(actor, workspaceId);
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextPrefs: WorkspacePreferences = patch.preferences
      ? { ...existing.preferences, ...patch.preferences }
      : existing.preferences;

    return this.withTx(() => {
      if (patch.isDefault) {
        this.db
          .prepare("UPDATE workspaces SET is_default = 0 WHERE owner_scope = ?")
          .run(actor.ownerScope);
      }

      const nextArchived = patch.archived ?? existing.archived;
      const archivedAt =
        patch.archived === true
          ? now
          : patch.archived === false
            ? null
            : existing.archivedAt ?? null;

      this.db
        .prepare(
          `UPDATE workspaces
           SET name = ?, description = ?, workspace_type = ?, icon = ?, color = ?,
               favorite = ?, is_default = ?, archived = ?, archived_at = ?,
               preferences_json = ?, updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(
          (patch.name ?? existing.name).trim().slice(0, 120),
          (patch.description ?? existing.description).trim().slice(0, 1000),
          patch.workspaceType ?? existing.workspaceType,
          patch.icon ?? existing.icon,
          patch.color ?? existing.color,
          (patch.favorite ?? existing.favorite) ? 1 : 0,
          (patch.isDefault ?? existing.isDefault) ? 1 : 0,
          nextArchived ? 1 : 0,
          archivedAt,
          JSON.stringify(nextPrefs),
          now,
          workspaceId,
          actor.ownerScope
        );

      recordProjectActivity(this.db, {
        ownerScope: actor.ownerScope,
        workspaceId,
        resourceType: "workspace",
        resourceId: workspaceId,
        actionType:
          patch.archived === true
            ? "workspace_archived"
            : patch.archived === false
              ? "workspace_restored"
              : "workspace_updated",
        summary: `Updated workspace "${(patch.name ?? existing.name).slice(0, 80)}"`,
      });

      return this.getWorkspace(actor, workspaceId);
    });
  }

  deleteWorkspace(
    actor: AuthenticatedActor,
    workspaceId: string
  ): { deleted: boolean; detachedConversations: number; detachedRuns: number } {
    const existing = this.getWorkspace(actor, workspaceId);
    if (!existing) {
      throw new ResearchError("Workspace not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    if (existing.isDefault) {
      throw new ResearchError("Default workspace cannot be deleted", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    // Refuse deletion if any active research run belongs to this workspace or its projects
    const runStates = this.db
      .prepare(
        `SELECT state FROM research_runs
         WHERE session_id = ? AND (workspace_id = ? OR project_id IN (SELECT id FROM projects WHERE workspace_id = ? AND owner_scope = ?))`
      )
      .all(actor.ownerScope, workspaceId, workspaceId, actor.ownerScope) as Array<{
      state: string;
    }>;

    if (runStates.some((r) => ACTIVE_RUN_STATES.has(r.state))) {
      throw new ResearchError(
        "Cannot delete workspace while research runs are actively executing",
        "invalid_request",
        { statusCode: 409, retryable: false }
      );
    }

    return this.withTx(() => {
      // Preserve historical conversations and research runs by detaching association safely
      const convRes = this.db
        .prepare(
          `UPDATE conversations SET workspace_id = NULL, project_id = NULL
           WHERE owner_scope = ? AND (workspace_id = ? OR project_id IN (SELECT id FROM projects WHERE workspace_id = ? AND owner_scope = ?))`
        )
        .run(actor.ownerScope, workspaceId, workspaceId, actor.ownerScope);

      const runsRes = this.db
        .prepare(
          `UPDATE research_runs SET workspace_id = NULL, project_id = NULL
           WHERE session_id = ? AND (workspace_id = ? OR project_id IN (SELECT id FROM projects WHERE workspace_id = ? AND owner_scope = ?))`
        )
        .run(actor.ownerScope, workspaceId, workspaceId, actor.ownerScope);

      const delRes = this.db
        .prepare("DELETE FROM workspaces WHERE id = ? AND owner_scope = ?")
        .run(workspaceId, actor.ownerScope);

      return {
        deleted: Number(delRes.changes) > 0,
        detachedConversations: Number(convRes.changes ?? 0),
        detachedRuns: Number(runsRes.changes ?? 0),
      };
    });
  }

  getActivity(actor: AuthenticatedActor, workspaceId: string, limit = 40) {
    this.requireWorkspace(actor, workspaceId);
    return listActivitiesByScope(this.db, actor.ownerScope, { workspaceId, limit });
  }
}

export function getWorkspaceRepository(): SqliteWorkspaceRepository {
  return new SqliteWorkspaceRepository();
}
