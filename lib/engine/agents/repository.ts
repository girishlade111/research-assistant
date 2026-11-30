import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AgentExportBundle,
  AgentRecord,
  AgentScope,
  AgentStatus,
  AgentUsageStats,
  AgentVersionRecord,
  AgentVersionSnapshot,
} from "../../core/agents";
import { clampAgentLimits } from "../../core/agents";
import type { AuthenticatedActor } from "../../core/contracts";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { SqliteProjectRepository } from "../projects/repository";
import { SqliteWorkspaceRepository } from "../workspaces/repository";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { BUILTIN_AGENTS } from "./builtin-agents";
import { slugifyName } from "../skills/parser";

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

function buildBuiltinRecord(
  seed: (typeof BUILTIN_AGENTS)[number],
  actor: AuthenticatedActor
): AgentRecord {
  return {
    ...seed,
    ownerScope: "BUILTIN_GLOBAL",
    ownerActorId: "system",
    limits: clampAgentLimits(seed.limits),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    // Project scope left empty on global built-ins; resolved dynamically at runtime against actor
    ...(actor ? {} : {}),
  };
}

function toSnapshot(agent: {
  name: string;
  description: string;
  category: string;
  tags: string[];
  instructions: AgentRecord["instructions"];
  aiConfig: AgentRecord["aiConfig"];
  enabledTools: string[];
  enabledSkillIds: string[];
  knowledgeConfig: AgentRecord["knowledgeConfig"];
  memoryConfig: AgentRecord["memoryConfig"];
  researchConfig: AgentRecord["researchConfig"];
  limits: AgentRecord["limits"];
  approvalPolicy: AgentRecord["approvalPolicy"];
  attachmentHandling: AgentRecord["attachmentHandling"];
}): AgentVersionSnapshot {
  return {
    name: agent.name,
    description: agent.description,
    category: agent.category,
    tags: [...agent.tags],
    instructions: { ...agent.instructions },
    aiConfig: { ...agent.aiConfig },
    enabledTools: [...agent.enabledTools],
    enabledSkillIds: [...agent.enabledSkillIds],
    knowledgeConfig: {
      ...agent.knowledgeConfig,
      allowedKbIds: [...agent.knowledgeConfig.allowedKbIds],
    },
    memoryConfig: { ...agent.memoryConfig },
    researchConfig: { ...agent.researchConfig },
    limits: clampAgentLimits(agent.limits),
    approvalPolicy: {
      ...agent.approvalPolicy,
      allowedDelegateAgentIds: [...agent.approvalPolicy.allowedDelegateAgentIds],
    },
    attachmentHandling: agent.attachmentHandling,
  };
}

function mapAgentRow(row: Record<string, unknown>): AgentRecord {
  const cfg = JSON.parse(String(row.config_json || "{}")) as Partial<AgentVersionSnapshot>;
  const tags = JSON.parse(String(row.tags_json || "[]")) as string[];
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    scope: String(row.scope) as AgentScope,
    agentType: String(row.agent_type) as AgentRecord["agentType"],
    ...(row.workspace_id ? { workspaceId: String(row.workspace_id) } : {}),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description),
    icon: String(row.icon || "bot"),
    color: String(row.color || "#3b82f6"),
    category: String(row.category || "general"),
    tags,
    instructions: cfg.instructions ?? { role: String(row.name), objective: String(row.description), customInstructions: "" },
    aiConfig: cfg.aiConfig ?? { routingStrategy: "balanced" },
    enabledTools: cfg.enabledTools ?? [],
    enabledSkillIds: cfg.enabledSkillIds ?? [],
    knowledgeConfig: cfg.knowledgeConfig ?? {
      enabled: true,
      allowedKbIds: [],
      includeProjectResources: true,
      retrievalStrategy: "auto",
    },
    memoryConfig: cfg.memoryConfig ?? {
      mode: "project",
      allowPersonalMemory: false,
      allowProjectMemory: true,
      allowAgentMemory: true,
      allowMemorySuggestions: false,
    },
    researchConfig: cfg.researchConfig ?? { webSearchEnabled: true, deepResearchEnabled: false },
    limits: clampAgentLimits(cfg.limits),
    approvalPolicy: cfg.approvalPolicy ?? {
      requireApprovalForLocalWrites: true,
      requireApprovalForExternalReads: false,
      requireApprovalForExternalWrites: true,
      requireApprovalForDestructive: true,
      allowDelegation: false,
      allowedDelegateAgentIds: [],
    },
    attachmentHandling: cfg.attachmentHandling ?? "summary",
    status: String(row.status || "ACTIVE") as AgentStatus,
    version: Number(row.version ?? 1),
    activeVersion: Number(row.active_version ?? 1),
    favorite: Boolean(row.favorite),
    pinned: Boolean(row.pinned),
    ...(row.cloned_from_agent_id ? { clonedFromAgentId: String(row.cloned_from_agent_id) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteAgentRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  private validateScopeRefs(
    actor: AuthenticatedActor,
    scope: AgentScope,
    workspaceId?: string,
    projectId?: string
  ): { workspaceId: string | null; projectId: string | null } {
    if (scope === "PROJECT") {
      if (!projectId) {
        throw new ResearchError("projectId required for PROJECT-scoped agent", "invalid_request", {
          statusCode: 400,
        });
      }
      const proj = new SqliteProjectRepository(this.db).requireProject(actor, projectId);
      return { workspaceId: proj.workspaceId, projectId: proj.id };
    }
    if (scope === "WORKSPACE") {
      if (!workspaceId) {
        throw new ResearchError("workspaceId required for WORKSPACE-scoped agent", "invalid_request", {
          statusCode: 400,
        });
      }
      const ws = new SqliteWorkspaceRepository(this.db).requireWorkspace(actor, workspaceId);
      return { workspaceId: ws.id, projectId: null };
    }
    return { workspaceId: null, projectId: null };
  }

  private filterAuthorizedKbIds(actor: AuthenticatedActor, kbIds: string[]): string[] {
    if (!kbIds.length) return [];
    const kbRepo = new SqliteKnowledgeRepository(this.db);
    return kbIds.filter((kbId) => Boolean(kbRepo.getKnowledgeBase(actor, kbId)));
  }

  listAgents(
    actor: AuthenticatedActor,
    options?: {
      scope?: AgentScope;
      workspaceId?: string;
      projectId?: string;
      category?: string;
      status?: AgentStatus;
      search?: string;
      includeBuiltins?: boolean;
      favoriteOnly?: boolean;
    }
  ): AgentRecord[] {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?"];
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
    if (options?.status) {
      clauses.push("status = ?");
      args.push(options.status);
    } else {
      clauses.push("status != 'ARCHIVED'");
    }

    const customRows = this.db
      .prepare(
        `SELECT * FROM agents WHERE ${clauses.join(" AND ")}
         ORDER BY pinned DESC, favorite DESC, updated_at DESC`
      )
      .all(...args) as Array<Record<string, unknown>>;
    const custom = customRows.map(mapAgentRow);

    const builtins =
      options?.includeBuiltins === false
        ? []
        : BUILTIN_AGENTS.map((b) => buildBuiltinRecord(b, actor)).filter((b) => {
            if (options?.status && b.status !== options.status) return false;
            return true;
          });

    let combined = [...custom, ...builtins];
    if (options?.category) {
      combined = combined.filter((a) => a.category === options.category);
    }
    if (options?.favoriteOnly) {
      combined = combined.filter((a) => a.favorite);
    }
    if (options?.search?.trim()) {
      const needle = options.search.trim().toLowerCase();
      combined = combined.filter(
        (a) =>
          a.name.toLowerCase().includes(needle) ||
          a.description.toLowerCase().includes(needle) ||
          a.tags.some((t) => t.toLowerCase().includes(needle))
      );
    }
    return combined;
  }

  getAgent(actor: AuthenticatedActor, agentId: string): AgentRecord | null {
    assertPermission(actor, "conversations:read");
    const builtin = BUILTIN_AGENTS.find((b) => b.id === agentId || b.slug === agentId);
    if (builtin) {
      return buildBuiltinRecord(builtin, actor);
    }
    const row = this.db
      .prepare("SELECT * FROM agents WHERE id = ? AND owner_scope = ? LIMIT 1")
      .get(agentId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapAgentRow(row) : null;
  }

  requireAgent(actor: AuthenticatedActor, agentId: string): AgentRecord {
    const found = this.getAgent(actor, agentId);
    if (!found) {
      throw new ResearchError(`Agent not found: ${agentId}`, "invalid_request", { statusCode: 404 });
    }
    return found;
  }

  createAgent(
    actor: AuthenticatedActor,
    input: {
      scope?: AgentScope;
      workspaceId?: string;
      projectId?: string;
      name: string;
      slug?: string;
      description: string;
      icon?: string;
      color?: string;
      category?: string;
      tags?: string[];
      instructions: AgentRecord["instructions"];
      aiConfig?: AgentRecord["aiConfig"];
      enabledTools?: string[];
      enabledSkillIds?: string[];
      knowledgeConfig?: Partial<AgentRecord["knowledgeConfig"]>;
      memoryConfig?: Partial<AgentRecord["memoryConfig"]>;
      researchConfig?: Partial<AgentRecord["researchConfig"]>;
      limits?: Partial<AgentRecord["limits"]>;
      approvalPolicy?: Partial<AgentRecord["approvalPolicy"]>;
      attachmentHandling?: AgentRecord["attachmentHandling"];
      status?: AgentStatus;
      clonedFromAgentId?: string;
      changeNote?: string;
    }
  ): AgentRecord {
    assertPermission(actor, "conversations:write");
    const scope = input.scope ?? "PERSONAL";
    const refs = this.validateScopeRefs(actor, scope, input.workspaceId, input.projectId);
    const id = `agt_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const baseSlug = slugifyName(input.slug || input.name);
    const slug = `${baseSlug}-${id.slice(-4)}`;
    const now = new Date().toISOString();

    const knowledgeConfig: AgentRecord["knowledgeConfig"] = {
      enabled: input.knowledgeConfig?.enabled ?? true,
      allowedKbIds: this.filterAuthorizedKbIds(actor, input.knowledgeConfig?.allowedKbIds ?? []),
      includeProjectResources: input.knowledgeConfig?.includeProjectResources ?? true,
      retrievalStrategy: input.knowledgeConfig?.retrievalStrategy ?? "auto",
    };

    const memoryConfig: AgentRecord["memoryConfig"] = {
      mode: input.memoryConfig?.mode ?? "project",
      allowPersonalMemory: input.memoryConfig?.allowPersonalMemory ?? false,
      allowProjectMemory: input.memoryConfig?.allowProjectMemory ?? true,
      allowAgentMemory: input.memoryConfig?.allowAgentMemory ?? true,
      allowMemorySuggestions: input.memoryConfig?.allowMemorySuggestions ?? false,
    };

    const researchConfig: AgentRecord["researchConfig"] = {
      webSearchEnabled: input.researchConfig?.webSearchEnabled ?? true,
      deepResearchEnabled: input.researchConfig?.deepResearchEnabled ?? false,
      defaultSearchMode: input.researchConfig?.defaultSearchMode,
      defaultPreset: input.researchConfig?.defaultPreset,
    };

    const approvalPolicy: AgentRecord["approvalPolicy"] = {
      requireApprovalForLocalWrites: input.approvalPolicy?.requireApprovalForLocalWrites ?? true,
      requireApprovalForExternalReads: input.approvalPolicy?.requireApprovalForExternalReads ?? false,
      requireApprovalForExternalWrites: input.approvalPolicy?.requireApprovalForExternalWrites ?? true,
      requireApprovalForDestructive: input.approvalPolicy?.requireApprovalForDestructive ?? true,
      allowDelegation: input.approvalPolicy?.allowDelegation ?? false,
      allowedDelegateAgentIds: input.approvalPolicy?.allowedDelegateAgentIds ?? [],
    };

    const limits = clampAgentLimits(input.limits);
    const snapshot = toSnapshot({
      name: input.name.trim(),
      description: input.description.trim(),
      category: input.category ?? "general",
      tags: input.tags ?? [],
      instructions: input.instructions,
      aiConfig: input.aiConfig ?? { routingStrategy: "balanced" },
      enabledTools: input.enabledTools ?? [],
      enabledSkillIds: input.enabledSkillIds ?? [],
      knowledgeConfig,
      memoryConfig,
      researchConfig,
      limits,
      approvalPolicy,
      attachmentHandling: input.attachmentHandling ?? "summary",
    });

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO agents (
            id, owner_scope, owner_actor_id, scope, agent_type, workspace_id, project_id,
            name, slug, description, icon, color, category, tags_json, config_json,
            status, version, active_version, favorite, pinned, cloned_from_agent_id,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, 'CUSTOM', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, 0, ?, ?, ?)`
        )
        .run(
          id,
          actor.ownerScope,
          actor.actorId,
          scope,
          refs.workspaceId,
          refs.projectId,
          snapshot.name,
          slug,
          snapshot.description,
          input.icon ?? "bot",
          input.color ?? "#3b82f6",
          snapshot.category,
          JSON.stringify(snapshot.tags),
          JSON.stringify(snapshot),
          input.status ?? "ACTIVE",
          input.clonedFromAgentId ?? null,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO agent_versions (
            id, agent_id, owner_scope, version_number, change_note, snapshot_json, created_by_actor_id, created_at
          ) VALUES (?, ?, ?, 1, ?, ?, ?, ?)`
        )
        .run(
          `agv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          id,
          actor.ownerScope,
          input.changeNote ?? "Initial agent version",
          JSON.stringify(snapshot),
          actor.actorId,
          now
        );

      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw err;
    }

    return this.requireAgent(actor, id);
  }

  updateAgent(
    actor: AuthenticatedActor,
    agentId: string,
    patch: Partial<{
      name: string;
      description: string;
      icon: string;
      color: string;
      category: string;
      tags: string[];
      instructions: Partial<AgentRecord["instructions"]>;
      aiConfig: Partial<AgentRecord["aiConfig"]>;
      enabledTools: string[];
      enabledSkillIds: string[];
      knowledgeConfig: Partial<AgentRecord["knowledgeConfig"]>;
      memoryConfig: Partial<AgentRecord["memoryConfig"]>;
      researchConfig: Partial<AgentRecord["researchConfig"]>;
      limits: Partial<AgentRecord["limits"]>;
      approvalPolicy: Partial<AgentRecord["approvalPolicy"]>;
      attachmentHandling: AgentRecord["attachmentHandling"];
      status: AgentStatus;
      favorite: boolean;
      pinned: boolean;
      changeNote: string;
    }>
  ): AgentRecord {
    assertPermission(actor, "conversations:write");
    const existing = this.requireAgent(actor, agentId);
    if (existing.agentType === "BUILTIN") {
      throw new ResearchError(
        "Built-in agents are read-only shared definitions; clone to a custom agent to customize.",
        "unauthorized",
        { statusCode: 403 }
      );
    }

    const nextSnapshot = toSnapshot({
      name: patch.name?.trim() ?? existing.name,
      description: patch.description?.trim() ?? existing.description,
      category: patch.category ?? existing.category,
      tags: patch.tags ?? existing.tags,
      instructions: { ...existing.instructions, ...(patch.instructions ?? {}) },
      aiConfig: { ...existing.aiConfig, ...(patch.aiConfig ?? {}) },
      enabledTools: patch.enabledTools ?? existing.enabledTools,
      enabledSkillIds: patch.enabledSkillIds ?? existing.enabledSkillIds,
      knowledgeConfig: {
        ...existing.knowledgeConfig,
        ...(patch.knowledgeConfig ?? {}),
        allowedKbIds: this.filterAuthorizedKbIds(
          actor,
          patch.knowledgeConfig?.allowedKbIds ?? existing.knowledgeConfig.allowedKbIds
        ),
      },
      memoryConfig: { ...existing.memoryConfig, ...(patch.memoryConfig ?? {}) },
      researchConfig: { ...existing.researchConfig, ...(patch.researchConfig ?? {}) },
      limits: clampAgentLimits({ ...existing.limits, ...(patch.limits ?? {}) }),
      approvalPolicy: { ...existing.approvalPolicy, ...(patch.approvalPolicy ?? {}) },
      attachmentHandling: patch.attachmentHandling ?? existing.attachmentHandling,
    });

    const configChanged =
      patch.name !== undefined ||
      patch.description !== undefined ||
      patch.category !== undefined ||
      patch.tags !== undefined ||
      patch.instructions !== undefined ||
      patch.aiConfig !== undefined ||
      patch.enabledTools !== undefined ||
      patch.enabledSkillIds !== undefined ||
      patch.knowledgeConfig !== undefined ||
      patch.memoryConfig !== undefined ||
      patch.researchConfig !== undefined ||
      patch.limits !== undefined ||
      patch.approvalPolicy !== undefined ||
      patch.attachmentHandling !== undefined;

    const nextVersion = configChanged ? existing.version + 1 : existing.version;
    const now = new Date().toISOString();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE agents SET
            name = ?, description = ?, icon = ?, color = ?, category = ?,
            tags_json = ?, config_json = ?, status = ?, version = ?,
            active_version = ?, favorite = ?, pinned = ?, updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(
          nextSnapshot.name,
          nextSnapshot.description,
          patch.icon ?? existing.icon,
          patch.color ?? existing.color,
          nextSnapshot.category,
          JSON.stringify(nextSnapshot.tags),
          JSON.stringify(nextSnapshot),
          patch.status ?? existing.status,
          nextVersion,
          nextVersion,
          (patch.favorite ?? existing.favorite) ? 1 : 0,
          (patch.pinned ?? existing.pinned) ? 1 : 0,
          now,
          agentId,
          actor.ownerScope
        );

      if (configChanged) {
        this.db
          .prepare(
            `INSERT INTO agent_versions (
              id, agent_id, owner_scope, version_number, change_note, snapshot_json, created_by_actor_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `agv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            agentId,
            actor.ownerScope,
            nextVersion,
            patch.changeNote ?? `Updated configuration (v${nextVersion})`,
            JSON.stringify(nextSnapshot),
            actor.actorId,
            now
          );
      }

      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback
      }
      throw err;
    }

    return this.requireAgent(actor, agentId);
  }

  duplicateAgent(
    actor: AuthenticatedActor,
    agentId: string,
    overrides?: { name?: string; scope?: AgentScope; workspaceId?: string; projectId?: string }
  ): AgentRecord {
    const source = this.requireAgent(actor, agentId);
    return this.createAgent(actor, {
      scope: overrides?.scope ?? (source.agentType === "BUILTIN" ? "PERSONAL" : source.scope),
      workspaceId: overrides?.workspaceId ?? source.workspaceId,
      projectId: overrides?.projectId ?? source.projectId,
      name: overrides?.name?.trim() || `${source.name} Copy`,
      description: source.description,
      icon: source.icon,
      color: source.color,
      category: source.category,
      tags: source.tags,
      instructions: source.instructions,
      aiConfig: source.aiConfig,
      enabledTools: source.enabledTools,
      enabledSkillIds: source.enabledSkillIds,
      knowledgeConfig: source.knowledgeConfig,
      memoryConfig: source.memoryConfig,
      researchConfig: source.researchConfig,
      limits: source.limits,
      approvalPolicy: source.approvalPolicy,
      attachmentHandling: source.attachmentHandling,
      status: "ACTIVE",
      clonedFromAgentId: source.id,
      changeNote: `Cloned from ${source.name}`,
    });
  }

  deleteAgent(actor: AuthenticatedActor, agentId: string): boolean {
    assertPermission(actor, "conversations:write");
    const existing = this.requireAgent(actor, agentId);
    if (existing.agentType === "BUILTIN") {
      throw new ResearchError("Built-in agents cannot be deleted", "unauthorized", { statusCode: 403 });
    }
    const res = this.db
      .prepare("DELETE FROM agents WHERE id = ? AND owner_scope = ?")
      .run(agentId, actor.ownerScope);
    return Number(res.changes ?? 0) > 0;
  }

  listVersions(actor: AuthenticatedActor, agentId: string): AgentVersionRecord[] {
    const existing = this.requireAgent(actor, agentId);
    if (existing.agentType === "BUILTIN") {
      return [
        {
          id: `${existing.id}_v1`,
          agentId: existing.id,
          ownerScope: "BUILTIN_GLOBAL",
          versionNumber: 1,
          changeNote: "Built-in immutable definition",
          snapshot: toSnapshot(existing),
          createdByActorId: "system",
          createdAt: existing.createdAt,
        },
      ];
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM agent_versions
         WHERE agent_id = ? AND owner_scope = ?
         ORDER BY version_number DESC`
      )
      .all(agentId, actor.ownerScope) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      agentId: String(row.agent_id),
      ownerScope: String(row.owner_scope),
      versionNumber: Number(row.version_number),
      changeNote: String(row.change_note || ""),
      snapshot: JSON.parse(String(row.snapshot_json)) as AgentVersionSnapshot,
      createdByActorId: String(row.created_by_actor_id),
      createdAt: String(row.created_at),
    }));
  }

  restoreVersion(
    actor: AuthenticatedActor,
    agentId: string,
    versionNumber: number,
    options?: { permittedToolIds?: Set<string> }
  ): AgentRecord {
    const versions = this.listVersions(actor, agentId);
    const target = versions.find((v) => v.versionNumber === versionNumber);
    if (!target) {
      throw new ResearchError(`Version ${versionNumber} not found for agent ${agentId}`, "invalid_request", {
        statusCode: 404,
      });
    }
    // Revalidate tool availability & KB ownership rather than blindly restoring revoked permissions
    const revalidatedTools = options?.permittedToolIds
      ? target.snapshot.enabledTools.filter((t) => options.permittedToolIds!.has(t))
      : target.snapshot.enabledTools;

    return this.updateAgent(actor, agentId, {
      ...target.snapshot,
      enabledTools: revalidatedTools,
      knowledgeConfig: {
        ...target.snapshot.knowledgeConfig,
        allowedKbIds: this.filterAuthorizedKbIds(actor, target.snapshot.knowledgeConfig.allowedKbIds),
      },
      changeNote: `Restored from v${versionNumber} with current permission revalidation`,
    });
  }

  exportAgentBundle(actor: AuthenticatedActor, agentId: string): AgentExportBundle {
    const agent = this.requireAgent(actor, agentId);
    // Strip scope-bound private KB references on portable export so private KBs never leak
    const safeSnapshot = toSnapshot({
      ...agent,
      knowledgeConfig: {
        enabled: agent.knowledgeConfig.enabled,
        allowedKbIds: [],
        includeProjectResources: agent.knowledgeConfig.includeProjectResources,
        retrievalStrategy: agent.knowledgeConfig.retrievalStrategy,
      },
    });
    return {
      schemaVersion: "resagent-agent-v1",
      exportedAt: new Date().toISOString(),
      agent: {
        ...safeSnapshot,
        icon: agent.icon,
        color: agent.color,
        scope: agent.scope,
      },
      referencedSkillSlugs: [...agent.enabledSkillIds],
      requiredToolIds: [...agent.enabledTools],
    };
  }

  importAgentBundle(
    actor: AuthenticatedActor,
    params: {
      bundle: Record<string, unknown>;
      scope?: AgentScope;
      workspaceId?: string;
      projectId?: string;
      activateImmediately?: boolean;
    }
  ): { agent: AgentRecord; warnings: string[] } {
    assertPermission(actor, "conversations:write");
    const raw = params.bundle;
    if (raw.schemaVersion !== "resagent-agent-v1" || !raw.agent || typeof raw.agent !== "object") {
      throw new ResearchError("Unsupported agent export schema; expected resagent-agent-v1", "invalid_request", {
        statusCode: 400,
      });
    }
    const spec = raw.agent as Partial<AgentVersionSnapshot> & {
      icon?: string;
      color?: string;
    };
    if (!spec.name || !spec.description || !spec.instructions) {
      throw new ResearchError("Imported agent bundle is missing required name, description, or instructions", "invalid_request", {
        statusCode: 400,
      });
    }

    const warnings: string[] = [];
    const requestedTools = Array.isArray(spec.enabledTools) ? spec.enabledTools : [];
    if (requestedTools.length > 0 && !params.activateImmediately) {
      warnings.push(
        `Imported as DRAFT; review requested tools (${requestedTools.join(", ")}) before activating.`
      );
    }

    const created = this.createAgent(actor, {
      scope: params.scope ?? "PERSONAL",
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      name: String(spec.name),
      description: String(spec.description),
      icon: spec.icon ?? "bot",
      color: spec.color ?? "#3b82f6",
      category: spec.category ?? "general",
      tags: Array.isArray(spec.tags) ? spec.tags : [],
      instructions: spec.instructions,
      aiConfig: spec.aiConfig ?? {},
      enabledTools: requestedTools,
      enabledSkillIds: Array.isArray(spec.enabledSkillIds) ? spec.enabledSkillIds : [],
      knowledgeConfig: {
        enabled: spec.knowledgeConfig?.enabled ?? true,
        allowedKbIds: [], // Never import foreign KB IDs blindly
        includeProjectResources: spec.knowledgeConfig?.includeProjectResources ?? true,
        retrievalStrategy: spec.knowledgeConfig?.retrievalStrategy ?? "auto",
      },
      memoryConfig: spec.memoryConfig,
      researchConfig: spec.researchConfig,
      limits: clampAgentLimits(spec.limits),
      approvalPolicy: spec.approvalPolicy,
      attachmentHandling: spec.attachmentHandling ?? "summary",
      status: params.activateImmediately ? "ACTIVE" : "DRAFT",
      changeNote: "Imported from resagent-agent-v1 bundle",
    });

    return { agent: created, warnings };
  }

  getAgentStats(actor: AuthenticatedActor, agentId: string): AgentUsageStats {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) as total_executions,
          SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) as completed_executions,
          SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END) as failed_executions,
          MAX(created_at) as last_executed_at
         FROM executions
         WHERE owner_scope = ? AND agent_id = ?`
      )
      .get(actor.ownerScope, agentId) as Record<string, unknown>;

    const execUsageRows = this.db
      .prepare("SELECT usage_json FROM executions WHERE owner_scope = ? AND agent_id = ?")
      .all(actor.ownerScope, agentId) as Array<{ usage_json?: string }>;

    let totalTokens = 0;
    let totalToolCalls = 0;
    let knownCost = 0;
    let hasKnownCost = false;
    for (const r of execUsageRows) {
      try {
        const u = JSON.parse(String(r.usage_json || "{}")) as {
          totalTokens?: number;
          toolCalls?: number;
          knownCostUsd?: number | null;
        };
        totalTokens += Number(u.totalTokens ?? 0);
        totalToolCalls += Number(u.toolCalls ?? 0);
        if (typeof u.knownCostUsd === "number") {
          knownCost += u.knownCostUsd;
          hasKnownCost = true;
        }
      } catch {
        // ignore parse errors
      }
    }

    return {
      agentId,
      totalExecutions: Number(row.total_executions ?? 0),
      completedExecutions: Number(row.completed_executions ?? 0),
      failedExecutions: Number(row.failed_executions ?? 0),
      totalTokens,
      totalToolCalls,
      totalCostUsd: hasKnownCost ? knownCost : null,
      ...(row.last_executed_at ? { lastExecutedAt: String(row.last_executed_at) } : {}),
    };
  }
}
