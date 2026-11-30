import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AgentExecutionRecord,
  AgentExecutionState,
  ExecutionBudgetUsage,
  ExecutionEventRecord,
  ExecutionStepRecord,
} from "../../core/agents";
import type { AuthenticatedActor } from "../../core/contracts";
import type { ToolApprovalRecord, ToolInvocationRecord } from "../../core/tools";
import { ResearchError } from "../errors";
import { getApplicationEventBus } from "../events/bus";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";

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

export function createEmptyExecutionUsage(delegationDepth = 0): ExecutionBudgetUsage {
  return {
    modelCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
    toolCalls: 0,
    researchCalls: 0,
    delegatedAgents: 0,
    delegationDepth,
    workflowSteps: 0,
    externalRequests: 0,
    elapsedMs: 0,
    knownCostUsd: null,
  };
}

function mapExecutionRow(row: Record<string, unknown>): AgentExecutionRecord {
  return {
    id: String(row.id),
    executionType: String(row.execution_type) as AgentExecutionRecord["executionType"],
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    ...(row.workspace_id ? { workspaceId: String(row.workspace_id) } : {}),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    ...(row.conversation_id ? { conversationId: String(row.conversation_id) } : {}),
    ...(row.agent_id ? { agentId: String(row.agent_id) } : {}),
    ...(row.agent_version != null ? { agentVersion: Number(row.agent_version) } : {}),
    ...(row.skill_id ? { skillId: String(row.skill_id) } : {}),
    ...(row.skill_version != null ? { skillVersion: Number(row.skill_version) } : {}),
    ...(row.workflow_id ? { workflowId: String(row.workflow_id) } : {}),
    ...(row.workflow_version != null ? { workflowVersion: Number(row.workflow_version) } : {}),
    ...(row.parent_execution_id ? { parentExecutionId: String(row.parent_execution_id) } : {}),
    ...(row.root_execution_id ? { rootExecutionId: String(row.root_execution_id) } : {}),
    delegationDepth: Number(row.delegation_depth ?? 0),
    status: String(row.status) as AgentExecutionState,
    resumable: Boolean(row.resumable),
    inputPrompt: String(row.input_prompt),
    inputMetadata: JSON.parse(String(row.input_metadata_json || "{}")) as Record<string, unknown>,
    snapshot: JSON.parse(String(row.snapshot_json || "{}")) as Record<string, unknown>,
    ...(row.active_step ? { activeStep: String(row.active_step) } : {}),
    completedSteps: Number(row.completed_steps ?? 0),
    ...(row.output_text != null ? { outputText: String(row.output_text) } : {}),
    ...(row.output_structured_json
      ? { outputStructured: JSON.parse(String(row.output_structured_json)) }
      : {}),
    ...(row.citations_json
      ? { citations: JSON.parse(String(row.citations_json)) as AgentExecutionRecord["citations"] }
      : {}),
    ...(row.error_code ? { errorCode: String(row.error_code) } : {}),
    ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
    usage: {
      ...createEmptyExecutionUsage(Number(row.delegation_depth ?? 0)),
      ...(JSON.parse(String(row.usage_json || "{}")) as Partial<ExecutionBudgetUsage>),
    },
    ...(row.model_used ? { modelUsed: String(row.model_used) } : {}),
    ...(row.provider_used ? { providerUsed: String(row.provider_used) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    ...(row.completed_at ? { completedAt: String(row.completed_at) } : {}),
  };
}

function mapToolInvocationRow(row: Record<string, unknown>): ToolInvocationRecord {
  return {
    id: String(row.id),
    executionId: String(row.execution_id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    toolId: String(row.tool_id),
    riskClass: String(row.risk_class) as ToolInvocationRecord["riskClass"],
    argumentsJson: JSON.parse(String(row.arguments_json || "{}")) as Record<string, unknown>,
    argsHash: String(row.args_hash),
    ...(row.idempotency_key ? { idempotencyKey: String(row.idempotency_key) } : {}),
    status: String(row.status) as ToolInvocationRecord["status"],
    ...(row.result_summary ? { resultSummary: String(row.result_summary) } : {}),
    ...(row.result_json ? { resultJson: JSON.parse(String(row.result_json)) } : {}),
    ...(row.error_message ? { errorMessage: String(row.error_message) } : {}),
    ...(row.duration_ms != null ? { durationMs: Number(row.duration_ms) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    ...(row.completed_at ? { completedAt: String(row.completed_at) } : {}),
  };
}

function mapApprovalRow(row: Record<string, unknown>): ToolApprovalRecord {
  return {
    id: String(row.id),
    invocationId: String(row.invocation_id),
    executionId: String(row.execution_id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    toolId: String(row.tool_id),
    requestedAction: String(row.requested_action),
    ...(row.affected_resource ? { affectedResource: String(row.affected_resource) } : {}),
    argumentsJson: JSON.parse(String(row.arguments_json || "{}")) as Record<string, unknown>,
    argsHash: String(row.args_hash),
    expectedSideEffect: String(row.expected_side_effect),
    ...(row.destination ? { destination: String(row.destination) } : {}),
    riskClass: String(row.risk_class) as ToolApprovalRecord["riskClass"],
    status: String(row.status) as ToolApprovalRecord["status"],
    ...(row.decision_reason ? { decisionReason: String(row.decision_reason) } : {}),
    expiresAt: String(row.expires_at),
    ...(row.decided_at ? { decidedAt: String(row.decided_at) } : {}),
    ...(row.consumed_at ? { consumedAt: String(row.consumed_at) } : {}),
    createdAt: String(row.created_at),
  };
}

export class SqliteExecutionRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  createExecution(
    actor: AuthenticatedActor,
    input: {
      id?: string;
      executionType: "agent" | "skill" | "workflow";
      workspaceId?: string;
      projectId?: string;
      conversationId?: string;
      agentId?: string;
      agentVersion?: number;
      skillId?: string;
      skillVersion?: number;
      workflowId?: string;
      workflowVersion?: number;
      parentExecutionId?: string;
      rootExecutionId?: string;
      delegationDepth?: number;
      status?: AgentExecutionState;
      resumable?: boolean;
      inputPrompt: string;
      inputMetadata?: Record<string, unknown>;
      snapshot: Record<string, unknown>;
    }
  ): AgentExecutionRecord {
    assertPermission(actor, "conversations:write");
    const id = input.id ?? `exe_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    const depth = input.delegationDepth ?? 0;
    const usage = createEmptyExecutionUsage(depth);

    this.db
      .prepare(
        `INSERT INTO executions (
          id, execution_type, owner_scope, owner_actor_id, workspace_id, project_id, conversation_id,
          agent_id, agent_version, skill_id, skill_version, workflow_id, workflow_version,
          parent_execution_id, root_execution_id, delegation_depth, status, resumable,
          input_prompt, input_metadata_json, snapshot_json, completed_steps, usage_json,
          cancel_requested, pause_requested, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?)`
      )
      .run(
        id,
        input.executionType,
        actor.ownerScope,
        actor.actorId,
        input.workspaceId ?? null,
        input.projectId ?? null,
        input.conversationId ?? null,
        input.agentId ?? null,
        input.agentVersion ?? null,
        input.skillId ?? null,
        input.skillVersion ?? null,
        input.workflowId ?? null,
        input.workflowVersion ?? null,
        input.parentExecutionId ?? null,
        input.rootExecutionId ?? id,
        depth,
        input.status ?? "RUNNING",
        input.resumable === false ? 0 : 1,
        input.inputPrompt,
        JSON.stringify(input.inputMetadata ?? {}),
        JSON.stringify(input.snapshot),
        JSON.stringify(usage),
        now,
        now
      );

    return this.requireExecution(actor, id);
  }

  getExecution(actor: AuthenticatedActor, executionId: string): AgentExecutionRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM executions WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(executionId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapExecutionRow(row) : null;
  }

  requireExecution(actor: AuthenticatedActor, executionId: string): AgentExecutionRecord {
    const found = this.getExecution(actor, executionId);
    if (!found) {
      throw new ResearchError(`Execution not found: ${executionId}`, "invalid_request", { statusCode: 404 });
    }
    return found;
  }

  listExecutions(
    actor: AuthenticatedActor,
    options?: {
      executionType?: "agent" | "skill" | "workflow";
      agentId?: string;
      workflowId?: string;
      projectId?: string;
      status?: AgentExecutionState;
      limit?: number;
    }
  ): AgentExecutionRecord[] {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?"];
    const args: Array<string | number> = [actor.ownerScope];
    if (options?.executionType) {
      clauses.push("execution_type = ?");
      args.push(options.executionType);
    }
    if (options?.agentId) {
      clauses.push("agent_id = ?");
      args.push(options.agentId);
    }
    if (options?.workflowId) {
      clauses.push("workflow_id = ?");
      args.push(options.workflowId);
    }
    if (options?.projectId) {
      clauses.push("project_id = ?");
      args.push(options.projectId);
    }
    if (options?.status) {
      clauses.push("status = ?");
      args.push(options.status);
    }
    args.push(Math.max(1, Math.min(100, options?.limit ?? 40)));

    const rows = this.db
      .prepare(
        `SELECT * FROM executions WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map(mapExecutionRow);
  }

  updateExecution(
    actor: AuthenticatedActor,
    executionId: string,
    patch: Partial<{
      status: AgentExecutionState;
      resumable: boolean;
      activeStep: string | null;
      completedSteps: number;
      outputText: string;
      outputStructured: unknown;
      citations: AgentExecutionRecord["citations"];
      errorCode: string;
      errorMessage: string;
      usage: ExecutionBudgetUsage;
      modelUsed: string;
      providerUsed: string;
      completedAt: string | null;
      snapshot: Record<string, unknown>;
    }>
  ): AgentExecutionRecord {
    const existing = this.requireExecution(actor, executionId);
    const now = new Date().toISOString();
    const terminalStates: AgentExecutionState[] = ["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"];
    const isTerminal = patch.status && terminalStates.includes(patch.status);

    this.db
      .prepare(
        `UPDATE executions SET
          status = ?, resumable = ?, active_step = ?, completed_steps = ?,
          output_text = ?, output_structured_json = ?, citations_json = ?,
          error_code = ?, error_message = ?, usage_json = ?, model_used = ?,
          provider_used = ?, snapshot_json = ?, completed_at = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        patch.status ?? existing.status,
        (patch.resumable ?? existing.resumable) ? 1 : 0,
        patch.activeStep === undefined ? existing.activeStep ?? null : patch.activeStep,
        patch.completedSteps ?? existing.completedSteps,
        patch.outputText !== undefined ? patch.outputText : existing.outputText ?? null,
        patch.outputStructured !== undefined
          ? JSON.stringify(patch.outputStructured)
          : existing.outputStructured !== undefined
            ? JSON.stringify(existing.outputStructured)
            : null,
        patch.citations !== undefined
          ? JSON.stringify(patch.citations)
          : existing.citations !== undefined
            ? JSON.stringify(existing.citations)
            : null,
        patch.errorCode ?? existing.errorCode ?? null,
        patch.errorMessage ?? existing.errorMessage ?? null,
        JSON.stringify(patch.usage ?? existing.usage),
        patch.modelUsed ?? existing.modelUsed ?? null,
        patch.providerUsed ?? existing.providerUsed ?? null,
        JSON.stringify(patch.snapshot ?? existing.snapshot),
        patch.completedAt !== undefined
          ? patch.completedAt
          : isTerminal
            ? now
            : existing.completedAt ?? null,
        now,
        executionId,
        actor.ownerScope
      );

    return this.requireExecution(actor, executionId);
  }

  requestCancel(actor: AuthenticatedActor, executionId: string): AgentExecutionRecord {
    assertPermission(actor, "conversations:write");
    const ex = this.requireExecution(actor, executionId);
    const now = new Date().toISOString();
    // Propagate cancellation to any descendant child executions sharing root or parent
    this.db
      .prepare(
        `UPDATE executions SET cancel_requested = 1,
          status = CASE WHEN status IN ('QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL', 'PAUSED') THEN 'CANCELLED' ELSE status END,
          completed_at = CASE WHEN status IN ('QUEUED', 'RUNNING', 'WAITING_FOR_APPROVAL', 'PAUSED') THEN ? ELSE completed_at END,
          error_message = COALESCE(error_message, 'Cancelled by user'),
          updated_at = ?
         WHERE (id = ? OR parent_execution_id = ? OR root_execution_id = ?) AND owner_scope = ?`
      )
      .run(now, now, executionId, executionId, executionId, actor.ownerScope);

    this.appendEvent(actor, executionId, "execution_cancelled", "Execution cancelled by user", {});
    return this.requireExecution(actor, ex.id);
  }

  requestPause(actor: AuthenticatedActor, executionId: string): AgentExecutionRecord {
    assertPermission(actor, "conversations:write");
    const ex = this.requireExecution(actor, executionId);
    if (ex.status !== "RUNNING" && ex.status !== "QUEUED") {
      return ex;
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        "UPDATE executions SET pause_requested = 1, status = 'PAUSED', updated_at = ? WHERE id = ? AND owner_scope = ?"
      )
      .run(now, executionId, actor.ownerScope);
    this.appendEvent(actor, executionId, "execution_paused", "Execution paused", {});
    return this.requireExecution(actor, executionId);
  }

  isCancelOrPauseRequested(executionId: string): { cancelRequested: boolean; pauseRequested: boolean } {
    const row = this.db
      .prepare("SELECT cancel_requested, pause_requested, parent_execution_id FROM executions WHERE id = ? LIMIT 1")
      .get(executionId) as { cancel_requested?: number; pause_requested?: number; parent_execution_id?: string | null } | undefined;
    if (!row) return { cancelRequested: false, pauseRequested: false };
    let cancel = Boolean(row.cancel_requested);
    if (!cancel && row.parent_execution_id) {
      const parent = this.db
        .prepare("SELECT cancel_requested, status FROM executions WHERE id = ? LIMIT 1")
        .get(row.parent_execution_id) as { cancel_requested?: number; status?: string } | undefined;
      if (parent?.cancel_requested || parent?.status === "CANCELLED") {
        cancel = true;
      }
    }
    return {
      cancelRequested: cancel,
      pauseRequested: Boolean(row.pause_requested),
    };
  }

  appendStep(
    actor: AuthenticatedActor,
    executionId: string,
    step: Omit<ExecutionStepRecord, "id" | "executionId">
  ): ExecutionStepRecord {
    const id = `stp_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    this.db
      .prepare(
        `INSERT INTO execution_steps (
          id, execution_id, owner_scope, step_index, node_id, step_type, title,
          status, input_summary, output_summary, error_message, started_at, completed_at, duration_ms
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        executionId,
        actor.ownerScope,
        step.stepIndex,
        step.nodeId ?? null,
        step.stepType,
        step.title,
        step.status,
        step.inputSummary ?? null,
        step.outputSummary ?? null,
        step.errorMessage ?? null,
        step.startedAt,
        step.completedAt ?? null,
        step.durationMs ?? null
      );
    return { id, executionId, ...step };
  }

  listSteps(actor: AuthenticatedActor, executionId: string): ExecutionStepRecord[] {
    this.requireExecution(actor, executionId);
    const rows = this.db
      .prepare(
        "SELECT * FROM execution_steps WHERE execution_id = ? AND owner_scope = ? ORDER BY step_index ASC, started_at ASC"
      )
      .all(executionId, actor.ownerScope) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      executionId: String(r.execution_id),
      stepIndex: Number(r.step_index),
      ...(r.node_id ? { nodeId: String(r.node_id) } : {}),
      stepType: String(r.step_type) as ExecutionStepRecord["stepType"],
      title: String(r.title),
      status: String(r.status) as ExecutionStepRecord["status"],
      ...(r.input_summary ? { inputSummary: String(r.input_summary) } : {}),
      ...(r.output_summary ? { outputSummary: String(r.output_summary) } : {}),
      ...(r.error_message ? { errorMessage: String(r.error_message) } : {}),
      startedAt: String(r.started_at),
      ...(r.completed_at ? { completedAt: String(r.completed_at) } : {}),
      ...(r.duration_ms != null ? { durationMs: Number(r.duration_ms) } : {}),
    }));
  }

  appendEvent(
    actor: AuthenticatedActor,
    executionId: string,
    eventType: string,
    summary: string,
    payload: Record<string, unknown> = {}
  ): ExecutionEventRecord {
    const seqRow = this.db
      .prepare("SELECT COALESCE(MAX(seq), 0) as max_seq FROM execution_events WHERE execution_id = ?")
      .get(executionId) as { max_seq?: number };
    const seq = Number(seqRow?.max_seq ?? 0) + 1;
    const id = `eev_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO execution_events (id, execution_id, owner_scope, seq, event_type, summary, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, executionId, actor.ownerScope, seq, eventType, summary, JSON.stringify(payload), now);

    getApplicationEventBus().emit({
      eventType,
      resourceId: executionId,
      actorScope: actor.ownerScope,
      payload: { summary, seq, ...payload },
    });

    return { id, executionId, ownerScope: actor.ownerScope, seq, eventType, summary, payload, createdAt: now };
  }

  listEvents(actor: AuthenticatedActor, executionId: string, afterSeq = 0): ExecutionEventRecord[] {
    this.requireExecution(actor, executionId);
    const rows = this.db
      .prepare(
        "SELECT * FROM execution_events WHERE execution_id = ? AND owner_scope = ? AND seq > ? ORDER BY seq ASC LIMIT 250"
      )
      .all(executionId, actor.ownerScope, afterSeq) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      executionId: String(r.execution_id),
      ownerScope: String(r.owner_scope),
      seq: Number(r.seq),
      eventType: String(r.event_type),
      summary: String(r.summary),
      payload: JSON.parse(String(r.payload_json || "{}")) as Record<string, unknown>,
      createdAt: String(r.created_at),
    }));
  }

  findToolInvocationByIdempotency(
    actor: AuthenticatedActor,
    idempotencyKey: string
  ): ToolInvocationRecord | null {
    const row = this.db
      .prepare("SELECT * FROM tool_invocations WHERE owner_scope = ? AND idempotency_key = ? LIMIT 1")
      .get(actor.ownerScope, idempotencyKey) as Record<string, unknown> | undefined;
    return row ? mapToolInvocationRow(row) : null;
  }

  createToolInvocation(
    actor: AuthenticatedActor,
    input: {
      executionId: string;
      toolId: string;
      riskClass: ToolInvocationRecord["riskClass"];
      argumentsJson: Record<string, unknown>;
      argsHash: string;
      idempotencyKey?: string;
      status: ToolInvocationRecord["status"];
    }
  ): ToolInvocationRecord {
    const id = `tinv_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO tool_invocations (
          id, execution_id, owner_scope, owner_actor_id, tool_id, risk_class,
          arguments_json, args_hash, idempotency_key, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.executionId,
        actor.ownerScope,
        actor.actorId,
        input.toolId,
        input.riskClass,
        JSON.stringify(input.argumentsJson),
        input.argsHash,
        input.idempotencyKey ?? null,
        input.status,
        now,
        now
      );
    const row = this.db
      .prepare("SELECT * FROM tool_invocations WHERE id = ?")
      .get(id) as Record<string, unknown>;
    return mapToolInvocationRow(row);
  }

  updateToolInvocation(
    actor: AuthenticatedActor,
    invocationId: string,
    patch: Partial<{
      status: ToolInvocationRecord["status"];
      resultSummary: string;
      resultJson: unknown;
      errorMessage: string;
      durationMs: number;
      completedAt: string;
    }>
  ): ToolInvocationRecord {
    const row = this.db
      .prepare("SELECT * FROM tool_invocations WHERE id = ? AND owner_scope = ?")
      .get(invocationId, actor.ownerScope) as Record<string, unknown> | undefined;
    if (!row) {
      throw new ResearchError(`Tool invocation not found: ${invocationId}`, "invalid_request", { statusCode: 404 });
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE tool_invocations SET
          status = COALESCE(?, status),
          result_summary = COALESCE(?, result_summary),
          result_json = COALESCE(?, result_json),
          error_message = COALESCE(?, error_message),
          duration_ms = COALESCE(?, duration_ms),
          completed_at = COALESCE(?, completed_at),
          updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        patch.status ?? null,
        patch.resultSummary ?? null,
        patch.resultJson !== undefined ? JSON.stringify(patch.resultJson) : null,
        patch.errorMessage ?? null,
        patch.durationMs ?? null,
        patch.completedAt ?? null,
        now,
        invocationId,
        actor.ownerScope
      );
    const updated = this.db
      .prepare("SELECT * FROM tool_invocations WHERE id = ?")
      .get(invocationId) as Record<string, unknown>;
    return mapToolInvocationRow(updated);
  }

  listToolInvocations(actor: AuthenticatedActor, executionId: string): ToolInvocationRecord[] {
    this.requireExecution(actor, executionId);
    const rows = this.db
      .prepare(
        "SELECT * FROM tool_invocations WHERE execution_id = ? AND owner_scope = ? ORDER BY created_at ASC"
      )
      .all(executionId, actor.ownerScope) as Array<Record<string, unknown>>;
    return rows.map(mapToolInvocationRow);
  }

  createApproval(
    actor: AuthenticatedActor,
    input: {
      invocationId: string;
      executionId: string;
      toolId: string;
      requestedAction: string;
      affectedResource?: string;
      argumentsJson: Record<string, unknown>;
      argsHash: string;
      expectedSideEffect: string;
      destination?: string;
      riskClass: ToolApprovalRecord["riskClass"];
      expiresInMinutes?: number;
    }
  ): ToolApprovalRecord {
    const id = `tapr_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + (input.expiresInMinutes ?? 30) * 60_000).toISOString();
    this.db
      .prepare(
        `INSERT INTO tool_approvals (
          id, invocation_id, execution_id, owner_scope, owner_actor_id, tool_id,
          requested_action, affected_resource, arguments_json, args_hash, expected_side_effect,
          destination, risk_class, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
      )
      .run(
        id,
        input.invocationId,
        input.executionId,
        actor.ownerScope,
        actor.actorId,
        input.toolId,
        input.requestedAction,
        input.affectedResource ?? null,
        JSON.stringify(input.argumentsJson),
        input.argsHash,
        input.expectedSideEffect,
        input.destination ?? null,
        input.riskClass,
        expiresAt,
        now
      );
    const row = this.db.prepare("SELECT * FROM tool_approvals WHERE id = ?").get(id) as Record<string, unknown>;
    return mapApprovalRow(row);
  }

  listApprovals(
    actor: AuthenticatedActor,
    options?: { executionId?: string; status?: ToolApprovalRecord["status"] }
  ): ToolApprovalRecord[] {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?"];
    const args: Array<string> = [actor.ownerScope];
    if (options?.executionId) {
      clauses.push("execution_id = ?");
      args.push(options.executionId);
    }
    if (options?.status) {
      clauses.push("status = ?");
      args.push(options.status);
    }
    const rows = this.db
      .prepare(`SELECT * FROM tool_approvals WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC LIMIT 50`)
      .all(...args) as Array<Record<string, unknown>>;
    return rows.map(mapApprovalRow);
  }

  getApproval(actor: AuthenticatedActor, approvalId: string): ToolApprovalRecord | null {
    const row = this.db
      .prepare("SELECT * FROM tool_approvals WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(approvalId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapApprovalRow(row) : null;
  }

  consumeApprovedToken(
    actor: AuthenticatedActor,
    params: {
      approvalId: string;
      executionId: string;
      toolId: string;
      argsHash: string;
    }
  ): ToolApprovalRecord {
    const approval = this.getApproval(actor, params.approvalId);
    if (!approval) {
      throw new ResearchError("Approval record not found", "unauthorized", { statusCode: 403 });
    }
    if (approval.status === "CONSUMED") {
      throw new ResearchError("Approval replay rejected: approval already consumed", "unauthorized", {
        statusCode: 403,
      });
    }
    if (approval.status !== "APPROVED") {
      throw new ResearchError(`Approval is not in APPROVED state (${approval.status})`, "unauthorized", {
        statusCode: 403,
      });
    }
    if (Date.parse(approval.expiresAt) <= Date.now()) {
      this.db
        .prepare("UPDATE tool_approvals SET status = 'EXPIRED' WHERE id = ?")
        .run(approval.id);
      throw new ResearchError("Approval has expired; request new approval", "unauthorized", { statusCode: 403 });
    }
    if (
      approval.executionId !== params.executionId ||
      approval.toolId !== params.toolId ||
      approval.argsHash !== params.argsHash
    ) {
      throw new ResearchError(
        "Approval mismatch: tool arguments, tool ID, or execution ID changed since approval",
        "unauthorized",
        { statusCode: 403 }
      );
    }

    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE tool_approvals SET status = 'CONSUMED', consumed_at = ?
         WHERE id = ? AND owner_scope = ? AND status = 'APPROVED'`
      )
      .run(now, approval.id, actor.ownerScope);
    if (Number(res.changes ?? 0) === 0) {
      throw new ResearchError("Concurrent approval replay prevented", "unauthorized", { statusCode: 403 });
    }
    return this.getApproval(actor, approval.id)!;
  }

  decideApproval(
    actor: AuthenticatedActor,
    approvalId: string,
    decision: "approve" | "deny",
    reason?: string
  ): ToolApprovalRecord {
    assertPermission(actor, "tools:invoke");
    const existing = this.getApproval(actor, approvalId);
    if (!existing) {
      throw new ResearchError("Approval record not found", "invalid_request", { statusCode: 404 });
    }
    if (existing.status !== "PENDING") {
      throw new ResearchError(`Approval already resolved as ${existing.status}`, "invalid_request", {
        statusCode: 409,
      });
    }
    if (Date.parse(existing.expiresAt) <= Date.now()) {
      this.db.prepare("UPDATE tool_approvals SET status = 'EXPIRED' WHERE id = ?").run(approvalId);
      throw new ResearchError("Approval has expired", "invalid_request", { statusCode: 400 });
    }

    const now = new Date().toISOString();
    const nextStatus = decision === "approve" ? "APPROVED" : "DENIED";
    this.db
      .prepare(
        `UPDATE tool_approvals SET status = ?, decision_reason = ?, decided_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(nextStatus, reason ?? null, now, approvalId, actor.ownerScope);

    this.updateToolInvocation(actor, existing.invocationId, {
      status: decision === "approve" ? "APPROVED" : "DENIED",
      ...(decision === "deny" ? { errorMessage: reason || "Tool action denied by user", completedAt: now } : {}),
    });

    this.appendEvent(
      actor,
      existing.executionId,
      decision === "approve" ? "tool_approved" : "tool_denied",
      `Tool "${existing.toolId}" ${decision === "approve" ? "approved" : "denied"}`,
      { approvalId, toolId: existing.toolId, invocationId: existing.invocationId }
    );

    return this.getApproval(actor, approvalId)!;
  }

  recoverInterruptedExecutionsOnStartup(): number {
    const now = new Date().toISOString();
    // Do NOT mark interrupted runs COMPLETE; mark interrupted RUNNING/QUEUED runs PARTIAL non-resumable unless paused
    const res = this.db
      .prepare(
        `UPDATE executions SET
          status = 'PARTIAL',
          resumable = 0,
          error_code = COALESCE(error_code, 'INTERRUPTED_STARTUP'),
          error_message = COALESCE(error_message, 'Process restarted during active execution; interrupted runs are not silently marked complete.'),
          updated_at = ?
         WHERE status IN ('RUNNING', 'QUEUED')`
      )
      .run(now);
    return Number(res.changes ?? 0);
  }

  listExampleTasks(actor: AuthenticatedActor, agentId: string) {
    assertPermission(actor, "conversations:read");
    const rows = this.db
      .prepare(
        "SELECT * FROM agent_example_tasks WHERE owner_scope = ? AND agent_id = ? ORDER BY created_at DESC LIMIT 20"
      )
      .all(actor.ownerScope, agentId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      agentId: String(r.agent_id),
      title: String(r.title),
      prompt: String(r.prompt),
      ...(r.skill_id ? { skillId: String(r.skill_id) } : {}),
      inputs: JSON.parse(String(r.inputs_json || "{}")) as Record<string, unknown>,
      createdAt: String(r.created_at),
    }));
  }

  saveExampleTask(
    actor: AuthenticatedActor,
    input: { agentId: string; title: string; prompt: string; skillId?: string; inputs?: Record<string, unknown> }
  ) {
    assertPermission(actor, "conversations:write");
    const id = `aex_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO agent_example_tasks (id, agent_id, owner_scope, title, prompt, skill_id, inputs_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.agentId,
        actor.ownerScope,
        input.title.trim().slice(0, 120),
        input.prompt.trim().slice(0, 8000),
        input.skillId ?? null,
        JSON.stringify(input.inputs ?? {}),
        now
      );
    return this.listExampleTasks(actor, input.agentId)[0];
  }
}
