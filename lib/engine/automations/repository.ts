import { createHash, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AutomationActionConfig,
  AutomationBudgetLimits,
  AutomationRecord,
  AutomationRunRecord,
  AutomationRunState,
  AutomationTriggerConfig,
  AutomationType,
} from "../../core/automations";
import type { ArtifactType } from "../../core/artifacts";
import type { ApplicationEvent, AuthenticatedActor } from "../../core/contracts";
import type { ApiKeys, WorkflowMode } from "../types";
import { assertPermission } from "../security/authz";
import { ResearchError } from "../errors";
import { SqliteExecutionRepository } from "../agents/executions";
import { ArtifactGenerator } from "../artifacts/generator";
import { SqliteArtifactRepository } from "../artifacts/repository";
import { runConnectorSync } from "../connectors/sync";
import { getApplicationEventBus } from "../events/bus";
import { getIntegrationDbHandle } from "../integrations/credentials";
import { SqliteNotificationRepository } from "../notifications/repository";
import { SqliteProjectRepository } from "../projects/repository";
import { enqueueResearchJob } from "../run/worker";
import { executeWorkflowRuntime } from "../workflows/runner";
import {
  computeNextRunAt,
  evaluateDueOccurrences,
  validateCronExpression,
} from "./scheduler";

function mapAutomationRow(row: Record<string, unknown>): AutomationRecord {
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    workspaceId: row.workspace_id ? String(row.workspace_id) : undefined,
    projectId: row.project_id ? String(row.project_id) : undefined,
    name: String(row.name),
    description: String(row.description ?? ""),
    automationType: String(row.automation_type) as AutomationType,
    trigger: JSON.parse(String(row.trigger_json)) as AutomationTriggerConfig,
    action: JSON.parse(String(row.action_json)) as AutomationActionConfig,
    budget: JSON.parse(String(row.budget_json)) as AutomationBudgetLimits,
    enabled: Number(row.enabled ?? 1) === 1,
    paused: Number(row.paused ?? 0) === 1,
    version: Number(row.version ?? 1),
    nextRunAt: row.next_run_at ? String(row.next_run_at) : undefined,
    lastRunAt: row.last_run_at ? String(row.last_run_at) : undefined,
    lastRunStatus: row.last_run_status
      ? (String(row.last_run_status) as AutomationRunState)
      : undefined,
    lastError: row.last_error ? String(row.last_error) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapAutomationRunRow(row: Record<string, unknown>): AutomationRunRecord {
  return {
    id: String(row.id),
    automationId: String(row.automation_id),
    ownerScope: String(row.owner_scope),
    configVersion: Number(row.config_version ?? 1),
    occurrenceKey: String(row.occurrence_key),
    scheduledFor: row.scheduled_for ? String(row.scheduled_for) : undefined,
    triggerType: String(row.trigger_type) as AutomationRunRecord["triggerType"],
    state: String(row.state) as AutomationRunState,
    startedAt: row.started_at ? String(row.started_at) : undefined,
    completedAt: row.completed_at ? String(row.completed_at) : undefined,
    generatedArtifactId: row.generated_artifact_id
      ? String(row.generated_artifact_id)
      : undefined,
    researchRunId: row.research_run_id ? String(row.research_run_id) : undefined,
    workflowExecutionId: row.workflow_execution_id
      ? String(row.workflow_execution_id)
      : undefined,
    connectorSyncJobId: row.connector_sync_job_id
      ? String(row.connector_sync_job_id)
      : undefined,
    approvalId: row.approval_id ? String(row.approval_id) : undefined,
    usage: row.usage_json
      ? (JSON.parse(String(row.usage_json)) as Record<string, number | null>)
      : {},
    summary: row.summary ? String(row.summary) : undefined,
    errorMessage: row.error_message ? String(row.error_message) : undefined,
    retryCount: Number(row.retry_count ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

const DEFAULT_BUDGET: AutomationBudgetLimits = {
  maxRunsPerDay: 24,
  maxDurationMs: 120_000,
  maxModelCalls: 12,
  maxTokens: 20_000,
  allowPaidModel: false,
  requireApprovalForExternalWrites: true,
};

export class SqliteAutomationRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getIntegrationDbHandle(db);
  }

  private assertProjectAccess(actor: AuthenticatedActor, projectId?: string): void {
    if (!projectId) return;
    new SqliteProjectRepository(this.db).requireProject(actor, projectId);
  }

  private validateTrigger(trigger: AutomationTriggerConfig): void {
    if (trigger.mode === "schedule" && trigger.frequency === "cron") {
      if (!trigger.cronExpression || !validateCronExpression(trigger.cronExpression)) {
        throw new ResearchError(
          `Invalid cron expression "${trigger.cronExpression ?? ""}"`,
          "invalid_request",
          { statusCode: 400 }
        );
      }
    }
  }

  createAutomation(
    actor: AuthenticatedActor,
    input: {
      name: string;
      description?: string;
      workspaceId?: string;
      projectId?: string;
      automationType: AutomationType;
      trigger: AutomationTriggerConfig;
      action: AutomationActionConfig;
      budget?: Partial<AutomationBudgetLimits>;
      enabled?: boolean;
    }
  ): AutomationRecord {
    assertPermission(actor, "conversations:write");
    this.assertProjectAccess(actor, input.projectId);
    this.validateTrigger(input.trigger);

    const id = `aut_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    const enabled = input.enabled ?? true;
    const budget: AutomationBudgetLimits = {
      ...DEFAULT_BUDGET,
      ...(input.budget ?? {}),
    };
    const nextRunAt =
      enabled && input.trigger.mode === "schedule"
        ? computeNextRunAt(input.trigger, new Date())
        : undefined;

    this.db
      .prepare(
        `INSERT INTO automations (
          id, owner_scope, owner_actor_id, workspace_id, project_id, name, description,
          automation_type, trigger_json, action_json, budget_json, enabled, paused,
          version, next_run_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        actor.actorId,
        input.workspaceId ?? null,
        input.projectId ?? null,
        input.name.trim(),
        (input.description ?? "").trim(),
        input.automationType,
        JSON.stringify(input.trigger),
        JSON.stringify(input.action),
        JSON.stringify(budget),
        enabled ? 1 : 0,
        nextRunAt ?? null,
        now,
        now
      );

    return this.getAutomation(actor, id)!;
  }

  getAutomation(actor: AuthenticatedActor, automationId: string): AutomationRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM automations WHERE id = ? AND owner_scope = ?")
      .get(automationId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapAutomationRow(row) : null;
  }

  requireAutomation(actor: AuthenticatedActor, automationId: string): AutomationRecord {
    const rec = this.getAutomation(actor, automationId);
    if (!rec) {
      throw new ResearchError("Automation not found", "invalid_request", { statusCode: 404 });
    }
    return rec;
  }

  listAutomations(
    actor: AuthenticatedActor,
    filters?: { projectId?: string; automationType?: AutomationType; enabled?: boolean }
  ): AutomationRecord[] {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?"];
    const args: Array<string | number> = [actor.ownerScope];
    if (filters?.projectId) {
      clauses.push("project_id = ?");
      args.push(filters.projectId);
    }
    if (filters?.automationType) {
      clauses.push("automation_type = ?");
      args.push(filters.automationType);
    }
    if (filters?.enabled !== undefined) {
      clauses.push("enabled = ?");
      args.push(filters.enabled ? 1 : 0);
    }
    const rows = this.db
      .prepare(`SELECT * FROM automations WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC`)
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map(mapAutomationRow);
  }

  updateAutomation(
    actor: AuthenticatedActor,
    automationId: string,
    patch: {
      name?: string;
      description?: string;
      trigger?: AutomationTriggerConfig;
      action?: AutomationActionConfig;
      budget?: Partial<AutomationBudgetLimits>;
      enabled?: boolean;
      paused?: boolean;
      nextRunAt?: string | null;
    }
  ): AutomationRecord {
    assertPermission(actor, "conversations:write");
    const existing = this.requireAutomation(actor, automationId);
    const nextTrigger = patch.trigger ?? existing.trigger;
    this.validateTrigger(nextTrigger);
    const nextAction = patch.action ?? existing.action;
    const nextBudget: AutomationBudgetLimits = {
      ...existing.budget,
      ...(patch.budget ?? {}),
    };
    const nextEnabled = patch.enabled ?? existing.enabled;
    const nextPaused = patch.paused ?? existing.paused;
    const configChanged =
      patch.trigger !== undefined ||
      patch.action !== undefined ||
      patch.budget !== undefined;
    const nextVersion = configChanged ? existing.version + 1 : existing.version;
    const now = new Date().toISOString();

    let nextRunAt = existing.nextRunAt;
    if (patch.nextRunAt !== undefined) {
      nextRunAt = patch.nextRunAt ?? undefined;
    } else if (patch.trigger !== undefined || patch.enabled !== undefined || patch.paused !== undefined) {
      nextRunAt =
        nextEnabled && !nextPaused && nextTrigger.mode === "schedule"
          ? computeNextRunAt(nextTrigger, new Date())
          : undefined;
    }

    this.db
      .prepare(
        `UPDATE automations SET
          name = ?, description = ?, trigger_json = ?, action_json = ?, budget_json = ?,
          enabled = ?, paused = ?, version = ?, next_run_at = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        patch.name?.trim() ?? existing.name,
        patch.description !== undefined ? patch.description.trim() : existing.description,
        JSON.stringify(nextTrigger),
        JSON.stringify(nextAction),
        JSON.stringify(nextBudget),
        nextEnabled ? 1 : 0,
        nextPaused ? 1 : 0,
        nextVersion,
        nextRunAt ?? null,
        now,
        automationId,
        actor.ownerScope
      );

    return this.getAutomation(actor, automationId)!;
  }

  deleteAutomation(actor: AuthenticatedActor, automationId: string): boolean {
    assertPermission(actor, "conversations:write");
    const res = this.db
      .prepare("DELETE FROM automations WHERE id = ? AND owner_scope = ?")
      .run(automationId, actor.ownerScope);
    return Number(res.changes ?? 0) > 0;
  }

  listRuns(
    actor: AuthenticatedActor,
    automationId?: string,
    limit: number = 40
  ): AutomationRunRecord[] {
    assertPermission(actor, "conversations:read");
    const capped = Math.max(1, Math.min(100, limit));
    if (automationId) {
      this.requireAutomation(actor, automationId);
      const rows = this.db
        .prepare(
          "SELECT * FROM automation_runs WHERE automation_id = ? AND owner_scope = ? ORDER BY created_at DESC LIMIT ?"
        )
        .all(automationId, actor.ownerScope, capped) as Array<Record<string, unknown>>;
      return rows.map(mapAutomationRunRow);
    }
    const rows = this.db
      .prepare(
        "SELECT * FROM automation_runs WHERE owner_scope = ? ORDER BY created_at DESC LIMIT ?"
      )
      .all(actor.ownerScope, capped) as Array<Record<string, unknown>>;
    return rows.map(mapAutomationRunRow);
  }

  getRun(actor: AuthenticatedActor, runId: string): AutomationRunRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM automation_runs WHERE id = ? AND owner_scope = ?")
      .get(runId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapAutomationRunRow(row) : null;
  }

  countRunsToday(ownerScope: string, automationId: string): number {
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM automation_runs
         WHERE owner_scope = ? AND automation_id = ?
           AND created_at >= ?
           AND state NOT IN ('CANCELLED')`
      )
      .get(ownerScope, automationId, startOfDay.toISOString()) as { cnt?: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  tryAcquireLease(automationId: string, runId: string, workerId: string, ttlMs = 120_000): boolean {
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresIso = new Date(now.getTime() + ttlMs).toISOString();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare("DELETE FROM automation_leases WHERE automation_id = ? AND lease_expires_at <= ?")
        .run(automationId, nowIso);
      const existing = this.db
        .prepare("SELECT automation_id FROM automation_leases WHERE automation_id = ?")
        .get(automationId);
      if (existing) {
        this.db.exec("ROLLBACK");
        return false;
      }
      this.db
        .prepare(
          `INSERT INTO automation_leases (automation_id, worker_id, run_id, lease_expires_at, updated_at)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(automationId, workerId, runId, expiresIso, nowIso);
      this.db.exec("COMMIT");
      return true;
    } catch {
      this.db.exec("ROLLBACK");
      return false;
    }
  }

  releaseLease(automationId: string, runId?: string): void {
    if (runId) {
      this.db
        .prepare("DELETE FROM automation_leases WHERE automation_id = ? AND run_id = ?")
        .run(automationId, runId);
    } else {
      this.db
        .prepare("DELETE FROM automation_leases WHERE automation_id = ?")
        .run(automationId);
    }
  }

  recoverInterruptedAutomationsOnStartup(): number {
    const now = new Date().toISOString();
    this.db.prepare("DELETE FROM automation_leases WHERE lease_expires_at <= ?").run(now);
    const res = this.db
      .prepare(
        `UPDATE automation_runs
         SET state = 'FAILED', error_message = 'Worker restarted before automation completion',
             completed_at = ?, updated_at = ?
         WHERE state IN ('QUEUED', 'RUNNING')`
      )
      .run(now, now);
    this.db.exec("DELETE FROM automation_leases");
    return Number(res.changes ?? 0);
  }

  recordEventDeduplication(
    automationId: string,
    ownerScope: string,
    sourceEventId: string,
    eventType: string,
    resourceId: string
  ): boolean {
    try {
      this.db
        .prepare(
          `INSERT INTO automation_events (id, automation_id, owner_scope, source_event_id, event_type, resource_id, processed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `aev_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          automationId,
          ownerScope,
          sourceEventId,
          eventType,
          resourceId,
          new Date().toISOString()
        );
      return true;
    } catch {
      return false;
    }
  }
}

function buildPendingApprovalForExternalAction(
  db: DatabaseSync,
  actor: AuthenticatedActor,
  automation: AutomationRecord
): string {
  const execRepo = new SqliteExecutionRepository(db);
  const exec = execRepo.createExecution(actor, {
    executionType: "workflow",
    workspaceId: automation.workspaceId,
    projectId: automation.projectId,
    status: "WAITING_FOR_APPROVAL",
    resumable: true,
    inputPrompt: `Automation "${automation.name}" external write approval`,
    snapshot: { automationId: automation.id },
  });
  const argsPayload = {
    channel: automation.action.externalDeliveryChannel ?? "email",
    connectorId: automation.action.externalDeliveryConnectorId ?? null,
    destination: automation.action.externalDeliveryDestination ?? null,
  };
  const argsHash = createHash("sha256")
    .update(JSON.stringify(argsPayload))
    .digest("hex");
  const inv = execRepo.createToolInvocation(actor, {
    executionId: exec.id,
    toolId: `automation_external_${argsPayload.channel}`,
    riskClass: "EXTERNAL_WRITE",
    argumentsJson: argsPayload,
    argsHash,
    status: "PENDING_APPROVAL",
  });
  const appr = execRepo.createApproval(actor, {
    invocationId: inv.id,
    executionId: exec.id,
    toolId: `automation_external_${argsPayload.channel}`,
    requestedAction: `Deliver automation "${automation.name}" output externally via ${argsPayload.channel}`,
    affectedResource: automation.id,
    argumentsJson: argsPayload,
    argsHash,
    expectedSideEffect: `Outbound delivery to ${argsPayload.destination ?? "configured destination"}`,
    destination: argsPayload.destination ?? argsPayload.channel,
    riskClass: "EXTERNAL_WRITE",
  });
  return appr.id;
}

export async function triggerAutomationRun(params: {
  actor: AuthenticatedActor;
  automationId: string;
  triggerType: "schedule" | "manual" | "event" | "retry";
  occurrenceKey?: string;
  scheduledFor?: string;
  apiKeys?: ApiKeys;
  allowPaidModel?: boolean;
  mockMode?: boolean;
  approvedExternalDelivery?: boolean;
  eventDepth?: number;
  db?: DatabaseSync;
}): Promise<{ run: AutomationRunRecord; deduplicated: boolean }> {
  const db = getIntegrationDbHandle(params.db);
  const repo = new SqliteAutomationRepository(db);
  const notifRepo = new SqliteNotificationRepository(db);
  const automation = repo.requireAutomation(params.actor, params.automationId);

  if (automation.paused && params.triggerType === "schedule") {
    throw new ResearchError("Automation is paused", "invalid_request", { statusCode: 409 });
  }

  const occurrenceKey =
    params.occurrenceKey ??
    `${params.triggerType}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const runId = `arun_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
  const now = new Date().toISOString();

  // Enforce atomic occurrence deduplication via UNIQUE(automation_id, occurrence_key)
  try {
    db.prepare(
      `INSERT INTO automation_runs (
        id, automation_id, owner_scope, config_version, occurrence_key, scheduled_for,
        trigger_type, state, started_at, usage_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?, '{}', ?, ?)`
    ).run(
      runId,
      automation.id,
      params.actor.ownerScope,
      automation.version,
      occurrenceKey,
      params.scheduledFor ?? null,
      params.triggerType,
      now,
      now,
      now
    );
  } catch {
    const existingRow = db
      .prepare(
        "SELECT * FROM automation_runs WHERE automation_id = ? AND occurrence_key = ? LIMIT 1"
      )
      .get(automation.id, occurrenceKey) as Record<string, unknown> | undefined;
    if (!existingRow) {
      throw new ResearchError("Failed to create automation run", "persistence_failure", {
        statusCode: 500,
      });
    }
    return {
      run: {
        id: String(existingRow.id),
        automationId: String(existingRow.automation_id),
        ownerScope: String(existingRow.owner_scope),
        configVersion: Number(existingRow.config_version ?? 1),
        occurrenceKey: String(existingRow.occurrence_key),
        scheduledFor: existingRow.scheduled_for ? String(existingRow.scheduled_for) : undefined,
        triggerType: String(existingRow.trigger_type) as AutomationRunRecord["triggerType"],
        state: String(existingRow.state) as AutomationRunState,
        retryCount: Number(existingRow.retry_count ?? 0),
        usage: {},
        createdAt: String(existingRow.created_at),
        updatedAt: String(existingRow.updated_at),
      },
      deduplicated: true,
    };
  }

  // Enforce daily budget ceiling
  const runsToday = repo.countRunsToday(params.actor.ownerScope, automation.id);
  if (runsToday > automation.budget.maxRunsPerDay) {
    const errMsg = `Daily budget limit reached (${automation.budget.maxRunsPerDay} runs/day)`;
    db.prepare(
      `UPDATE automation_runs SET state = 'BLOCKED', error_message = ?, completed_at = ?, updated_at = ? WHERE id = ?`
    ).run(errMsg, now, now, runId);
    db.prepare(
      `UPDATE automations SET last_run_at = ?, last_run_status = 'BLOCKED', last_error = ?, updated_at = ? WHERE id = ?`
    ).run(now, errMsg, now, automation.id);
    notifRepo.createNotification(params.actor, {
      category: "budget_exhausted",
      title: `Automation blocked: ${automation.name}`,
      description: errMsg,
      priority: "high",
      resourceKind: "automation",
      resourceId: automation.id,
      projectId: automation.projectId,
    });
    return { run: repo.getRun(params.actor, runId)!, deduplicated: false };
  }

  // Enforce external write approval policy if external delivery is configured
  const hasExternalDelivery =
    automation.action.externalDeliveryChannel &&
    automation.action.externalDeliveryChannel !== "none";
  if (
    hasExternalDelivery &&
    automation.budget.requireApprovalForExternalWrites &&
    !params.approvedExternalDelivery
  ) {
    const approvalId = buildPendingApprovalForExternalAction(db, params.actor, automation);
    db.prepare(
      `UPDATE automation_runs SET state = 'WAITING_FOR_APPROVAL', approval_id = ?, summary = ?, updated_at = ? WHERE id = ?`
    ).run(
      approvalId,
      `Waiting for user approval before outbound ${automation.action.externalDeliveryChannel} delivery.`,
      now,
      runId
    );
    db.prepare(
      `UPDATE automations SET last_run_at = ?, last_run_status = 'WAITING_FOR_APPROVAL', updated_at = ? WHERE id = ?`
    ).run(now, now, automation.id);
    notifRepo.createNotification(params.actor, {
      category: "approval_required",
      title: `Approval needed: ${automation.name}`,
      description: `External delivery via ${automation.action.externalDeliveryChannel} requires approval.`,
      priority: "high",
      resourceKind: "automation_run",
      resourceId: runId,
      projectId: automation.projectId,
    });
    return { run: repo.getRun(params.actor, runId)!, deduplicated: false };
  }

  // Acquire overlap lease unless allowOverlap is enabled
  const workerId = `auto_worker_${process.pid}`;
  if (!automation.trigger.allowOverlap) {
    const acquired = repo.tryAcquireLease(
      automation.id,
      runId,
      workerId,
      automation.budget.maxDurationMs
    );
    if (!acquired) {
      const errMsg = "Skipped due to active overlap lease lock";
      db.prepare(
        `UPDATE automation_runs SET state = 'BLOCKED', error_message = ?, completed_at = ?, updated_at = ? WHERE id = ?`
      ).run(errMsg, now, now, runId);
      return { run: repo.getRun(params.actor, runId)!, deduplicated: false };
    }
  }

  db.prepare("UPDATE automation_runs SET state = 'RUNNING', updated_at = ? WHERE id = ?").run(
    new Date().toISOString(),
    runId
  );

  let finalState: AutomationRunState = "COMPLETED";
  let generatedArtifactId: string | undefined;
  let researchRunId: string | undefined;
  let workflowExecutionId: string | undefined;
  let connectorSyncJobId: string | undefined;
  let summary = "";
  let errorMessage: string | undefined;
  const allowPaid = Boolean(params.allowPaidModel && automation.budget.allowPaidModel);
  const apiKeys = params.apiKeys ?? {};

  try {
    const type = automation.automationType;
    if (type === "SCHEDULED_RESEARCH") {
      const topic =
        automation.action.targetResearchTopic?.trim() ||
        `Scheduled digest: ${automation.name}`;
      if (params.mockMode) {
        const artifact = await new ArtifactGenerator(db).generate(params.actor, {
          name: `${automation.name} Research Digest`,
          artifactType: (automation.action.artifactType as ArtifactType) || "RESEARCH_REPORT",
          prompt: topic,
          projectId: automation.projectId,
          workspaceId: automation.workspaceId,
          kbIds: automation.action.kbId ? [automation.action.kbId] : undefined,
          apiKeys,
          allowPaidModel: allowPaid,
          mockMode: true,
        });
        generatedArtifactId = artifact.id;
        summary = `Executed scheduled research digest for "${topic}"`;
      } else {
        const queued = enqueueResearchJob({
          sessionId: params.actor.ownerScope,
          workspaceId: automation.workspaceId,
          projectId: automation.projectId,
          title: automation.name,
          query: topic,
          workflowMode: "research" as WorkflowMode,
          mode: "deep",
          selectedModel: automation.action.model || "gemini-2.5-flash",
          webSearchEnabled: true,
          files: [],
          apiKeys,
          preset: automation.action.researchPreset,
          knowledgeBaseIds: automation.action.kbId ? [automation.action.kbId] : undefined,
        });
        researchRunId = queued.run.id;
        summary = `Enqueued deep research run ${researchRunId} for "${topic}"`;
      }
    } else if (type === "SCHEDULED_WORKFLOW") {
      if (!automation.action.workflowId) {
        throw new ResearchError("Automation missing workflowId", "invalid_request", {
          statusCode: 400,
        });
      }
      const wfExec = await executeWorkflowRuntime({
        actor: params.actor,
        workflowId: automation.action.workflowId,
        inputs: automation.action.inputs,
        workspaceId: automation.workspaceId,
        projectId: automation.projectId,
        allowPaidModel: allowPaid,
        mockMode: params.mockMode ?? true,
        apiKeys,
      });
      workflowExecutionId = wfExec.id;
      finalState = wfExec.status === "COMPLETED" ? "COMPLETED" : "FAILED";
      summary = `Workflow ${automation.action.workflowId} finished with status ${wfExec.status}`;
      if (finalState === "FAILED") {
        errorMessage = wfExec.errorMessage ?? "Workflow failed";
      }
    } else if (type === "SCHEDULED_CONNECTOR_SYNC" || type === "SCHEDULED_KNOWLEDGE_REFRESH") {
      if (automation.action.connectorInstanceId && automation.action.kbId) {
        const synced = await runConnectorSync(params.actor, {
          connectorInstanceId: automation.action.connectorInstanceId,
          kbId: automation.action.kbId,
          mode: "incremental",
          resourceIds: automation.action.resourceIds,
          allowPaidEmbedding: allowPaid,
          db,
        });
        connectorSyncJobId = synced.job.id;
        summary = `Synced ${synced.items.length} connector resources into KB ${automation.action.kbId}`;
      } else if (type === "SCHEDULED_KNOWLEDGE_REFRESH") {
        const artifact = await new ArtifactGenerator(db).generate(params.actor, {
          name: `${automation.name} Knowledge Refresh`,
          artifactType: "MARKDOWN",
          prompt: `Refresh knowledge summary for project ${automation.projectId ?? "default"}`,
          projectId: automation.projectId,
          workspaceId: automation.workspaceId,
          kbIds: automation.action.kbId ? [automation.action.kbId] : undefined,
          apiKeys,
          allowPaidModel: allowPaid,
          mockMode: true,
        });
        generatedArtifactId = artifact.id;
        summary = `Knowledge refresh summary generated (${generatedArtifactId})`;
      } else {
        throw new ResearchError(
          "Automation missing connectorInstanceId or kbId",
          "invalid_request",
          { statusCode: 400 }
        );
      }
    } else {
      // SCHEDULED_ARTIFACT_GENERATION, MANUAL_AUTOMATION, EVENT_TRIGGERED_AUTOMATION
      const artifactType = (automation.action.artifactType as ArtifactType) || "DOCUMENT";
      const result = await new ArtifactGenerator(db).generate(params.actor, {
        name: `${automation.name} Output`,
        artifactType,
        templateId: automation.action.artifactTemplateId,
        prompt:
          automation.action.targetResearchTopic ||
          automation.description ||
          `Generated by automation ${automation.name}`,
        projectId: automation.projectId,
        workspaceId: automation.workspaceId,
        kbIds: automation.action.kbId ? [automation.action.kbId] : undefined,
        allowPaidModel: allowPaid,
        mockMode: params.mockMode ?? true,
        apiKeys,
      });
      generatedArtifactId = result.id;
      summary = `Generated ${artifactType} artifact ${result.name} (${generatedArtifactId})`;
    }
  } catch (err) {
    finalState = "FAILED";
    errorMessage = err instanceof Error ? err.message : String(err);
    summary = `Automation failed: ${errorMessage}`;
  } finally {
    repo.releaseLease(automation.id, runId);
  }

  const finishedAt = new Date().toISOString();
  db.prepare(
    `UPDATE automation_runs SET
      state = ?, completed_at = ?, generated_artifact_id = ?, research_run_id = ?,
      workflow_execution_id = ?, connector_sync_job_id = ?, summary = ?, error_message = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    finalState,
    finishedAt,
    generatedArtifactId ?? null,
    researchRunId ?? null,
    workflowExecutionId ?? null,
    connectorSyncJobId ?? null,
    summary,
    errorMessage ?? null,
    finishedAt,
    runId
  );

  // Advance next_run_at if this was a scheduled execution
  let nextRunAt = automation.nextRunAt;
  if (params.triggerType === "schedule") {
    nextRunAt = computeNextRunAt(automation.trigger, new Date());
  }

  db.prepare(
    `UPDATE automations SET last_run_at = ?, last_run_status = ?, last_error = ?, next_run_at = ?, updated_at = ? WHERE id = ?`
  ).run(
    finishedAt,
    finalState,
    errorMessage ?? null,
    nextRunAt ?? null,
    finishedAt,
    automation.id
  );

  if (finalState === "COMPLETED" && (automation.action.notifyOnComplete ?? true)) {
    notifRepo.createNotification(params.actor, {
      category: "automation_completed",
      title: `Automation completed: ${automation.name}`,
      description: summary,
      priority: "normal",
      resourceKind: generatedArtifactId ? "artifact" : "automation_run",
      resourceId: generatedArtifactId ?? runId,
      projectId: automation.projectId,
    });
  } else if (finalState === "FAILED" && (automation.action.notifyOnFailure ?? true)) {
    notifRepo.createNotification(params.actor, {
      category: "automation_failed",
      title: `Automation failed: ${automation.name}`,
      description: errorMessage ?? summary,
      priority: "high",
      resourceKind: "automation_run",
      resourceId: runId,
      projectId: automation.projectId,
    });
  }

  // Emit event only when not already inside a deep event cascade (loop prevention)
  if ((params.eventDepth ?? 0) === 0) {
    getApplicationEventBus().emit({
      eventType:
        finalState === "COMPLETED" ? "automation.completed" : "automation.failed",
      resourceId: automation.id,
      actorScope: params.actor.ownerScope,
      payload: {
        automationId: automation.id,
        runId,
        generatedArtifactId,
        researchRunId,
        workflowExecutionId,
        eventDepth: (params.eventDepth ?? 0) + 1,
      },
    });
  }

  return {
    run: repo.getRun(params.actor, runId)!,
    deduplicated: false,
  };
}

/**
 * Evaluates all due scheduled automations up to the current clock and executes
 * one bounded occurrence per due automation cleanly.
 */
export async function tickDueAutomations(options?: {
  now?: Date;
  actor?: AuthenticatedActor;
  mockMode?: boolean;
  db?: DatabaseSync;
}): Promise<{ checked: number; triggered: number; runIds: string[] }> {
  const db = getIntegrationDbHandle(options?.db);
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const repo = new SqliteAutomationRepository(db);

  const clauses = [
    "enabled = 1",
    "paused = 0",
    "next_run_at IS NOT NULL",
    "next_run_at <= ?",
  ];
  const args: string[] = [nowIso];
  if (options?.actor) {
    clauses.push("owner_scope = ?");
    args.push(options.actor.ownerScope);
  }

  const rows = db
    .prepare(`SELECT * FROM automations WHERE ${clauses.join(" AND ")} ORDER BY next_run_at ASC LIMIT 25`)
    .all(...args) as Array<Record<string, unknown>>;

  const runIds: string[] = [];
  for (const row of rows) {
    const automation = mapAutomationRow(row);
    const evaluated = evaluateDueOccurrences({
      trigger: automation.trigger,
      version: automation.version,
      nextRunAt: automation.nextRunAt,
      now,
    });

    if (evaluated.dueOccurrences.length === 0) {
      db.prepare("UPDATE automations SET next_run_at = ?, updated_at = ? WHERE id = ?").run(
        evaluated.nextScheduledAfterNow ?? null,
        nowIso,
        automation.id
      );
      continue;
    }

    const actor: AuthenticatedActor = options?.actor ?? {
      actorId: automation.ownerActorId,
      kind: "operator",
      ownerScope: automation.ownerScope,
      sessionId: automation.ownerScope,
      authenticated: true,
      isLocalDevMode: false,
      permissions: [
        "conversations:read",
        "conversations:write",
        "research:execute",
        "capabilities:read",
        "tools:invoke",
      ],
    };

    for (const occ of evaluated.dueOccurrences) {
      const res = await triggerAutomationRun({
        actor,
        automationId: automation.id,
        triggerType: "schedule",
        occurrenceKey: occ.occurrenceKey,
        scheduledFor: occ.scheduledFor,
        mockMode: options?.mockMode ?? true,
        db,
      });
      if (!res.deduplicated) {
        runIds.push(res.run.id);
      }
    }

    // Ensure nextRunAt reflects post-now horizon even if occurrence was deduplicated
    if (evaluated.nextScheduledAfterNow) {
      db.prepare("UPDATE automations SET next_run_at = ?, updated_at = ? WHERE id = ?").run(
        evaluated.nextScheduledAfterNow,
        nowIso,
        automation.id
      );
    }
  }

  void repo;
  return { checked: rows.length, triggered: runIds.length, runIds };
}

/**
 * Attaches an explicit loop-guarded listener to ApplicationEventBus so matching
 * internal events can trigger EVENT_TRIGGERED_AUTOMATION workflows safely.
 */
export function registerAutomationEventBridge(options?: {
  mockMode?: boolean;
  db?: DatabaseSync;
}): () => void {
  const bus = getApplicationEventBus();
  return bus.subscribeAll((event: ApplicationEvent) => {
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const depth = Number(payload.eventDepth ?? 0);
    if (depth >= 1) {
      return; // Loop protection: automation outputs never recursively trigger automations
    }
    if (event.eventType.startsWith("notification.") || event.eventType.startsWith("automation.")) {
      return;
    }

    const db = getIntegrationDbHandle(options?.db);
    const repo = new SqliteAutomationRepository(db);
    const rows = db
      .prepare(
        `SELECT * FROM automations
         WHERE owner_scope = ? AND enabled = 1 AND paused = 0 AND automation_type = 'EVENT_TRIGGERED_AUTOMATION'`
      )
      .all(event.actorScope) as Array<Record<string, unknown>>;

    for (const row of rows) {
      const aut = mapAutomationRow(row);
      const allowedTypes = aut.trigger.eventTypes ?? [];
      if (allowedTypes.length > 0 && !allowedTypes.includes(event.eventType)) continue;
      if (aut.trigger.eventResourceId && aut.trigger.eventResourceId !== event.resourceId) {
        continue;
      }
      if (!repo.recordEventDeduplication(aut.id, aut.ownerScope, event.eventId, event.eventType, event.resourceId)) {
        continue;
      }

      const actor: AuthenticatedActor = {
        actorId: aut.ownerActorId,
        kind: "operator",
        ownerScope: aut.ownerScope,
        sessionId: aut.ownerScope,
        authenticated: true,
        isLocalDevMode: false,
        permissions: [
          "conversations:read",
          "conversations:write",
          "research:execute",
          "capabilities:read",
          "tools:invoke",
        ],
      };

      void triggerAutomationRun({
        actor,
        automationId: aut.id,
        triggerType: "event",
        occurrenceKey: `ev_${event.eventId}`,
        mockMode: options?.mockMode ?? true,
        eventDepth: depth + 1,
        db,
      });
    }
  });
}

export function createResearchCompletionArtifactHelper(db?: DatabaseSync) {
  return new SqliteArtifactRepository(db);
}
