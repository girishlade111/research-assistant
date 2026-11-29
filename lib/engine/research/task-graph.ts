import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  EditableResearchPlan,
  ResearchTaskRecord,
  ResearchTaskStatus,
} from "../../core/research";
import { getResearchRepository } from "../run/store";
import { validatePlanTaskGraph } from "./plans-repository";

function getDbHandle(): DatabaseSync {
  const repo = getResearchRepository() as unknown as {
    getDatabaseHandle?: () => DatabaseSync;
  };
  if (!repo.getDatabaseHandle) {
    throw new Error("Research repository does not expose getDatabaseHandle()");
  }
  return repo.getDatabaseHandle();
}

function safeParseArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

const DEPENDENCY_SATISFIED_STATES = new Set<ResearchTaskStatus>([
  "COMPLETED",
  "PARTIAL",
  "SKIPPED",
]);

export class SqliteResearchTaskRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = db ?? getDbHandle();
  }

  private mapRow(row: Record<string, unknown>): ResearchTaskRecord {
    return {
      id: row.id as string,
      researchId: row.research_id as string,
      planTaskId: row.plan_task_id as string,
      ownerScope: row.owner_scope as string,
      title: row.title as string,
      description: (row.description as string) ?? "",
      taskType: row.task_type as ResearchTaskRecord["taskType"],
      dependsOn: safeParseArray(row.depends_on_json as string),
      status: row.status as ResearchTaskStatus,
      attemptCount: Number(row.attempt_count ?? 0),
      sourceIds: safeParseArray(row.source_ids_json as string),
      evidenceIds: safeParseArray(row.evidence_ids_json as string),
      ...(row.error_message ? { errorMessage: row.error_message as string } : {}),
      ...(row.started_at ? { startedAt: row.started_at as string } : {}),
      ...(row.completed_at ? { completedAt: row.completed_at as string } : {}),
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  seedFromApprovedPlan(
    researchId: string,
    ownerScope: string,
    plan: EditableResearchPlan
  ): ResearchTaskRecord[] {
    const existing = this.listByResearch(researchId);
    if (existing.length > 0) return existing;

    const validation = validatePlanTaskGraph(plan.tasks);
    if (!validation.valid) {
      throw new Error(`Invalid plan task graph: ${validation.error}`);
    }

    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `INSERT INTO research_tasks (
        id, research_id, plan_task_id, owner_scope, title, description, task_type,
        depends_on_json, status, attempt_count, source_ids_json, evidence_ids_json,
        error_message, started_at, completed_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '[]', '[]', NULL, NULL, NULL, ?, ?)`
    );

    for (const task of plan.tasks) {
      const initialStatus: ResearchTaskStatus =
        task.dependsOn.length === 0 ? "READY" : "PENDING";
      stmt.run(
        `rtask-${randomUUID().slice(0, 12)}`,
        researchId,
        task.id,
        ownerScope,
        task.title.slice(0, 240),
        (task.description ?? "").slice(0, 1200),
        task.taskType,
        JSON.stringify(task.dependsOn),
        initialStatus,
        now,
        now
      );
    }

    return this.listByResearch(researchId);
  }

  listByResearch(researchId: string, ownerScope?: string): ResearchTaskRecord[] {
    const rows = ownerScope
      ? (this.db
          .prepare(
            `SELECT * FROM research_tasks WHERE research_id = ? AND owner_scope = ? ORDER BY created_at ASC`
          )
          .all(researchId, ownerScope) as Array<Record<string, unknown>>)
      : (this.db
          .prepare(`SELECT * FROM research_tasks WHERE research_id = ? ORDER BY created_at ASC`)
          .all(researchId) as Array<Record<string, unknown>>);

    return rows.map((row) => this.mapRow(row));
  }

  refreshReadyTasks(researchId: string): ResearchTaskRecord[] {
    const tasks = this.listByResearch(researchId);
    const statusByPlanId = new Map<string, ResearchTaskStatus>();
    for (const t of tasks) statusByPlanId.set(t.planTaskId, t.status);

    const now = new Date().toISOString();
    const updateStmt = this.db.prepare(
      `UPDATE research_tasks SET status = 'READY', updated_at = ? WHERE id = ?`
    );

    for (const t of tasks) {
      if (t.status !== "PENDING") continue;
      const depsSatisfied = t.dependsOn.every((depPlanId) => {
        const st = statusByPlanId.get(depPlanId);
        return st ? DEPENDENCY_SATISFIED_STATES.has(st) : false;
      });
      if (depsSatisfied) {
        updateStmt.run(now, t.id);
      }
    }

    return this.listByResearch(researchId).filter((t) => t.status === "READY");
  }

  updateTask(
    taskId: string,
    patch: {
      status: ResearchTaskStatus;
      attemptCount?: number;
      sourceIds?: string[];
      evidenceIds?: string[];
      errorMessage?: string | null;
      startedAt?: string | null;
      completedAt?: string | null;
    }
  ): ResearchTaskRecord | null {
    const row = this.db
      .prepare(`SELECT * FROM research_tasks WHERE id = ? LIMIT 1`)
      .get(taskId) as Record<string, unknown> | undefined;
    if (!row) return null;

    const current = this.mapRow(row);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE research_tasks
         SET status = ?, attempt_count = ?, source_ids_json = ?, evidence_ids_json = ?,
             error_message = ?, started_at = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.status,
        patch.attemptCount ?? current.attemptCount,
        JSON.stringify(patch.sourceIds ?? current.sourceIds),
        JSON.stringify(patch.evidenceIds ?? current.evidenceIds),
        patch.errorMessage === undefined ? (current.errorMessage ?? null) : patch.errorMessage,
        patch.startedAt === undefined ? (current.startedAt ?? null) : patch.startedAt,
        patch.completedAt === undefined ? (current.completedAt ?? null) : patch.completedAt,
        now,
        taskId
      );

    const updated = this.db
      .prepare(`SELECT * FROM research_tasks WHERE id = ? LIMIT 1`)
      .get(taskId) as Record<string, unknown>;
    return this.mapRow(updated);
  }

  updateByPlanTaskId(
    researchId: string,
    planTaskId: string,
    patch: Parameters<SqliteResearchTaskRepository["updateTask"]>[1]
  ): ResearchTaskRecord | null {
    const row = this.db
      .prepare(
        `SELECT id FROM research_tasks WHERE research_id = ? AND plan_task_id = ? LIMIT 1`
      )
      .get(researchId, planTaskId) as { id: string } | undefined;
    if (!row) return null;
    return this.updateTask(row.id, patch);
  }

  resetFailedTasksForRetry(researchId: string, ownerScope?: string): ResearchTaskRecord[] {
    const tasks = this.listByResearch(researchId, ownerScope);
    const now = new Date().toISOString();
    const stmt = this.db.prepare(
      `UPDATE research_tasks
       SET status = 'PENDING', error_message = NULL, completed_at = NULL, updated_at = ?
       WHERE id = ?`
    );

    const reset: ResearchTaskRecord[] = [];
    for (const task of tasks) {
      if (task.status === "FAILED" || task.status === "CANCELLED" || task.status === "PARTIAL") {
        stmt.run(now, task.id);
        reset.push(task);
      }
    }
    this.refreshReadyTasks(researchId);
    return reset;
  }
}

export async function runTaskDagWaves(options: {
  repo: SqliteResearchTaskRepository;
  researchId: string;
  concurrency?: number;
  shouldStop?: () => boolean;
  onTaskUpdated?: (task: ResearchTaskRecord) => void;
  executeTask: (task: ResearchTaskRecord) => Promise<{
    status?: Extract<ResearchTaskStatus, "COMPLETED" | "PARTIAL" | "FAILED" | "SKIPPED">;
    sourceIds?: string[];
    evidenceIds?: string[];
    errorMessage?: string;
  }>;
}): Promise<ResearchTaskRecord[]> {
  const limit = Math.max(1, Math.min(3, options.concurrency ?? 2));

  while (true) {
    if (options.shouldStop?.()) break;
    const ready = options.repo.refreshReadyTasks(options.researchId);
    if (ready.length === 0) break;

    const batch = ready.slice(0, limit);
    await Promise.all(
      batch.map(async (task) => {
        if (options.shouldStop?.()) return;
        const started = options.repo.updateTask(task.id, {
          status: "RUNNING",
          attemptCount: task.attemptCount + 1,
          startedAt: new Date().toISOString(),
          errorMessage: null,
        });
        if (started) options.onTaskUpdated?.(started);

        try {
          const outcome = await options.executeTask(task);
          const finished = options.repo.updateTask(task.id, {
            status: outcome.status ?? "COMPLETED",
            sourceIds: outcome.sourceIds ?? task.sourceIds,
            evidenceIds: outcome.evidenceIds ?? task.evidenceIds,
            errorMessage: outcome.errorMessage ?? null,
            completedAt: new Date().toISOString(),
          });
          if (finished) options.onTaskUpdated?.(finished);
        } catch (err) {
          const failed = options.repo.updateTask(task.id, {
            status: "FAILED",
            errorMessage: err instanceof Error ? err.message : "Task execution failed",
            completedAt: new Date().toISOString(),
          });
          if (failed) options.onTaskUpdated?.(failed);
        }
      })
    );
  }

  return options.repo.listByResearch(options.researchId);
}

export function getResearchTaskRepository(): SqliteResearchTaskRepository {
  return new SqliteResearchTaskRepository();
}
