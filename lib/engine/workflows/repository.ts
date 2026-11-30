import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  WorkflowConditionClause,
  WorkflowEdgeDefinition,
  WorkflowExportBundle,
  WorkflowNodeDefinition,
  WorkflowRecord,
  WorkflowVersionRecord,
} from "../../core/workflows";
import { ResearchError } from "../errors";
import { SqliteProjectRepository } from "../projects/repository";
import { SqliteWorkspaceRepository } from "../workspaces/repository";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { slugifyName } from "../skills/parser";
import { BUILTIN_WORKFLOW_TEMPLATES } from "./templates";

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

export function validateWorkflowDag(
  nodes: WorkflowNodeDefinition[],
  edges: WorkflowEdgeDefinition[] = []
): { valid: boolean; topologicalOrder: string[]; errors: string[] } {
  const errors: string[] = [];
  const nodeMap = new Map<string, WorkflowNodeDefinition>();
  for (const n of nodes) {
    if (nodeMap.has(n.id)) {
      errors.push(`Duplicate workflow node ID: ${n.id}`);
    }
    nodeMap.set(n.id, n);
  }

  const adj = new Map<string, Set<string>>();
  const inDegree = new Map<string, number>();
  for (const n of nodes) {
    adj.set(n.id, new Set());
    inDegree.set(n.id, 0);
  }

  for (const n of nodes) {
    for (const dep of n.dependsOn) {
      if (!nodeMap.has(dep)) {
        errors.push(`Node "${n.id}" depends on unknown node "${dep}"`);
        continue;
      }
      if (dep === n.id) {
        errors.push(`Node "${n.id}" cannot depend on itself`);
        continue;
      }
      if (!adj.get(dep)!.has(n.id)) {
        adj.get(dep)!.add(n.id);
        inDegree.set(n.id, (inDegree.get(n.id) ?? 0) + 1);
      }
    }
  }

  for (const edge of edges) {
    if (!nodeMap.has(edge.fromNodeId) || !nodeMap.has(edge.toNodeId)) {
      errors.push(`Edge references unknown node: ${edge.fromNodeId} -> ${edge.toNodeId}`);
      continue;
    }
    if (edge.fromNodeId === edge.toNodeId) {
      errors.push(`Self-loop rejected on node ${edge.fromNodeId}`);
      continue;
    }
    if (!adj.get(edge.fromNodeId)!.has(edge.toNodeId)) {
      adj.get(edge.fromNodeId)!.add(edge.toNodeId);
      inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) queue.push(id);
  }

  const topologicalOrder: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    topologicalOrder.push(cur);
    for (const next of adj.get(cur) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }

  if (topologicalOrder.length !== nodeMap.size) {
    errors.push("Workflow graph contains a dependency cycle");
  }

  return { valid: errors.length === 0, topologicalOrder, errors };
}

export function evaluateWorkflowConditionClause(
  clause: WorkflowConditionClause,
  contextMap: Record<string, unknown>
): boolean {
  const actual = contextMap[clause.field];
  switch (clause.operator) {
    case "truthy":
      return Boolean(actual);
    case "equals":
      return actual === clause.value;
    case "not_equals":
      return actual !== clause.value;
    case "contains":
      return String(actual ?? "").toLowerCase().includes(String(clause.value ?? "").toLowerCase());
    case "gt":
      return Number(actual) > Number(clause.value);
    case "lt":
      return Number(actual) < Number(clause.value);
    default:
      return false;
  }
}

function mapWorkflowRow(row: Record<string, unknown>): WorkflowRecord {
  const def = JSON.parse(String(row.definition_json || "{}")) as {
    nodes?: WorkflowNodeDefinition[];
    edges?: WorkflowEdgeDefinition[];
    inputSchema?: WorkflowRecord["inputSchema"];
    outputDefinition?: string;
    policy?: WorkflowRecord["policy"];
  };
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    scope: String(row.scope) as WorkflowRecord["scope"],
    workflowType: String(row.workflow_type) as WorkflowRecord["workflowType"],
    ...(row.workspace_id ? { workspaceId: String(row.workspace_id) } : {}),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description),
    category: String(row.category || "general"),
    nodes: def.nodes ?? [],
    edges: def.edges ?? [],
    inputSchema: def.inputSchema ?? [],
    outputDefinition: def.outputDefinition ?? "Final workflow result",
    policy: def.policy ?? {
      orchestrationMode: "SEQUENTIAL",
      maxParallelNodes: 2,
      maxSteps: 16,
      maxTokenBudget: 32000,
      stopOnFirstError: true,
    },
    status: String(row.status || "ACTIVE") as WorkflowRecord["status"],
    version: Number(row.version ?? 1),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteWorkflowRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  listWorkflows(
    actor: AuthenticatedActor,
    options?: {
      scope?: WorkflowRecord["scope"];
      workspaceId?: string;
      projectId?: string;
      includeTemplates?: boolean;
      status?: WorkflowRecord["status"];
    }
  ): WorkflowRecord[] {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?"];
    const args: Array<string> = [actor.ownerScope];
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
    if (options?.status) {
      clauses.push("status = ?");
      args.push(options.status);
    } else {
      clauses.push("status != 'ARCHIVED'");
    }

    const rows = this.db
      .prepare(`SELECT * FROM workflows WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC`)
      .all(...args) as Array<Record<string, unknown>>;
    const custom = rows.map(mapWorkflowRow);

    const templates =
      options?.includeTemplates === false
        ? []
        : BUILTIN_WORKFLOW_TEMPLATES.map((t) => ({
            ...t,
            ownerScope: "BUILTIN_GLOBAL",
            ownerActorId: "system",
            createdAt: "2026-01-01T00:00:00.000Z",
            updatedAt: "2026-01-01T00:00:00.000Z",
          }));

    return [...custom, ...templates];
  }

  getWorkflow(actor: AuthenticatedActor, workflowIdOrSlug: string): WorkflowRecord | null {
    assertPermission(actor, "conversations:read");
    const tpl = BUILTIN_WORKFLOW_TEMPLATES.find(
      (t) => t.id === workflowIdOrSlug || t.slug === workflowIdOrSlug
    );
    if (tpl) {
      return {
        ...tpl,
        ownerScope: "BUILTIN_GLOBAL",
        ownerActorId: "system",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      };
    }
    const row = this.db
      .prepare("SELECT * FROM workflows WHERE (id = ? OR slug = ?) AND owner_scope = ? LIMIT 1")
      .get(workflowIdOrSlug, workflowIdOrSlug, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapWorkflowRow(row) : null;
  }

  requireWorkflow(actor: AuthenticatedActor, workflowId: string): WorkflowRecord {
    const found = this.getWorkflow(actor, workflowId);
    if (!found) {
      throw new ResearchError(`Workflow not found: ${workflowId}`, "invalid_request", { statusCode: 404 });
    }
    return found;
  }

  createWorkflow(
    actor: AuthenticatedActor,
    input: {
      scope?: WorkflowRecord["scope"];
      workspaceId?: string;
      projectId?: string;
      name: string;
      slug?: string;
      description: string;
      category?: string;
      nodes: WorkflowNodeDefinition[];
      edges?: WorkflowEdgeDefinition[];
      inputSchema?: WorkflowRecord["inputSchema"];
      outputDefinition?: string;
      policy?: WorkflowRecord["policy"];
      status?: WorkflowRecord["status"];
    }
  ): WorkflowRecord {
    assertPermission(actor, "conversations:write");
    const edges = input.edges ?? [];
    const dagCheck = validateWorkflowDag(input.nodes, edges);
    if (!dagCheck.valid) {
      throw new ResearchError(`Invalid workflow DAG: ${dagCheck.errors.join("; ")}`, "invalid_request", {
        statusCode: 400,
      });
    }

    const scope = input.scope ?? "PERSONAL";
    let workspaceId: string | null = null;
    let projectId: string | null = null;
    if (scope === "PROJECT") {
      if (!input.projectId) {
        throw new ResearchError("projectId required for PROJECT workflow", "invalid_request", { statusCode: 400 });
      }
      const p = new SqliteProjectRepository(this.db).requireProject(actor, input.projectId);
      workspaceId = p.workspaceId;
      projectId = p.id;
    } else if (scope === "WORKSPACE") {
      if (!input.workspaceId) {
        throw new ResearchError("workspaceId required for WORKSPACE workflow", "invalid_request", { statusCode: 400 });
      }
      const w = new SqliteWorkspaceRepository(this.db).requireWorkspace(actor, input.workspaceId);
      workspaceId = w.id;
    }

    const id = `wfl_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const slug = `${slugifyName(input.slug || input.name)}-${id.slice(-4)}`;
    const now = new Date().toISOString();
    const policy: WorkflowRecord["policy"] = input.policy ?? {
      orchestrationMode: "SEQUENTIAL",
      maxParallelNodes: 2,
      maxSteps: 16,
      maxTokenBudget: 32000,
      stopOnFirstError: true,
    };

    const definition = {
      nodes: input.nodes,
      edges,
      inputSchema: input.inputSchema ?? [],
      outputDefinition: input.outputDefinition ?? "Final workflow result",
      policy,
    };

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO workflows (
            id, owner_scope, owner_actor_id, scope, workflow_type, workspace_id, project_id,
            name, slug, description, category, definition_json, status, version, created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'CUSTOM', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          id,
          actor.ownerScope,
          actor.actorId,
          scope,
          workspaceId,
          projectId,
          input.name.trim(),
          slug,
          input.description.trim(),
          input.category ?? "general",
          JSON.stringify(definition),
          input.status ?? "ACTIVE",
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO workflow_versions (
            id, workflow_id, owner_scope, version_number, change_note, snapshot_json, created_at
          ) VALUES (?, ?, ?, 1, 'Initial version', ?, ?)`
        )
        .run(
          `wfv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          id,
          actor.ownerScope,
          JSON.stringify({
            name: input.name.trim(),
            description: input.description.trim(),
            nodes: input.nodes,
            edges,
            policy,
          }),
          now
        );

      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }

    return this.requireWorkflow(actor, id);
  }

  updateWorkflow(
    actor: AuthenticatedActor,
    workflowId: string,
    patch: Partial<{
      name: string;
      description: string;
      category: string;
      nodes: WorkflowNodeDefinition[];
      edges: WorkflowEdgeDefinition[];
      inputSchema: WorkflowRecord["inputSchema"];
      outputDefinition: string;
      policy: WorkflowRecord["policy"];
      status: WorkflowRecord["status"];
    }>
  ): WorkflowRecord {
    assertPermission(actor, "conversations:write");
    const existing = this.requireWorkflow(actor, workflowId);
    if (existing.workflowType === "BUILTIN_TEMPLATE") {
      throw new ResearchError("Built-in workflow templates cannot be mutated directly", "unauthorized", {
        statusCode: 403,
      });
    }

    const nextNodes = patch.nodes ?? existing.nodes;
    const nextEdges = patch.edges ?? existing.edges;
    const dagCheck = validateWorkflowDag(nextNodes, nextEdges);
    if (!dagCheck.valid) {
      throw new ResearchError(`Invalid workflow DAG: ${dagCheck.errors.join("; ")}`, "invalid_request", {
        statusCode: 400,
      });
    }

    const nextPolicy = patch.policy ?? existing.policy;
    const nextDef = {
      nodes: nextNodes,
      edges: nextEdges,
      inputSchema: patch.inputSchema ?? existing.inputSchema,
      outputDefinition: patch.outputDefinition ?? existing.outputDefinition,
      policy: nextPolicy,
    };

    const nextVer = existing.version + 1;
    const now = new Date().toISOString();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE workflows SET
            name = ?, description = ?, category = ?, definition_json = ?,
            status = ?, version = ?, updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(
          patch.name?.trim() ?? existing.name,
          patch.description?.trim() ?? existing.description,
          patch.category ?? existing.category,
          JSON.stringify(nextDef),
          patch.status ?? existing.status,
          nextVer,
          now,
          existing.id,
          actor.ownerScope
        );

      this.db
        .prepare(
          `INSERT INTO workflow_versions (
            id, workflow_id, owner_scope, version_number, change_note, snapshot_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `wfv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          existing.id,
          actor.ownerScope,
          nextVer,
          `Updated workflow v${nextVer}`,
          JSON.stringify({
            name: patch.name?.trim() ?? existing.name,
            description: patch.description?.trim() ?? existing.description,
            nodes: nextNodes,
            edges: nextEdges,
            policy: nextPolicy,
          }),
          now
        );

      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }

    return this.requireWorkflow(actor, existing.id);
  }

  deleteWorkflow(actor: AuthenticatedActor, workflowId: string): boolean {
    assertPermission(actor, "conversations:write");
    const existing = this.requireWorkflow(actor, workflowId);
    if (existing.workflowType === "BUILTIN_TEMPLATE") {
      throw new ResearchError("Built-in workflow templates cannot be deleted", "unauthorized", {
        statusCode: 403,
      });
    }
    const res = this.db
      .prepare("DELETE FROM workflows WHERE id = ? AND owner_scope = ?")
      .run(existing.id, actor.ownerScope);
    return Number(res.changes ?? 0) > 0;
  }

  listVersions(actor: AuthenticatedActor, workflowId: string): WorkflowVersionRecord[] {
    const existing = this.requireWorkflow(actor, workflowId);
    if (existing.workflowType === "BUILTIN_TEMPLATE") {
      return [];
    }
    const rows = this.db
      .prepare("SELECT * FROM workflow_versions WHERE workflow_id = ? AND owner_scope = ? ORDER BY version_number DESC")
      .all(existing.id, actor.ownerScope) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      workflowId: String(r.workflow_id),
      ownerScope: String(r.owner_scope),
      versionNumber: Number(r.version_number),
      changeNote: String(r.change_note || ""),
      snapshot: JSON.parse(String(r.snapshot_json)) as WorkflowVersionRecord["snapshot"],
      createdAt: String(r.created_at),
    }));
  }

  exportWorkflowBundle(actor: AuthenticatedActor, workflowId: string): WorkflowExportBundle {
    const w = this.requireWorkflow(actor, workflowId);
    return {
      schemaVersion: "resagent-workflow-v1",
      exportedAt: new Date().toISOString(),
      workflow: {
        name: w.name,
        slug: w.slug,
        description: w.description,
        category: w.category,
        nodes: w.nodes,
        edges: w.edges,
        inputSchema: w.inputSchema,
        outputDefinition: w.outputDefinition,
        policy: w.policy,
      },
    };
  }

  importWorkflowBundle(
    actor: AuthenticatedActor,
    params: {
      bundle: Record<string, unknown>;
      scope?: WorkflowRecord["scope"];
      workspaceId?: string;
      projectId?: string;
    }
  ): WorkflowRecord {
    if (params.bundle.schemaVersion !== "resagent-workflow-v1" || !params.bundle.workflow) {
      throw new ResearchError("Unsupported workflow bundle schema", "invalid_request", { statusCode: 400 });
    }
    const spec = params.bundle.workflow as WorkflowExportBundle["workflow"];
    return this.createWorkflow(actor, {
      scope: params.scope ?? "PERSONAL",
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      name: spec.name,
      description: spec.description,
      category: spec.category,
      nodes: spec.nodes,
      edges: spec.edges,
      inputSchema: spec.inputSchema,
      outputDefinition: spec.outputDefinition,
      policy: spec.policy,
      status: "DRAFT",
    });
  }
}
