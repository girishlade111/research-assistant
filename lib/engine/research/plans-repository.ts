import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  type EditableResearchPlan,
  type PlanDraftStatus,
  type ResearchIntakeRequest,
  type ResearchPlanDraftRecord,
  type ResearchPlanTaskDraft,
} from "../../core/research";
import { getResearchRepository } from "../run/store";

export interface TaskGraphValidationResult {
  valid: boolean;
  error?: string;
  topologicalOrder: string[];
}

export function validatePlanTaskGraph(
  tasks: ResearchPlanTaskDraft[]
): TaskGraphValidationResult {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    return { valid: false, error: "Plan must include at least one task", topologicalOrder: [] };
  }

  const byId = new Map<string, ResearchPlanTaskDraft>();
  for (const task of tasks) {
    if (!task.id.trim()) {
      return { valid: false, error: "Every task must have a non-empty id", topologicalOrder: [] };
    }
    if (byId.has(task.id)) {
      return { valid: false, error: `Duplicate task id: ${task.id}`, topologicalOrder: [] };
    }
    byId.set(task.id, task);
  }

  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  for (const task of tasks) {
    inDegree.set(task.id, 0);
    adjacency.set(task.id, []);
  }

  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      if (dep === task.id) {
        return {
          valid: false,
          error: `Task ${task.id} cannot depend on itself`,
          topologicalOrder: [],
        };
      }
      if (!byId.has(dep)) {
        return {
          valid: false,
          error: `Task ${task.id} references unknown dependency: ${dep}`,
          topologicalOrder: [],
        };
      }
      adjacency.get(dep)!.push(task.id);
      inDegree.set(task.id, (inDegree.get(task.id) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    topologicalOrder.push(current);
    for (const next of adjacency.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (topologicalOrder.length !== tasks.length) {
    return {
      valid: false,
      error: "Task dependency graph contains a cycle",
      topologicalOrder: [],
    };
  }

  return { valid: true, topologicalOrder };
}

function getDbHandle(): DatabaseSync {
  const repo = getResearchRepository() as unknown as {
    getDatabaseHandle?: () => DatabaseSync;
  };
  if (!repo.getDatabaseHandle) {
    throw new Error("Research repository does not expose getDatabaseHandle()");
  }
  return repo.getDatabaseHandle();
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SqliteResearchPlanRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = db ?? getDbHandle();
  }

  private mapRow(row: Record<string, unknown>): ResearchPlanDraftRecord {
    const plan = safeParseJson<EditableResearchPlan>(row.plan_json as string, {
      objective: "",
      scope: "",
      methodology: "",
      language: "auto",
      constraints: [],
      expectedDeliverables: [],
      reportSections: [],
      completionCriteria: [],
      sourcePreferences: [],
      subQuestions: [],
      tasks: [],
      config: {} as EditableResearchPlan["config"],
    });
    const intake = safeParseJson<ResearchIntakeRequest>(row.intake_json as string, {
      question: "",
      preset: "standard",
    });
    const approvedSnapshot = row.approved_snapshot_json
      ? safeParseJson<EditableResearchPlan | undefined>(
          row.approved_snapshot_json as string,
          undefined
        )
      : undefined;

    const tasksCount = plan.tasks?.length ?? 0;
    const maxRounds = plan.config?.maxRounds ?? 2;
    const maxSearchQueries = plan.config?.maxSearchQueries ?? 8;
    const maxSources = plan.config?.maxSelectedSources ?? 12;
    const maxDurationMs = plan.config?.maxDurationMs ?? 180_000;
    const secHigh = Math.round(maxDurationMs / 1000);
    const secLow = Math.max(15, Math.round(secHigh * 0.25));

    return {
      id: row.id as string,
      ownerScope: row.owner_scope as string,
      ...(row.workspace_id ? { workspaceId: row.workspace_id as string } : {}),
      ...(row.project_id ? { projectId: row.project_id as string } : {}),
      ...(row.conversation_id ? { conversationId: row.conversation_id as string } : {}),
      ...(row.parent_plan_id ? { parentPlanId: row.parent_plan_id as string } : {}),
      title: row.title as string,
      status: row.status as PlanDraftStatus,
      version: Number(row.version ?? 1),
      intake,
      plan,
      ...(approvedSnapshot ? { approvedSnapshot } : {}),
      ...(row.approved_at ? { approvedAt: row.approved_at as string } : {}),
      ...(row.research_id ? { researchId: row.research_id as string } : {}),
      estimatedWorkload: {
        taskCount: tasksCount,
        maxRounds,
        maxSearchQueries,
        maxSources,
        estimatedDurationRange:
          secHigh < 120
            ? `Approx. ${secLow}-${secHigh} seconds (upper bound ${secHigh}s)`
            : `Approx. ${Math.max(1, Math.round(secLow / 60))}-${Math.max(1, Math.round(secHigh / 60))} minutes (hard cap ${secHigh}s)`,
        estimatedCostNote: `Bounded by maxModelCalls=${plan.config?.maxModelCalls ?? 12} and maxTokenBudget=${plan.config?.maxTokenBudget ?? 120_000}.`,
      },
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    };
  }

  createDraft(input: {
    id?: string;
    ownerScope: string;
    workspaceId?: string;
    projectId?: string;
    conversationId?: string;
    parentPlanId?: string;
    title: string;
    intake: ResearchIntakeRequest;
    plan: EditableResearchPlan;
    status?: PlanDraftStatus;
    version?: number;
  }): ResearchPlanDraftRecord {
    const check = validatePlanTaskGraph(input.plan.tasks);
    if (!check.valid) {
      throw new Error(`Invalid task graph: ${check.error}`);
    }

    const id = input.id ?? `plan-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const version = input.version ?? 1;
    const status = input.status ?? "AWAITING_APPROVAL";

    this.db
      .prepare(
        `INSERT INTO research_plan_drafts (
          id, owner_scope, workspace_id, project_id, conversation_id, parent_plan_id, title, status, version,
          intake_json, plan_json, approved_snapshot_json, approved_at, research_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`
      )
      .run(
        id,
        input.ownerScope,
        input.workspaceId ?? null,
        input.projectId ?? null,
        input.conversationId ?? null,
        input.parentPlanId ?? null,
        input.title.slice(0, 200),
        status,
        version,
        JSON.stringify(input.intake),
        JSON.stringify(input.plan),
        now,
        now
      );

    return this.getDraft(id, input.ownerScope)!;
  }

  getDraft(planId: string, ownerScope: string): ResearchPlanDraftRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM research_plan_drafts WHERE id = ? AND owner_scope = ? LIMIT 1`
      )
      .get(planId, ownerScope) as Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  listDrafts(
    ownerScope: string,
    options?: { conversationId?: string; status?: PlanDraftStatus; limit?: number }
  ): ResearchPlanDraftRecord[] {
    const clauses = ["owner_scope = ?"];
    const params: Array<string | number> = [ownerScope];

    if (options?.conversationId) {
      clauses.push("conversation_id = ?");
      params.push(options.conversationId);
    }
    if (options?.status) {
      clauses.push("status = ?");
      params.push(options.status);
    }

    const limit = Math.max(1, Math.min(100, options?.limit ?? 40));
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT * FROM research_plan_drafts WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC LIMIT ?`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map((row) => this.mapRow(row));
  }

  updateDraft(
    planId: string,
    ownerScope: string,
    patch: {
      title?: string;
      plan?: EditableResearchPlan;
      revisionPrompt?: string;
      status?: Extract<PlanDraftStatus, "DRAFT" | "AWAITING_APPROVAL" | "CANCELLED">;
    }
  ): ResearchPlanDraftRecord | null {
    const existing = this.getDraft(planId, ownerScope);
    if (!existing) return null;

    if (
      existing.status === "APPROVED" ||
      existing.status === "EXECUTING" ||
      existing.status === "COMPLETED"
    ) {
      throw new Error(
        `Cannot mutate plan in ${existing.status} state; create a revised draft instead.`
      );
    }

    const nextPlan = patch.plan ? structuredClone(patch.plan) : structuredClone(existing.plan);
    if (patch.revisionPrompt?.trim()) {
      const note = patch.revisionPrompt.trim();
      if (!nextPlan.constraints.includes(`Revision: ${note}`)) {
        nextPlan.constraints = [...nextPlan.constraints, `Revision: ${note}`];
      }
      // Also attach a custom search query or update sub-questions deterministically if short
      if (nextPlan.subQuestions.length > 0 && !note.includes("\n")) {
        const lastIdx = nextPlan.subQuestions.length - 1;
        nextPlan.subQuestions[lastIdx] = {
          ...nextPlan.subQuestions[lastIdx],
          queries: Array.from(
            new Set([
              ...nextPlan.subQuestions[lastIdx].queries,
              `${existing.intake.question} ${note}`.slice(0, 220),
            ])
          ).slice(0, 5),
        };
      }
    }

    const check = validatePlanTaskGraph(nextPlan.tasks);
    if (!check.valid) {
      throw new Error(`Invalid task graph: ${check.error}`);
    }

    const now = new Date().toISOString();
    const nextVersion = existing.version + 1;

    this.db
      .prepare(
        `UPDATE research_plan_drafts
         SET title = ?, status = ?, version = ?, plan_json = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        (patch.title ?? existing.title).slice(0, 200),
        patch.status ?? existing.status,
        nextVersion,
        JSON.stringify(nextPlan),
        now,
        planId,
        ownerScope
      );

    return this.getDraft(planId, ownerScope);
  }

  reviseAsNewDraft(
    planId: string,
    ownerScope: string,
    patch: { title?: string; plan?: EditableResearchPlan; revisionPrompt?: string }
  ): ResearchPlanDraftRecord | null {
    const existing = this.getDraft(planId, ownerScope);
    if (!existing) return null;

    const now = new Date().toISOString();
    if (existing.status === "DRAFT" || existing.status === "AWAITING_APPROVAL") {
      this.db
        .prepare(
          `UPDATE research_plan_drafts SET status = 'SUPERSEDED', updated_at = ? WHERE id = ? AND owner_scope = ?`
        )
        .run(now, planId, ownerScope);
    }

    const nextPlan = patch.plan ? structuredClone(patch.plan) : structuredClone(existing.plan);
    if (patch.revisionPrompt?.trim()) {
      nextPlan.constraints = [...nextPlan.constraints, `Revision: ${patch.revisionPrompt.trim()}`];
    }

    return this.createDraft({
      ownerScope,
      workspaceId: existing.workspaceId,
      projectId: existing.projectId,
      conversationId: existing.conversationId,
      parentPlanId: existing.id,
      title: patch.title ?? existing.title,
      intake: existing.intake,
      plan: nextPlan,
      status: "AWAITING_APPROVAL",
      version: existing.version + 1,
    });
  }

  approveDraft(planId: string, ownerScope: string): ResearchPlanDraftRecord | null {
    const existing = this.getDraft(planId, ownerScope);
    if (!existing) return null;

    if (existing.status === "CANCELLED" || existing.status === "SUPERSEDED") {
      throw new Error(`Cannot approve plan in ${existing.status} state.`);
    }
    if (existing.status === "APPROVED" && existing.approvedSnapshot) {
      return existing;
    }

    const check = validatePlanTaskGraph(existing.plan.tasks);
    if (!check.valid) {
      throw new Error(`Cannot approve plan with invalid task graph: ${check.error}`);
    }

    const snapshot = structuredClone(existing.plan);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE research_plan_drafts
         SET status = 'APPROVED', approved_snapshot_json = ?, approved_at = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(JSON.stringify(snapshot), now, now, planId, ownerScope);

    return this.getDraft(planId, ownerScope);
  }

  linkExecution(planId: string, ownerScope: string, researchId: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE research_plan_drafts
         SET status = 'EXECUTING', research_id = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(researchId, now, planId, ownerScope);
  }

  markCompleted(planId: string, ownerScope: string): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE research_plan_drafts
         SET status = 'COMPLETED', updated_at = ?
         WHERE id = ? AND owner_scope = ? AND status = 'EXECUTING'`
      )
      .run(now, planId, ownerScope);
  }
}

export function getResearchPlanRepository(): SqliteResearchPlanRepository {
  return new SqliteResearchPlanRepository();
}
