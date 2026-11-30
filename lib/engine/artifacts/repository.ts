import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ArtifactCreationMethod,
  ArtifactRecord,
  ArtifactSourceRef,
  ArtifactStatus,
  ArtifactTemplateRecord,
  ArtifactType,
  ArtifactVerificationStatus,
  ArtifactVersionRecord,
} from "../../core/artifacts";
import type { AuthenticatedActor } from "../../core/contracts";
import { ResearchError } from "../errors";
import { getApplicationEventBus } from "../events/bus";
import { getIntegrationDbHandle } from "../integrations/credentials";
import { listAllBuiltinArtifactTemplates } from "./templates";

export function resolveArtifactStorageDir(): string {
  const explicit = process.env.RESEARCH_ARTIFACT_FILES_DIR?.trim();
  if (explicit) return path.resolve(explicit);
  const uploads = process.env.RESEARCH_UPLOADS_DIR?.trim();
  if (uploads) return path.resolve(uploads, "artifacts");
  return path.resolve(os.tmpdir(), "resagent-artifacts-fallback");
}

interface ArtifactRow {
  id: string;
  owner_scope: string;
  owner_actor_id: string;
  workspace_id: string | null;
  project_id: string | null;
  folder_id: string | null;
  conversation_id: string | null;
  research_id: string | null;
  agent_execution_id: string | null;
  workflow_execution_id: string | null;
  name: string;
  description: string;
  artifact_type: ArtifactType;
  content_format: ArtifactRecord["contentFormat"];
  content_text: string | null;
  structured_data_json: string | null;
  storage_key: string | null;
  current_version: number;
  creation_method: ArtifactCreationMethod;
  generation_model: string | null;
  generation_provider: string | null;
  source_refs_json: string;
  verification_status: ArtifactVerificationStatus;
  tags_json: string;
  favorite: number;
  pinned: number;
  status: ArtifactStatus;
  created_at: string;
  updated_at: string;
}

interface ArtifactVersionRow {
  id: string;
  artifact_id: string;
  owner_scope: string;
  version: number;
  author_kind: ArtifactVersionRecord["authorKind"];
  change_summary: string;
  content_text: string | null;
  structured_data_json: string | null;
  source_refs_json: string;
  verification_status: ArtifactVerificationStatus;
  locked_by_job_id: string | null;
  created_at: string;
}

function defaultFormatForType(t: ArtifactType): ArtifactRecord["contentFormat"] {
  if (t === "SPREADSHEET") return "workbook";
  if (t === "PRESENTATION") return "presentation";
  if (t === "DATASET") return "dataset";
  if (t === "CHART") return "chart";
  if (t === "DIAGRAM") return "diagram";
  if (t === "HTML") return "html";
  if (t === "CODE") return "code";
  if (t === "STRUCTURED_JSON") return "json";
  return "markdown";
}

function rowToArtifact(row: ArtifactRow): ArtifactRecord {
  return {
    id: row.id,
    ownerScope: row.owner_scope,
    ownerActorId: row.owner_actor_id,
    ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    ...(row.folder_id ? { folderId: row.folder_id } : {}),
    ...(row.conversation_id ? { conversationId: row.conversation_id } : {}),
    ...(row.research_id ? { researchId: row.research_id } : {}),
    ...(row.agent_execution_id ? { agentExecutionId: row.agent_execution_id } : {}),
    ...(row.workflow_execution_id ? { workflowExecutionId: row.workflow_execution_id } : {}),
    name: row.name,
    description: row.description,
    artifactType: row.artifact_type,
    contentFormat: row.content_format,
    ...(row.content_text !== null ? { contentText: row.content_text } : {}),
    ...(row.structured_data_json ? { structuredData: JSON.parse(row.structured_data_json) } : {}),
    ...(row.storage_key ? { storageKey: row.storage_key } : {}),
    currentVersion: row.current_version,
    creationMethod: row.creation_method,
    ...(row.generation_model ? { generationModel: row.generation_model } : {}),
    ...(row.generation_provider ? { generationProvider: row.generation_provider } : {}),
    sourceRefs: JSON.parse(row.source_refs_json) as ArtifactSourceRef[],
    verificationStatus: row.verification_status,
    tags: JSON.parse(row.tags_json) as string[],
    favorite: row.favorite === 1,
    pinned: row.pinned === 1,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToVersion(row: ArtifactVersionRow): ArtifactVersionRecord {
  return {
    id: row.id,
    artifactId: row.artifact_id,
    ownerScope: row.owner_scope,
    version: row.version,
    authorKind: row.author_kind,
    changeSummary: row.change_summary,
    ...(row.content_text !== null ? { contentText: row.content_text } : {}),
    ...(row.structured_data_json ? { structuredData: JSON.parse(row.structured_data_json) } : {}),
    sourceRefs: JSON.parse(row.source_refs_json) as ArtifactSourceRef[],
    verificationStatus: row.verification_status,
    ...(row.locked_by_job_id ? { lockedByJobId: row.locked_by_job_id } : {}),
    createdAt: row.created_at,
  };
}

export class SqliteArtifactRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getIntegrationDbHandle(db);
  }

  listTemplates(actor: AuthenticatedActor, artifactType?: ArtifactType): ArtifactTemplateRecord[] {
    const builtins = listAllBuiltinArtifactTemplates().filter(
      (t) => !artifactType || t.artifactType === artifactType
    );
    const rows = this.db
      .prepare(
        `SELECT * FROM artifact_templates
         WHERE owner_scope = ? ${artifactType ? "AND artifact_type = ?" : ""}
         ORDER BY updated_at DESC`
      )
      .all(...(artifactType ? [actor.ownerScope, artifactType] : [actor.ownerScope])) as Array<{
      id: string;
      owner_scope: string;
      artifact_type: ArtifactTemplateRecord["artifactType"];
      name: string;
      category: string;
      description: string;
      structure_outline_json: string;
      system_guidance: string;
      default_content_json: string;
      created_at: string;
      updated_at: string;
    }>;

    const custom: ArtifactTemplateRecord[] = rows.map((r) => ({
      id: r.id,
      ownerScope: r.owner_scope,
      isBuiltin: false,
      artifactType: r.artifact_type,
      name: r.name,
      category: r.category,
      description: r.description,
      structureOutline: JSON.parse(r.structure_outline_json),
      systemGuidance: r.system_guidance,
      defaultContent: JSON.parse(r.default_content_json),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
    return [...custom, ...builtins];
  }

  listArtifacts(
    actor: AuthenticatedActor,
    filters?: {
      projectId?: string;
      workspaceId?: string;
      artifactType?: ArtifactType;
      status?: ArtifactStatus;
      favoriteOnly?: boolean;
      search?: string;
      includeArchived?: boolean;
    }
  ): ArtifactRecord[] {
    const clauses = ["owner_scope = ?"];
    const args: Array<string> = [actor.ownerScope];

    if (filters?.status) {
      clauses.push("status = ?");
      args.push(filters.status);
    } else if (!filters?.includeArchived) {
      clauses.push("status != 'ARCHIVED'");
    }
    if (filters?.projectId) {
      clauses.push("project_id = ?");
      args.push(filters.projectId);
    }
    if (filters?.workspaceId) {
      clauses.push("workspace_id = ?");
      args.push(filters.workspaceId);
    }
    if (filters?.artifactType) {
      clauses.push("artifact_type = ?");
      args.push(filters.artifactType);
    }
    if (filters?.favoriteOnly) {
      clauses.push("favorite = 1");
    }
    if (filters?.search?.trim()) {
      clauses.push("(name LIKE ? OR description LIKE ? OR COALESCE(content_text, '') LIKE ?)");
      const pat = `%${filters.search.trim()}%`;
      args.push(pat, pat, pat);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM artifacts WHERE ${clauses.join(" AND ")}
         ORDER BY pinned DESC, favorite DESC, updated_at DESC LIMIT 200`
      )
      .all(...args) as unknown as ArtifactRow[];
    return rows.map(rowToArtifact);
  }

  getArtifact(
    actor: AuthenticatedActor,
    artifactId: string,
    projectIdGuard?: string
  ): ArtifactRecord | null {
    const row = this.db
      .prepare("SELECT * FROM artifacts WHERE owner_scope = ? AND id = ?")
      .get(actor.ownerScope, artifactId) as unknown as ArtifactRow | undefined;
    if (!row) return null;
    if (projectIdGuard && row.project_id && row.project_id !== projectIdGuard) {
      throw new ResearchError("Cross-project artifact access denied", "unauthorized", { statusCode: 403 });
    }
    return rowToArtifact(row);
  }

  requireArtifact(
    actor: AuthenticatedActor,
    artifactId: string,
    projectIdGuard?: string
  ): ArtifactRecord {
    const art = this.getArtifact(actor, artifactId, projectIdGuard);
    if (!art) {
      throw new ResearchError("Artifact not found", "invalid_request", { statusCode: 404 });
    }
    return art;
  }

  createArtifact(
    actor: AuthenticatedActor,
    input: {
      workspaceId?: string;
      projectId?: string;
      folderId?: string;
      conversationId?: string;
      researchId?: string;
      agentExecutionId?: string;
      workflowExecutionId?: string;
      name: string;
      description?: string;
      artifactType: ArtifactType;
      contentFormat?: ArtifactRecord["contentFormat"];
      contentText?: string;
      structuredData?: unknown;
      creationMethod?: ArtifactCreationMethod;
      generationModel?: string;
      generationProvider?: string;
      sourceRefs?: ArtifactSourceRef[];
      verificationStatus?: ArtifactVerificationStatus;
      tags?: string[];
      authorKind?: ArtifactVersionRecord["authorKind"];
      changeSummary?: string;
      status?: ArtifactStatus;
    }
  ): ArtifactRecord {
    const id = `art_${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const contentFormat = input.contentFormat ?? defaultFormatForType(input.artifactType);
    const sourceRefs = input.sourceRefs ?? [];
    const verificationStatus: ArtifactVerificationStatus =
      input.verificationStatus ??
      (input.researchId
        ? "GROUNDED_RESEARCH"
        : input.artifactType === "DATASET" || input.artifactType === "CHART"
          ? "DETERMINISTIC_COMPUTED"
          : "UNVERIFIED");

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO artifacts (
            id, owner_scope, owner_actor_id, workspace_id, project_id, folder_id,
            conversation_id, research_id, agent_execution_id, workflow_execution_id,
            name, description, artifact_type, content_format, content_text, structured_data_json,
            current_version, creation_method, generation_model, generation_provider,
            source_refs_json, verification_status, tags_json, favorite, pinned, status,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)`
        )
        .run(
          id,
          actor.ownerScope,
          actor.actorId,
          input.workspaceId ?? null,
          input.projectId ?? null,
          input.folderId ?? null,
          input.conversationId ?? null,
          input.researchId ?? null,
          input.agentExecutionId ?? null,
          input.workflowExecutionId ?? null,
          input.name,
          input.description ?? "",
          input.artifactType,
          contentFormat,
          input.contentText ?? null,
          input.structuredData !== undefined ? JSON.stringify(input.structuredData) : null,
          input.creationMethod ?? "blank",
          input.generationModel ?? null,
          input.generationProvider ?? null,
          JSON.stringify(sourceRefs),
          verificationStatus,
          JSON.stringify(input.tags ?? []),
          input.status ?? "ACTIVE",
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO artifact_versions (
            id, artifact_id, owner_scope, version, author_kind, change_summary,
            content_text, structured_data_json, source_refs_json, verification_status, created_at
          ) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `aver_${randomUUID().slice(0, 12)}`,
          id,
          actor.ownerScope,
          input.authorKind ?? "user",
          input.changeSummary ?? "Initial version",
          input.contentText ?? null,
          input.structuredData !== undefined ? JSON.stringify(input.structuredData) : null,
          JSON.stringify(sourceRefs),
          verificationStatus,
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

    getApplicationEventBus().emit({
      eventType: "artifact.created",
      resourceId: id,
      actorScope: actor.ownerScope,
      payload: { artifactType: input.artifactType, projectId: input.projectId },
    });

    return this.requireArtifact(actor, id);
  }

  updateArtifact(
    actor: AuthenticatedActor,
    artifactId: string,
    patch: {
      name?: string;
      description?: string;
      folderId?: string | null;
      projectId?: string | null;
      contentText?: string;
      structuredData?: unknown;
      changeSummary?: string;
      authorKind?: ArtifactVersionRecord["authorKind"];
      sourceRefs?: ArtifactSourceRef[];
      verificationStatus?: ArtifactVerificationStatus;
      tags?: string[];
      favorite?: boolean;
      pinned?: boolean;
      status?: ArtifactStatus;
    }
  ): ArtifactRecord {
    const existing = this.requireArtifact(actor, artifactId);
    const activeLock = this.db
      .prepare(
        `SELECT locked_by_job_id FROM artifact_versions
         WHERE artifact_id = ? AND version = ? AND locked_by_job_id IS NOT NULL`
      )
      .get(artifactId, existing.currentVersion) as { locked_by_job_id: string } | undefined;

    const contentChanged =
      patch.contentText !== undefined || patch.structuredData !== undefined;

    if (contentChanged && activeLock?.locked_by_job_id) {
      throw new ResearchError(
        `Current version v${existing.currentVersion} is locked by active job ${activeLock.locked_by_job_id}`,
        "invalid_request",
        { statusCode: 409 }
      );
    }

    const now = new Date().toISOString();
    const nextVersion = contentChanged ? existing.currentVersion + 1 : existing.currentVersion;
    const nextText = patch.contentText !== undefined ? patch.contentText : existing.contentText ?? null;
    const nextStructured =
      patch.structuredData !== undefined ? patch.structuredData : existing.structuredData;
    const nextSourceRefs = patch.sourceRefs ?? existing.sourceRefs;

    // A user/edited report MUST NOT inherit GROUNDED_RESEARCH status silently!
    let nextVerification = patch.verificationStatus ?? existing.verificationStatus;
    if (contentChanged && !patch.verificationStatus && existing.verificationStatus === "GROUNDED_RESEARCH") {
      nextVerification = "EDITED_NEEDS_REVIEW";
    }

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `UPDATE artifacts
           SET name = ?, description = ?, folder_id = ?, project_id = ?,
               content_text = ?, structured_data_json = ?, current_version = ?,
               source_refs_json = ?, verification_status = ?, tags_json = ?,
               favorite = ?, pinned = ?, status = ?, updated_at = ?
           WHERE owner_scope = ? AND id = ?`
        )
        .run(
          patch.name ?? existing.name,
          patch.description ?? existing.description,
          patch.folderId !== undefined ? patch.folderId : existing.folderId ?? null,
          patch.projectId !== undefined ? patch.projectId : existing.projectId ?? null,
          nextText,
          nextStructured !== undefined ? JSON.stringify(nextStructured) : null,
          nextVersion,
          JSON.stringify(nextSourceRefs),
          nextVerification,
          JSON.stringify(patch.tags ?? existing.tags),
          (patch.favorite !== undefined ? patch.favorite : existing.favorite) ? 1 : 0,
          (patch.pinned !== undefined ? patch.pinned : existing.pinned) ? 1 : 0,
          patch.status ?? existing.status,
          now,
          actor.ownerScope,
          artifactId
        );

      if (contentChanged) {
        this.db
          .prepare(
            `INSERT INTO artifact_versions (
              id, artifact_id, owner_scope, version, author_kind, change_summary,
              content_text, structured_data_json, source_refs_json, verification_status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `aver_${randomUUID().slice(0, 12)}`,
            artifactId,
            actor.ownerScope,
            nextVersion,
            patch.authorKind ?? "user",
            patch.changeSummary ?? `Saved v${nextVersion}`,
            nextText,
            nextStructured !== undefined ? JSON.stringify(nextStructured) : null,
            JSON.stringify(nextSourceRefs),
            nextVerification,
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

    return this.requireArtifact(actor, artifactId);
  }

  listVersions(actor: AuthenticatedActor, artifactId: string): ArtifactVersionRecord[] {
    this.requireArtifact(actor, artifactId);
    const rows = this.db
      .prepare(
        "SELECT * FROM artifact_versions WHERE owner_scope = ? AND artifact_id = ? ORDER BY version DESC"
      )
      .all(actor.ownerScope, artifactId) as unknown as ArtifactVersionRow[];
    return rows.map(rowToVersion);
  }

  getVersion(actor: AuthenticatedActor, artifactId: string, version: number): ArtifactVersionRecord | null {
    this.requireArtifact(actor, artifactId);
    const row = this.db
      .prepare(
        "SELECT * FROM artifact_versions WHERE owner_scope = ? AND artifact_id = ? AND version = ?"
      )
      .get(actor.ownerScope, artifactId, version) as unknown as ArtifactVersionRow | undefined;
    return row ? rowToVersion(row) : null;
  }

  restoreVersion(actor: AuthenticatedActor, artifactId: string, version: number): ArtifactRecord {
    const target = this.getVersion(actor, artifactId, version);
    if (!target) {
      throw new ResearchError(`Artifact version v${version} not found`, "invalid_request", { statusCode: 404 });
    }
    return this.updateArtifact(actor, artifactId, {
      contentText: target.contentText ?? "",
      structuredData: target.structuredData,
      sourceRefs: target.sourceRefs,
      verificationStatus: target.verificationStatus,
      authorKind: "user",
      changeSummary: `Restored from v${version}`,
    });
  }

  duplicateArtifact(actor: AuthenticatedActor, artifactId: string, nameOverride?: string): ArtifactRecord {
    const src = this.requireArtifact(actor, artifactId);
    return this.createArtifact(actor, {
      workspaceId: src.workspaceId,
      projectId: src.projectId,
      folderId: src.folderId,
      conversationId: src.conversationId,
      researchId: src.researchId,
      name: nameOverride ?? `${src.name} (Copy)`,
      description: src.description,
      artifactType: src.artifactType,
      contentFormat: src.contentFormat,
      contentText: src.contentText,
      structuredData: src.structuredData,
      creationMethod: src.creationMethod,
      generationModel: src.generationModel,
      generationProvider: src.generationProvider,
      sourceRefs: src.sourceRefs,
      verificationStatus: src.verificationStatus,
      tags: src.tags,
      changeSummary: `Duplicated from ${src.id} v${src.currentVersion}`,
    });
  }

  diffVersions(
    actor: AuthenticatedActor,
    artifactId: string,
    fromVersion: number,
    toVersion: number
  ): { fromVersion: number; toVersion: number; addedLines: string[]; removedLines: string[]; unchangedCount: number } {
    const a = this.getVersion(actor, artifactId, fromVersion);
    const b = this.getVersion(actor, artifactId, toVersion);
    if (!a || !b) {
      throw new ResearchError("Requested artifact versions not found", "invalid_request", { statusCode: 404 });
    }
    const textA = (a.contentText ?? JSON.stringify(a.structuredData ?? {}, null, 2)).split(/\r?\n/);
    const textB = (b.contentText ?? JSON.stringify(b.structuredData ?? {}, null, 2)).split(/\r?\n/);
    const setA = new Set(textA);
    const setB = new Set(textB);
    return {
      fromVersion,
      toVersion,
      addedLines: textB.filter((line) => !setA.has(line)),
      removedLines: textA.filter((line) => !setB.has(line)),
      unchangedCount: textB.filter((line) => setA.has(line)).length,
    };
  }

  writeExportFile(artifactId: string, ext: string, buffer: Buffer): string {
    const dir = resolveArtifactStorageDir();
    fs.mkdirSync(dir, { recursive: true });
    const fileName = `${artifactId}_${Date.now()}.${ext.replace(/[^a-z0-9]/gi, "")}`;
    const fullPath = path.join(dir, fileName);
    fs.writeFileSync(fullPath, buffer);
    return fileName;
  }

  deleteArtifact(actor: AuthenticatedActor, artifactId: string): boolean {
    const existing = this.getArtifact(actor, artifactId);
    if (!existing) return false;
    const info = this.db
      .prepare("DELETE FROM artifacts WHERE owner_scope = ? AND id = ?")
      .run(actor.ownerScope, artifactId);
    return Number(info.changes ?? 0) > 0;
  }
}
