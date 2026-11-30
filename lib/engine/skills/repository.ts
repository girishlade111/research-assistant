import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  SkillDiscoveryCandidate,
  SkillRecord,
  SkillResourceFile,
  SkillScope,
  SkillStatus,
  SkillVersionRecord,
  SkillVersionSnapshot,
} from "../../core/skills";
import { ResearchError } from "../errors";
import { sha256Hex } from "../knowledge/chunker";
import { SqliteProjectRepository } from "../projects/repository";
import { SqliteWorkspaceRepository } from "../workspaces/repository";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { BUILTIN_SKILLS } from "./builtin-skills";
import {
  parseSkillMdPackage,
  renderSkillMdExport,
  slugifyName,
  validateSafeRelativePackagePath,
} from "./parser";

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

function buildBuiltinSkill(seed: (typeof BUILTIN_SKILLS)[number]): SkillRecord {
  return {
    ...seed,
    ownerScope: "BUILTIN_GLOBAL",
    ownerActorId: "system",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function toSkillSnapshot(skill: {
  name: string;
  slug: string;
  description: string;
  category: string;
  tags: string[];
  instructionsMarkdown: string;
  rawSkillMd?: string;
  variables: SkillRecord["variables"];
  outputFormat: SkillRecord["outputFormat"];
  outputSchemaSummary?: string;
  requestedTools: string[];
  requiredCapabilities: string[];
  knowledgeRequired: boolean;
  citationRequired: boolean;
  executionConstraints?: string;
  examples: SkillRecord["examples"];
}): SkillVersionSnapshot {
  return {
    name: skill.name,
    slug: skill.slug,
    description: skill.description,
    category: skill.category,
    tags: [...skill.tags],
    instructionsMarkdown: skill.instructionsMarkdown,
    ...(skill.rawSkillMd ? { rawSkillMd: skill.rawSkillMd } : {}),
    variables: [...skill.variables],
    outputFormat: skill.outputFormat,
    ...(skill.outputSchemaSummary ? { outputSchemaSummary: skill.outputSchemaSummary } : {}),
    requestedTools: [...skill.requestedTools],
    requiredCapabilities: [...skill.requiredCapabilities],
    knowledgeRequired: skill.knowledgeRequired,
    citationRequired: skill.citationRequired,
    ...(skill.executionConstraints ? { executionConstraints: skill.executionConstraints } : {}),
    examples: [...skill.examples],
  };
}

function mapSkillRow(row: Record<string, unknown>, resourcePaths: string[]): SkillRecord {
  const cfg = JSON.parse(String(row.config_json || "{}")) as Partial<SkillVersionSnapshot>;
  const tags = JSON.parse(String(row.tags_json || "[]")) as string[];
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    scope: String(row.scope) as SkillScope,
    skillType: String(row.skill_type) as SkillRecord["skillType"],
    ...(row.workspace_id ? { workspaceId: String(row.workspace_id) } : {}),
    ...(row.project_id ? { projectId: String(row.project_id) } : {}),
    name: String(row.name),
    slug: String(row.slug),
    description: String(row.description),
    category: String(row.category || "general"),
    tags,
    instructionsMarkdown: cfg.instructionsMarkdown ?? "",
    ...(cfg.rawSkillMd ? { rawSkillMd: cfg.rawSkillMd } : {}),
    variables: cfg.variables ?? [],
    outputFormat: cfg.outputFormat ?? "markdown",
    ...(cfg.outputSchemaSummary ? { outputSchemaSummary: cfg.outputSchemaSummary } : {}),
    requestedTools: cfg.requestedTools ?? [],
    requiredCapabilities: cfg.requiredCapabilities ?? [],
    knowledgeRequired: Boolean(cfg.knowledgeRequired),
    citationRequired: Boolean(cfg.citationRequired),
    ...(cfg.executionConstraints ? { executionConstraints: cfg.executionConstraints } : {}),
    examples: cfg.examples ?? [],
    resourcePaths,
    status: String(row.status || "ACTIVE") as SkillStatus,
    version: Number(row.version ?? 1),
    activeVersion: Number(row.active_version ?? 1),
    favorite: Boolean(row.favorite),
    ...(row.last_used_at ? { lastUsedAt: String(row.last_used_at) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteSkillRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  private validateScopeRefs(
    actor: AuthenticatedActor,
    scope: SkillScope,
    workspaceId?: string,
    projectId?: string
  ): { workspaceId: string | null; projectId: string | null } {
    if (scope === "PROJECT") {
      if (!projectId) {
        throw new ResearchError("projectId required for PROJECT skill", "invalid_request", { statusCode: 400 });
      }
      const proj = new SqliteProjectRepository(this.db).requireProject(actor, projectId);
      return { workspaceId: proj.workspaceId, projectId: proj.id };
    }
    if (scope === "WORKSPACE") {
      if (!workspaceId) {
        throw new ResearchError("workspaceId required for WORKSPACE skill", "invalid_request", { statusCode: 400 });
      }
      const ws = new SqliteWorkspaceRepository(this.db).requireWorkspace(actor, workspaceId);
      return { workspaceId: ws.id, projectId: null };
    }
    return { workspaceId: null, projectId: null };
  }

  private getResourcePaths(skillId: string, versionNumber: number): string[] {
    const rows = this.db
      .prepare("SELECT relative_path FROM skill_resources WHERE skill_id = ? AND version_number = ? ORDER BY relative_path ASC")
      .all(skillId, versionNumber) as Array<{ relative_path?: string }>;
    return rows.map((r) => String(r.relative_path));
  }

  listSkills(
    actor: AuthenticatedActor,
    options?: {
      scope?: SkillScope;
      workspaceId?: string;
      projectId?: string;
      category?: string;
      tag?: string;
      search?: string;
      status?: SkillStatus;
      includeBuiltins?: boolean;
      favoriteOnly?: boolean;
    }
  ): SkillRecord[] {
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

    const rows = this.db
      .prepare(
        `SELECT * FROM skills WHERE ${clauses.join(" AND ")}
         ORDER BY favorite DESC, updated_at DESC`
      )
      .all(...args) as Array<Record<string, unknown>>;

    const custom = rows.map((row) =>
      mapSkillRow(row, this.getResourcePaths(String(row.id), Number(row.active_version ?? 1)))
    );

    const builtins =
      options?.includeBuiltins === false
        ? []
        : BUILTIN_SKILLS.map(buildBuiltinSkill).filter((s) =>
            options?.status ? s.status === options.status : true
          );

    let combined = [...custom, ...builtins];
    if (options?.category) {
      combined = combined.filter((s) => s.category === options.category);
    }
    if (options?.tag) {
      const needle = options.tag.toLowerCase();
      combined = combined.filter((s) => s.tags.some((t) => t.toLowerCase() === needle));
    }
    if (options?.favoriteOnly) {
      combined = combined.filter((s) => s.favorite);
    }
    if (options?.search?.trim()) {
      const q = options.search.trim().toLowerCase();
      combined = combined.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          s.description.toLowerCase().includes(q) ||
          s.tags.some((t) => t.toLowerCase().includes(q))
      );
    }
    return combined;
  }

  getSkill(actor: AuthenticatedActor, skillIdOrSlug: string): SkillRecord | null {
    assertPermission(actor, "conversations:read");
    const builtin = BUILTIN_SKILLS.find(
      (b) => b.id === skillIdOrSlug || b.slug === skillIdOrSlug
    );
    if (builtin) return buildBuiltinSkill(builtin);

    const row = this.db
      .prepare("SELECT * FROM skills WHERE (id = ? OR slug = ?) AND owner_scope = ? LIMIT 1")
      .get(skillIdOrSlug, skillIdOrSlug, actor.ownerScope) as Record<string, unknown> | undefined;
    if (!row) return null;
    return mapSkillRow(
      row,
      this.getResourcePaths(String(row.id), Number(row.active_version ?? 1))
    );
  }

  requireSkill(actor: AuthenticatedActor, skillIdOrSlug: string): SkillRecord {
    const found = this.getSkill(actor, skillIdOrSlug);
    if (!found) {
      throw new ResearchError(`Skill not found: ${skillIdOrSlug}`, "invalid_request", { statusCode: 404 });
    }
    return found;
  }

  listSkillResources(
    actor: AuthenticatedActor,
    skillId: string,
    versionNumber?: number
  ): SkillResourceFile[] {
    const skill = this.requireSkill(actor, skillId);
    if (skill.skillType === "BUILTIN") return [];
    const targetVer = versionNumber ?? skill.activeVersion;
    const rows = this.db
      .prepare(
        `SELECT * FROM skill_resources
         WHERE skill_id = ? AND owner_scope = ? AND version_number = ?
         ORDER BY relative_path ASC`
      )
      .all(skill.id, actor.ownerScope, targetVer) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      skillId: String(r.skill_id),
      versionNumber: Number(r.version_number),
      relativePath: String(r.relative_path),
      resourceKind: String(r.resource_kind) as SkillResourceFile["resourceKind"],
      mimeType: String(r.mime_type),
      sizeBytes: Number(r.size_bytes),
      sha256: String(r.sha256),
      contentText: String(r.content_text),
      executable: false,
      createdAt: String(r.created_at),
    }));
  }

  createSkill(
    actor: AuthenticatedActor,
    input: {
      scope?: SkillScope;
      skillType?: "CUSTOM" | "IMPORTED";
      workspaceId?: string;
      projectId?: string;
      name: string;
      slug?: string;
      description: string;
      category?: string;
      tags?: string[];
      instructionsMarkdown: string;
      rawSkillMd?: string;
      variables?: SkillRecord["variables"];
      outputFormat?: SkillRecord["outputFormat"];
      outputSchemaSummary?: string;
      requestedTools?: string[];
      requiredCapabilities?: string[];
      knowledgeRequired?: boolean;
      citationRequired?: boolean;
      executionConstraints?: string;
      examples?: SkillRecord["examples"];
      resources?: Array<{ relativePath: string; resourceKind: "reference" | "asset" | "script_inert"; mimeType: string; contentText: string }>;
      status?: SkillStatus;
      changeNote?: string;
    }
  ): SkillRecord {
    assertPermission(actor, "conversations:write");
    const scope = input.scope ?? "PERSONAL";
    const refs = this.validateScopeRefs(actor, scope, input.workspaceId, input.projectId);
    const id = `skl_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const slug = `${slugifyName(input.slug || input.name)}-${id.slice(-4)}`;
    const now = new Date().toISOString();

    const snapshot = toSkillSnapshot({
      name: input.name.trim(),
      slug,
      description: input.description.trim(),
      category: input.category ?? "general",
      tags: input.tags ?? [],
      instructionsMarkdown: input.instructionsMarkdown,
      rawSkillMd: input.rawSkillMd,
      variables: input.variables ?? [],
      outputFormat: input.outputFormat ?? "markdown",
      outputSchemaSummary: input.outputSchemaSummary,
      requestedTools: input.requestedTools ?? [],
      requiredCapabilities: input.requiredCapabilities ?? [],
      knowledgeRequired: Boolean(input.knowledgeRequired),
      citationRequired: Boolean(input.citationRequired),
      executionConstraints: input.executionConstraints,
      examples: input.examples ?? [],
    });

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO skills (
            id, owner_scope, owner_actor_id, scope, skill_type, workspace_id, project_id,
            name, slug, description, category, tags_json, config_json, status,
            version, active_version, favorite, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 0, ?, ?)`
        )
        .run(
          id,
          actor.ownerScope,
          actor.actorId,
          scope,
          input.skillType ?? "CUSTOM",
          refs.workspaceId,
          refs.projectId,
          snapshot.name,
          slug,
          snapshot.description,
          snapshot.category,
          JSON.stringify(snapshot.tags),
          JSON.stringify(snapshot),
          input.status ?? "ACTIVE",
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO skill_versions (
            id, skill_id, owner_scope, version_number, change_note, snapshot_json, created_by_actor_id, created_at
          ) VALUES (?, ?, ?, 1, ?, ?, ?, ?)`
        )
        .run(
          `skv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          id,
          actor.ownerScope,
          input.changeNote ?? "Initial skill version",
          JSON.stringify(snapshot),
          actor.actorId,
          now
        );

      for (const res of input.resources ?? []) {
        const safePath = validateSafeRelativePackagePath(res.relativePath);
        this.db
          .prepare(
            `INSERT INTO skill_resources (
              id, skill_id, owner_scope, version_number, relative_path, resource_kind,
              mime_type, size_bytes, sha256, content_text, executable, created_at
            ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, ?)`
          )
          .run(
            `skr_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            id,
            actor.ownerScope,
            safePath,
            res.resourceKind,
            res.mimeType,
            Buffer.byteLength(res.contentText, "utf8"),
            sha256Hex(res.contentText),
            res.contentText,
            now
          );
      }

      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw err;
    }

    return this.requireSkill(actor, id);
  }

  importSkillPackage(
    actor: AuthenticatedActor,
    input: {
      scope?: SkillScope;
      workspaceId?: string;
      projectId?: string;
      rawSkillMd: string;
      resources?: Array<{ relativePath: string; contentText: string }>;
      activateImmediately?: boolean;
    }
  ): { skill: SkillRecord; warnings: string[]; inertScriptsDetected: boolean } {
    const parsed = parseSkillMdPackage({
      rawSkillMd: input.rawSkillMd,
      resources: input.resources,
    });
    const skill = this.createSkill(actor, {
      scope: input.scope ?? "PERSONAL",
      skillType: "IMPORTED",
      workspaceId: input.workspaceId,
      projectId: input.projectId,
      name: parsed.name,
      slug: parsed.slug,
      description: parsed.description,
      category: parsed.category,
      tags: parsed.tags,
      instructionsMarkdown: parsed.instructionsMarkdown,
      rawSkillMd: parsed.rawSkillMd,
      variables: parsed.variables,
      outputFormat: parsed.outputFormat,
      requestedTools: parsed.requestedTools,
      requiredCapabilities: parsed.requiredCapabilities,
      knowledgeRequired: parsed.knowledgeRequired,
      citationRequired: parsed.citationRequired,
      executionConstraints: parsed.executionConstraints,
      resources: parsed.resources,
      status: input.activateImmediately ? "ACTIVE" : "DRAFT",
      changeNote: "Imported SKILL.md package",
    });

    return {
      skill,
      warnings: parsed.warnings,
      inertScriptsDetected: parsed.inertScriptsDetected,
    };
  }

  updateSkill(
    actor: AuthenticatedActor,
    skillId: string,
    patch: Partial<{
      name: string;
      description: string;
      category: string;
      tags: string[];
      instructionsMarkdown: string;
      rawSkillMd: string;
      variables: SkillRecord["variables"];
      outputFormat: SkillRecord["outputFormat"];
      outputSchemaSummary: string;
      requestedTools: string[];
      requiredCapabilities: string[];
      knowledgeRequired: boolean;
      citationRequired: boolean;
      executionConstraints: string;
      examples: SkillRecord["examples"];
      status: SkillStatus;
      favorite: boolean;
      changeNote: string;
    }>
  ): SkillRecord {
    assertPermission(actor, "conversations:write");
    const existing = this.requireSkill(actor, skillId);
    if (existing.skillType === "BUILTIN") {
      throw new ResearchError(
        "Built-in skills cannot be edited directly; duplicate into a custom skill instead.",
        "unauthorized",
        { statusCode: 403 }
      );
    }

    const nextSnapshot = toSkillSnapshot({
      name: patch.name?.trim() ?? existing.name,
      slug: existing.slug,
      description: patch.description?.trim() ?? existing.description,
      category: patch.category ?? existing.category,
      tags: patch.tags ?? existing.tags,
      instructionsMarkdown: patch.instructionsMarkdown ?? existing.instructionsMarkdown,
      rawSkillMd: patch.rawSkillMd ?? existing.rawSkillMd,
      variables: patch.variables ?? existing.variables,
      outputFormat: patch.outputFormat ?? existing.outputFormat,
      outputSchemaSummary: patch.outputSchemaSummary ?? existing.outputSchemaSummary,
      requestedTools: patch.requestedTools ?? existing.requestedTools,
      requiredCapabilities: patch.requiredCapabilities ?? existing.requiredCapabilities,
      knowledgeRequired: patch.knowledgeRequired ?? existing.knowledgeRequired,
      citationRequired: patch.citationRequired ?? existing.citationRequired,
      executionConstraints: patch.executionConstraints ?? existing.executionConstraints,
      examples: patch.examples ?? existing.examples,
    });

    const contentChanged =
      patch.name !== undefined ||
      patch.description !== undefined ||
      patch.category !== undefined ||
      patch.tags !== undefined ||
      patch.instructionsMarkdown !== undefined ||
      patch.rawSkillMd !== undefined ||
      patch.variables !== undefined ||
      patch.outputFormat !== undefined ||
      patch.requestedTools !== undefined ||
      patch.knowledgeRequired !== undefined ||
      patch.citationRequired !== undefined;

    const nextVersion = contentChanged ? existing.version + 1 : existing.version;
    const now = new Date().toISOString();

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE skills SET
            name = ?, description = ?, category = ?, tags_json = ?,
            config_json = ?, status = ?, version = ?, active_version = ?,
            favorite = ?, updated_at = ?
           WHERE id = ? AND owner_scope = ?`
        )
        .run(
          nextSnapshot.name,
          nextSnapshot.description,
          nextSnapshot.category,
          JSON.stringify(nextSnapshot.tags),
          JSON.stringify(nextSnapshot),
          patch.status ?? existing.status,
          nextVersion,
          nextVersion,
          (patch.favorite ?? existing.favorite) ? 1 : 0,
          now,
          existing.id,
          actor.ownerScope
        );

      if (contentChanged) {
        this.db
          .prepare(
            `INSERT INTO skill_versions (
              id, skill_id, owner_scope, version_number, change_note, snapshot_json, created_by_actor_id, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `skv_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
            existing.id,
            actor.ownerScope,
            nextVersion,
            patch.changeNote ?? `Updated skill (v${nextVersion})`,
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
        // ignore
      }
      throw err;
    }

    return this.requireSkill(actor, existing.id);
  }

  deleteSkill(actor: AuthenticatedActor, skillId: string): boolean {
    assertPermission(actor, "conversations:write");
    const existing = this.requireSkill(actor, skillId);
    if (existing.skillType === "BUILTIN") {
      throw new ResearchError("Built-in skills cannot be deleted", "unauthorized", { statusCode: 403 });
    }
    const res = this.db
      .prepare("DELETE FROM skills WHERE id = ? AND owner_scope = ?")
      .run(existing.id, actor.ownerScope);
    return Number(res.changes ?? 0) > 0;
  }

  listVersions(actor: AuthenticatedActor, skillId: string): SkillVersionRecord[] {
    const skill = this.requireSkill(actor, skillId);
    if (skill.skillType === "BUILTIN") {
      return [
        {
          id: `${skill.id}_v1`,
          skillId: skill.id,
          ownerScope: "BUILTIN_GLOBAL",
          versionNumber: 1,
          changeNote: "Built-in immutable skill definition",
          snapshot: toSkillSnapshot(skill),
          createdByActorId: "system",
          createdAt: skill.createdAt,
        },
      ];
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM skill_versions
         WHERE skill_id = ? AND owner_scope = ?
         ORDER BY version_number DESC`
      )
      .all(skill.id, actor.ownerScope) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id),
      skillId: String(row.skill_id),
      ownerScope: String(row.owner_scope),
      versionNumber: Number(row.version_number),
      changeNote: String(row.change_note || ""),
      snapshot: JSON.parse(String(row.snapshot_json)) as SkillVersionSnapshot,
      createdByActorId: String(row.created_by_actor_id),
      createdAt: String(row.created_at),
    }));
  }

  restoreVersion(actor: AuthenticatedActor, skillId: string, versionNumber: number): SkillRecord {
    const versions = this.listVersions(actor, skillId);
    const target = versions.find((v) => v.versionNumber === versionNumber);
    if (!target) {
      throw new ResearchError(`Skill version ${versionNumber} not found`, "invalid_request", { statusCode: 404 });
    }
    return this.updateSkill(actor, skillId, {
      ...target.snapshot,
      changeNote: `Restored from v${versionNumber}`,
    });
  }

  exportSkillPackage(actor: AuthenticatedActor, skillId: string): {
    fileName: string;
    rawSkillMd: string;
    resources: Array<{ relativePath: string; contentText: string }>;
  } {
    const skill = this.requireSkill(actor, skillId);
    const rawSkillMd = renderSkillMdExport(skill);
    const resources = this.listSkillResources(actor, skill.id).map((r) => ({
      relativePath: r.relativePath,
      contentText: r.contentText,
    }));
    return {
      fileName: `${skill.slug}.SKILL.md`,
      rawSkillMd,
      resources,
    };
  }

  markSkillUsed(actor: AuthenticatedActor, skillId: string): void {
    const skill = this.getSkill(actor, skillId);
    if (!skill || skill.skillType === "BUILTIN") return;
    this.db
      .prepare("UPDATE skills SET last_used_at = ? WHERE id = ? AND owner_scope = ?")
      .run(new Date().toISOString(), skill.id, actor.ownerScope);
  }

  discoverMatchingSkills(
    actor: AuthenticatedActor,
    query: string,
    options?: {
      limit?: number;
      projectId?: string;
      agentSkillIds?: string[];
    }
  ): SkillDiscoveryCandidate[] {
    const all = this.listSkills(actor, { status: "ACTIVE" }).filter(
      (s) => !s.projectId || s.projectId === options?.projectId
    );
    const terms = query
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((t) => t.length >= 3);
    const agentSet = new Set(options?.agentSkillIds ?? []);

    const scored: SkillDiscoveryCandidate[] = all
      .map((skill) => {
        const hay = `${skill.name} ${skill.description} ${skill.tags.join(" ")} ${skill.category}`.toLowerCase();
        let score = 0;
        const matched: string[] = [];
        for (const t of terms) {
          if (hay.includes(t)) {
            score += skill.name.toLowerCase().includes(t) ? 3 : 1;
            matched.push(t);
          }
        }
        if (agentSet.has(skill.id)) {
          score += 2;
        }
        return {
          skill,
          state: agentSet.has(skill.id) ? ("selected" as const) : ("suggested" as const),
          matchScore: score,
          matchReason:
            matched.length > 0
              ? `Matched keywords: ${matched.slice(0, 4).join(", ")}`
              : agentSet.has(skill.id)
                ? "Assigned to selected agent"
                : "Available active skill",
        };
      })
      .filter((c) => c.matchScore > 0)
      .sort((a, b) => b.matchScore - a.matchScore);

    return scored.slice(0, options?.limit ?? 6);
  }
}
