import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  CollectionItemType,
  ProjectCollectionItemRecord,
  ProjectCollectionRecord,
  ProjectFileRefRecord,
  ProjectFolderRecord,
  ProjectNoteRecord,
  ProjectSavedSourceRecord,
} from "../../core/projects";
import { ResearchError } from "../errors";
import { SqliteAttachmentRepository } from "../attachments/repository";
import { getResearchRepository } from "../run/store";
import { extractDomain, normalizeUrl } from "../search/normalization";
import { validateOutboundUrl } from "../fetch/url-security";
import { SqliteProjectRepository } from "./repository";
import { recordProjectActivity } from "./activity";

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

function safeParseArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapFolder(row: Record<string, unknown>): ProjectFolderRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ownerScope: String(row.owner_scope),
    ...(row.parent_folder_id ? { parentFolderId: String(row.parent_folder_id) } : {}),
    name: String(row.name),
    sortOrder: Number(row.sort_order ?? 0),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapNote(row: Record<string, unknown>): ProjectNoteRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ownerScope: String(row.owner_scope),
    ...(row.folder_id ? { folderId: String(row.folder_id) } : {}),
    title: String(row.title),
    contentMarkdown: String(row.content_markdown ?? ""),
    tags: safeParseArray(row.tags_json),
    pinned: Boolean(row.pinned),
    favorite: Boolean(row.favorite),
    ...(row.linked_source_id ? { linkedSourceId: String(row.linked_source_id) } : {}),
    ...(row.linked_research_id ? { linkedResearchId: String(row.linked_research_id) } : {}),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapSource(row: Record<string, unknown>): ProjectSavedSourceRecord {
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ownerScope: String(row.owner_scope),
    ...(row.folder_id ? { folderId: String(row.folder_id) } : {}),
    ...(row.research_id ? { researchId: String(row.research_id) } : {}),
    ...(row.conversation_id ? { conversationId: String(row.conversation_id) } : {}),
    url: String(row.url),
    canonicalUrl: String(row.canonical_url),
    title: String(row.title),
    description: String(row.description ?? ""),
    sourceType: String(row.source_type ?? "manual"),
    domain: String(row.domain ?? ""),
    ...(row.author ? { author: String(row.author) } : {}),
    ...(row.published_at ? { publishedAt: String(row.published_at) } : {}),
    retrievalStatus: String(row.retrieval_status ?? "unverified_manual") as ProjectSavedSourceRecord["retrievalStatus"],
    ...(row.annotation ? { annotation: String(row.annotation) } : {}),
    tags: safeParseArray(row.tags_json),
    bookmarked: Boolean(row.bookmarked),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteProjectResourceRepository {
  private readonly db: DatabaseSync;
  private readonly projects: SqliteProjectRepository;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
    this.projects = new SqliteProjectRepository(this.db);
  }

  private assertFolderOwned(projectId: string, ownerScope: string, folderId?: string | null): void {
    if (!folderId) return;
    const row = this.db
      .prepare(
        "SELECT id FROM project_folders WHERE id = ? AND project_id = ? AND owner_scope = ? LIMIT 1"
      )
      .get(folderId, projectId, ownerScope);
    if (!row) {
      throw new ResearchError("Folder does not belong to this project", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
  }

  // ── Folders (with DFS cycle detection) ───────────────────────

  listFolders(actor: AuthenticatedActor, projectId: string): ProjectFolderRecord[] {
    this.projects.requireProject(actor, projectId);
    const rows = this.db
      .prepare(
        `SELECT * FROM project_folders
         WHERE project_id = ? AND owner_scope = ?
         ORDER BY sort_order ASC, name ASC`
      )
      .all(projectId, actor.ownerScope) as Array<Record<string, unknown>>;
    return rows.map(mapFolder);
  }

  createFolder(
    actor: AuthenticatedActor,
    projectId: string,
    input: { name: string; parentFolderId?: string | null; sortOrder?: number }
  ): ProjectFolderRecord {
    this.projects.requireProject(actor, projectId);
    this.assertFolderOwned(projectId, actor.ownerScope, input.parentFolderId);

    const id = `fld_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO project_folders (id, project_id, owner_scope, parent_folder_id, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        projectId,
        actor.ownerScope,
        input.parentFolderId ?? null,
        input.name.trim().slice(0, 120),
        input.sortOrder ?? 0,
        now,
        now
      );

    return this.listFolders(actor, projectId).find((f) => f.id === id)!;
  }

  updateFolder(
    actor: AuthenticatedActor,
    projectId: string,
    folderId: string,
    patch: { name?: string; parentFolderId?: string | null; sortOrder?: number }
  ): ProjectFolderRecord {
    this.projects.requireProject(actor, projectId);
    const folders = this.listFolders(actor, projectId);
    const existing = folders.find((f) => f.id === folderId);
    if (!existing) {
      throw new ResearchError("Folder not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    let nextParent =
      patch.parentFolderId === undefined ? existing.parentFolderId ?? null : patch.parentFolderId;
    if (nextParent === folderId) {
      throw new ResearchError("A folder cannot be its own parent", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
    if (nextParent) {
      this.assertFolderOwned(projectId, actor.ownerScope, nextParent);
      // Walk ancestors from nextParent to root; reject if folderId is reached (cycle!)
      const parentById = new Map(folders.map((f) => [f.id, f.parentFolderId]));
      let cursor: string | undefined = nextParent;
      const visited = new Set<string>();
      while (cursor) {
        if (cursor === folderId) {
          throw new ResearchError("Cyclic folder parent relationship rejected", "invalid_request", {
            statusCode: 400,
            retryable: false,
          });
        }
        if (visited.has(cursor)) break;
        visited.add(cursor);
        cursor = parentById.get(cursor);
      }
    } else {
      nextParent = null;
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE project_folders
         SET name = ?, parent_folder_id = ?, sort_order = ?, updated_at = ?
         WHERE id = ? AND project_id = ? AND owner_scope = ?`
      )
      .run(
        (patch.name ?? existing.name).trim().slice(0, 120),
        nextParent,
        patch.sortOrder ?? existing.sortOrder,
        now,
        folderId,
        projectId,
        actor.ownerScope
      );

    return this.listFolders(actor, projectId).find((f) => f.id === folderId)!;
  }

  deleteFolder(actor: AuthenticatedActor, projectId: string, folderId: string): boolean {
    this.projects.requireProject(actor, projectId);
    const res = this.db
      .prepare("DELETE FROM project_folders WHERE id = ? AND project_id = ? AND owner_scope = ?")
      .run(folderId, projectId, actor.ownerScope);
    return Number(res.changes) > 0;
  }

  // ── Files (referencing Phase 2 stored attachments) ──────────

  listProjectFiles(
    actor: AuthenticatedActor,
    projectId: string,
    options?: { folderId?: string; modality?: string; search?: string }
  ): ProjectFileRefRecord[] {
    this.projects.requireProject(actor, projectId);
    const clauses = ["pf.project_id = ?", "pf.owner_scope = ?"];
    const params: Array<string> = [projectId, actor.ownerScope];

    if (options?.folderId) {
      clauses.push("pf.folder_id = ?");
      params.push(options.folderId);
    }
    if (options?.modality) {
      clauses.push("ca.modality = ?");
      params.push(options.modality);
    }
    if (options?.search?.trim()) {
      clauses.push("(LOWER(pf.display_name) LIKE ? OR LOWER(ca.file_name) LIKE ?)");
      const q = `%${options.search.trim().toLowerCase()}%`;
      params.push(q, q);
    }

    const rows = this.db
      .prepare(
        `SELECT pf.*, ca.mime_type, ca.extension, ca.size_bytes, ca.modality, ca.processing_state
         FROM project_files pf
         INNER JOIN conversation_attachments ca ON ca.id = pf.attachment_id
         WHERE ${clauses.join(" AND ")}
         ORDER BY pf.updated_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      ownerScope: String(row.owner_scope),
      attachmentId: String(row.attachment_id),
      ...(row.folder_id ? { folderId: String(row.folder_id) } : {}),
      displayName: String(row.display_name),
      mimeType: String(row.mime_type),
      extension: String(row.extension),
      sizeBytes: Number(row.size_bytes ?? 0),
      modality: String(row.modality),
      processingState: String(row.processing_state),
      tags: safeParseArray(row.tags_json),
      addedAt: String(row.added_at),
      updatedAt: String(row.updated_at),
    }));
  }

  attachFileToProject(
    actor: AuthenticatedActor,
    projectId: string,
    input: {
      attachmentId: string;
      folderId?: string | null;
      displayName?: string;
      tags?: string[];
    }
  ): ProjectFileRefRecord {
    const project = this.projects.requireProject(actor, projectId);
    this.assertFolderOwned(projectId, actor.ownerScope, input.folderId);

    const attRepo = new SqliteAttachmentRepository(this.db);
    const att = attRepo.getAttachment(actor, input.attachmentId);
    if (!att) {
      throw new ResearchError("Attachment not found or unauthorized", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const existing = this.db
      .prepare(
        "SELECT id FROM project_files WHERE project_id = ? AND attachment_id = ? LIMIT 1"
      )
      .get(projectId, input.attachmentId) as { id?: string } | undefined;

    const now = new Date().toISOString();
    if (existing?.id) {
      this.db
        .prepare(
          "UPDATE project_files SET folder_id = ?, display_name = ?, tags_json = ?, updated_at = ? WHERE id = ?"
        )
        .run(
          input.folderId ?? null,
          (input.displayName ?? att.fileName).slice(0, 200),
          JSON.stringify(input.tags ?? []),
          now,
          existing.id
        );
      return this.listProjectFiles(actor, projectId).find((f) => f.id === existing.id)!;
    }

    const id = `pfile_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    this.db
      .prepare(
        `INSERT INTO project_files (id, project_id, owner_scope, attachment_id, folder_id, display_name, tags_json, added_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        projectId,
        actor.ownerScope,
        input.attachmentId,
        input.folderId ?? null,
        (input.displayName ?? att.fileName).slice(0, 200),
        JSON.stringify(input.tags ?? []),
        now,
        now
      );

    recordProjectActivity(this.db, {
      ownerScope: actor.ownerScope,
      workspaceId: project.workspaceId,
      projectId,
      resourceType: "file",
      resourceId: input.attachmentId,
      actionType: "file_uploaded",
      summary: `Attached file "${(input.displayName ?? att.fileName).slice(0, 80)}"`,
    });

    return this.listProjectFiles(actor, projectId).find((f) => f.id === id)!;
  }

  updateProjectFileRef(
    actor: AuthenticatedActor,
    projectId: string,
    fileRefId: string,
    patch: { folderId?: string | null; displayName?: string; tags?: string[] }
  ): ProjectFileRefRecord | null {
    this.projects.requireProject(actor, projectId);
    const existing = this.listProjectFiles(actor, projectId).find(
      (f) => f.id === fileRefId || f.attachmentId === fileRefId
    );
    if (!existing) return null;

    if (patch.folderId !== undefined) {
      this.assertFolderOwned(projectId, actor.ownerScope, patch.folderId);
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE project_files
         SET folder_id = ?, display_name = ?, tags_json = ?, updated_at = ?
         WHERE id = ? AND project_id = ? AND owner_scope = ?`
      )
      .run(
        patch.folderId === undefined ? existing.folderId ?? null : patch.folderId,
        (patch.displayName ?? existing.displayName).slice(0, 200),
        JSON.stringify(patch.tags ?? existing.tags),
        now,
        existing.id,
        projectId,
        actor.ownerScope
      );

    return this.listProjectFiles(actor, projectId).find((f) => f.id === existing.id) ?? null;
  }

  removeProjectFileRef(
    actor: AuthenticatedActor,
    projectId: string,
    fileRefId: string,
    deleteAttachmentIfUnreferenced: boolean = false
  ): { removed: boolean; deletedAttachment: boolean } {
    const project = this.projects.requireProject(actor, projectId);
    const existing = this.listProjectFiles(actor, projectId).find(
      (f) => f.id === fileRefId || f.attachmentId === fileRefId
    );
    if (!existing) return { removed: false, deletedAttachment: false };

    const res = this.db
      .prepare("DELETE FROM project_files WHERE id = ? AND project_id = ? AND owner_scope = ?")
      .run(existing.id, projectId, actor.ownerScope);

    let deletedAttachment = false;
    if (Number(res.changes) > 0 && deleteAttachmentIfUnreferenced) {
      // Only delete underlying attachment if no other project or conversation message references it
      const otherProjectRefs = Number(
        (
          this.db
            .prepare("SELECT COUNT(*) AS cnt FROM project_files WHERE attachment_id = ?")
            .get(existing.attachmentId) as { cnt?: number } | undefined
        )?.cnt ?? 0
      );
      const convAtt = this.db
        .prepare("SELECT conversation_id FROM conversation_attachments WHERE id = ?")
        .get(existing.attachmentId) as { conversation_id?: string | null } | undefined;

      if (otherProjectRefs === 0 && !convAtt?.conversation_id) {
        deletedAttachment = new SqliteAttachmentRepository(this.db).deleteAttachment(
          actor,
          existing.attachmentId
        );
      }
    }

    if (Number(res.changes) > 0) {
      recordProjectActivity(this.db, {
        ownerScope: actor.ownerScope,
        workspaceId: project.workspaceId,
        projectId,
        resourceType: "file",
        resourceId: existing.attachmentId,
        actionType: "file_removed",
        summary: `Removed file reference "${existing.displayName.slice(0, 80)}"`,
      });
    }

    return { removed: Number(res.changes) > 0, deletedAttachment };
  }

  // ── Notes ────────────────────────────────────────────────────

  listNotes(
    actor: AuthenticatedActor,
    projectId: string,
    options?: { folderId?: string; search?: string }
  ): ProjectNoteRecord[] {
    this.projects.requireProject(actor, projectId);
    const clauses = ["project_id = ?", "owner_scope = ?"];
    const params: string[] = [projectId, actor.ownerScope];

    if (options?.folderId) {
      clauses.push("folder_id = ?");
      params.push(options.folderId);
    }
    if (options?.search?.trim()) {
      clauses.push("(LOWER(title) LIKE ? OR LOWER(content_markdown) LIKE ?)");
      const q = `%${options.search.trim().toLowerCase()}%`;
      params.push(q, q);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM project_notes WHERE ${clauses.join(" AND ")}
         ORDER BY pinned DESC, favorite DESC, updated_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapNote);
  }

  createNote(
    actor: AuthenticatedActor,
    projectId: string,
    input: {
      title: string;
      contentMarkdown?: string;
      folderId?: string | null;
      tags?: string[];
      pinned?: boolean;
      favorite?: boolean;
      linkedSourceId?: string;
      linkedResearchId?: string;
    }
  ): ProjectNoteRecord {
    const project = this.projects.requireProject(actor, projectId);
    this.assertFolderOwned(projectId, actor.ownerScope, input.folderId);

    const id = `note_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO project_notes (
          id, project_id, owner_scope, folder_id, title, content_markdown,
          tags_json, pinned, favorite, linked_source_id, linked_research_id,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        projectId,
        actor.ownerScope,
        input.folderId ?? null,
        input.title.trim().slice(0, 200),
        input.contentMarkdown ?? "",
        JSON.stringify(input.tags ?? []),
        input.pinned ? 1 : 0,
        input.favorite ? 1 : 0,
        input.linkedSourceId ?? null,
        input.linkedResearchId ?? null,
        now,
        now
      );

    recordProjectActivity(this.db, {
      ownerScope: actor.ownerScope,
      workspaceId: project.workspaceId,
      projectId,
      resourceType: "note",
      resourceId: id,
      actionType: "note_created",
      summary: `Created note "${input.title.trim().slice(0, 80)}"`,
    });

    return this.listNotes(actor, projectId).find((n) => n.id === id)!;
  }

  updateNote(
    actor: AuthenticatedActor,
    projectId: string,
    noteId: string,
    patch: {
      title?: string;
      contentMarkdown?: string;
      folderId?: string | null;
      tags?: string[];
      pinned?: boolean;
      favorite?: boolean;
      linkedSourceId?: string | null;
      linkedResearchId?: string | null;
    }
  ): ProjectNoteRecord | null {
    this.projects.requireProject(actor, projectId);
    const existing = this.listNotes(actor, projectId).find((n) => n.id === noteId);
    if (!existing) return null;

    if (patch.folderId !== undefined) {
      this.assertFolderOwned(projectId, actor.ownerScope, patch.folderId);
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE project_notes
         SET folder_id = ?, title = ?, content_markdown = ?, tags_json = ?,
             pinned = ?, favorite = ?, linked_source_id = ?, linked_research_id = ?, updated_at = ?
         WHERE id = ? AND project_id = ? AND owner_scope = ?`
      )
      .run(
        patch.folderId === undefined ? existing.folderId ?? null : patch.folderId,
        (patch.title ?? existing.title).trim().slice(0, 200),
        patch.contentMarkdown ?? existing.contentMarkdown,
        JSON.stringify(patch.tags ?? existing.tags),
        (patch.pinned ?? existing.pinned) ? 1 : 0,
        (patch.favorite ?? existing.favorite) ? 1 : 0,
        patch.linkedSourceId === undefined ? existing.linkedSourceId ?? null : patch.linkedSourceId,
        patch.linkedResearchId === undefined
          ? existing.linkedResearchId ?? null
          : patch.linkedResearchId,
        now,
        noteId,
        projectId,
        actor.ownerScope
      );

    return this.listNotes(actor, projectId).find((n) => n.id === noteId) ?? null;
  }

  duplicateNote(actor: AuthenticatedActor, projectId: string, noteId: string): ProjectNoteRecord | null {
    const existing = this.listNotes(actor, projectId).find((n) => n.id === noteId);
    if (!existing) return null;
    return this.createNote(actor, projectId, {
      title: `${existing.title} (Copy)`,
      contentMarkdown: existing.contentMarkdown,
      folderId: existing.folderId,
      tags: existing.tags,
      linkedSourceId: existing.linkedSourceId,
      linkedResearchId: existing.linkedResearchId,
    });
  }

  deleteNote(actor: AuthenticatedActor, projectId: string, noteId: string): boolean {
    this.projects.requireProject(actor, projectId);
    const res = this.db
      .prepare("DELETE FROM project_notes WHERE id = ? AND project_id = ? AND owner_scope = ?")
      .run(noteId, projectId, actor.ownerScope);
    return Number(res.changes) > 0;
  }

  // ── Saved Source Library ─────────────────────────────────────

  listSavedSources(
    actor: AuthenticatedActor,
    projectId: string,
    options?: { folderId?: string; sourceType?: string; search?: string }
  ): ProjectSavedSourceRecord[] {
    this.projects.requireProject(actor, projectId);
    const clauses = ["project_id = ?", "owner_scope = ?"];
    const params: string[] = [projectId, actor.ownerScope];

    if (options?.folderId) {
      clauses.push("folder_id = ?");
      params.push(options.folderId);
    }
    if (options?.sourceType) {
      clauses.push("source_type = ?");
      params.push(options.sourceType);
    }
    if (options?.search?.trim()) {
      clauses.push(
        "(LOWER(title) LIKE ? OR LOWER(url) LIKE ? OR LOWER(annotation) LIKE ? OR LOWER(domain) LIKE ?)"
      );
      const q = `%${options.search.trim().toLowerCase()}%`;
      params.push(q, q, q, q);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM project_sources WHERE ${clauses.join(" AND ")}
         ORDER BY bookmarked DESC, updated_at DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;

    return rows.map(mapSource);
  }

  async saveSource(
    actor: AuthenticatedActor,
    projectId: string,
    input: {
      url: string;
      title?: string;
      description?: string;
      sourceType?: string;
      folderId?: string | null;
      researchId?: string;
      conversationId?: string;
      author?: string;
      publishedAt?: string;
      annotation?: string;
      tags?: string[];
      bookmarked?: boolean;
      skipDnsResolution?: boolean;
    }
  ): Promise<ProjectSavedSourceRecord> {
    const project = this.projects.requireProject(actor, projectId);
    this.assertFolderOwned(projectId, actor.ownerScope, input.folderId);

    // SSRF & scheme check for outbound URLs
    const validated = await validateOutboundUrl(input.url, {
      skipDnsResolution: input.skipDnsResolution ?? true,
    });
    const canonical = normalizeUrl(validated.normalizedUrl) || validated.normalizedUrl;
    const domain = extractDomain(canonical) || validated.hostname;

    let retrievalStatus: ProjectSavedSourceRecord["retrievalStatus"] = "unverified_manual";
    if (input.researchId) {
      const runRow = this.db
        .prepare("SELECT id FROM research_runs WHERE id = ? AND session_id = ? LIMIT 1")
        .get(input.researchId, actor.ownerScope);
      if (!runRow) {
        throw new ResearchError("Referenced research run not found or unauthorized", "unauthorized", {
          statusCode: 403,
          retryable: false,
        });
      }
      const existingSource = this.db
        .prepare(
          "SELECT crawl_status FROM sources WHERE research_id = ? AND canonical_url = ? LIMIT 1"
        )
        .get(input.researchId, canonical) as { crawl_status?: string } | undefined;
      if (existingSource?.crawl_status === "success") {
        retrievalStatus = "verified";
      }
    }

    const id = `psrc_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO project_sources (
          id, project_id, owner_scope, folder_id, research_id, conversation_id,
          url, canonical_url, title, description, source_type, domain, author, published_at,
          retrieval_status, annotation, tags_json, bookmarked, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, canonical_url) DO UPDATE SET
          title = excluded.title,
          description = COALESCE(NULLIF(excluded.description, ''), project_sources.description),
          annotation = COALESCE(excluded.annotation, project_sources.annotation),
          tags_json = excluded.tags_json,
          bookmarked = excluded.bookmarked,
          updated_at = excluded.updated_at`
      )
      .run(
        id,
        projectId,
        actor.ownerScope,
        input.folderId ?? null,
        input.researchId ?? null,
        input.conversationId ?? null,
        validated.normalizedUrl,
        canonical,
        (input.title?.trim() || domain || validated.normalizedUrl).slice(0, 300),
        (input.description ?? "").trim().slice(0, 2000),
        input.sourceType ?? "manual",
        domain,
        input.author ?? null,
        input.publishedAt ?? null,
        retrievalStatus,
        input.annotation ?? null,
        JSON.stringify(input.tags ?? []),
        input.bookmarked !== false ? 1 : 0,
        now,
        now
      );

    recordProjectActivity(this.db, {
      ownerScope: actor.ownerScope,
      workspaceId: project.workspaceId,
      projectId,
      resourceType: "source",
      resourceId: canonical,
      actionType: "source_saved",
      summary: `Saved source "${(input.title?.trim() || domain).slice(0, 80)}"`,
    });

    return this.listSavedSources(actor, projectId).find((s) => s.canonicalUrl === canonical)!;
  }

  updateSavedSource(
    actor: AuthenticatedActor,
    projectId: string,
    sourceId: string,
    patch: {
      title?: string;
      description?: string;
      folderId?: string | null;
      annotation?: string;
      tags?: string[];
      bookmarked?: boolean;
    }
  ): ProjectSavedSourceRecord | null {
    this.projects.requireProject(actor, projectId);
    const existing = this.listSavedSources(actor, projectId).find((s) => s.id === sourceId);
    if (!existing) return null;

    if (patch.folderId !== undefined) {
      this.assertFolderOwned(projectId, actor.ownerScope, patch.folderId);
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE project_sources
         SET folder_id = ?, title = ?, description = ?, annotation = ?, tags_json = ?, bookmarked = ?, updated_at = ?
         WHERE id = ? AND project_id = ? AND owner_scope = ?`
      )
      .run(
        patch.folderId === undefined ? existing.folderId ?? null : patch.folderId,
        (patch.title ?? existing.title).trim().slice(0, 300),
        (patch.description ?? existing.description).trim().slice(0, 2000),
        patch.annotation === undefined ? existing.annotation ?? null : patch.annotation,
        JSON.stringify(patch.tags ?? existing.tags),
        (patch.bookmarked ?? existing.bookmarked) ? 1 : 0,
        now,
        sourceId,
        projectId,
        actor.ownerScope
      );

    return this.listSavedSources(actor, projectId).find((s) => s.id === sourceId) ?? null;
  }

  deleteSavedSource(actor: AuthenticatedActor, projectId: string, sourceId: string): boolean {
    this.projects.requireProject(actor, projectId);
    const res = this.db
      .prepare("DELETE FROM project_sources WHERE id = ? AND project_id = ? AND owner_scope = ?")
      .run(sourceId, projectId, actor.ownerScope);
    return Number(res.changes) > 0;
  }

  // ── Collections ──────────────────────────────────────────────

  listCollections(actor: AuthenticatedActor, projectId: string): ProjectCollectionRecord[] {
    this.projects.requireProject(actor, projectId);
    const rows = this.db
      .prepare(
        `SELECT pc.*, (SELECT COUNT(*) FROM project_collection_items pci WHERE pci.collection_id = pc.id) AS item_count
         FROM project_collections pc
         WHERE pc.project_id = ? AND pc.owner_scope = ?
         ORDER BY pc.updated_at DESC`
      )
      .all(projectId, actor.ownerScope) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      projectId: String(row.project_id),
      ownerScope: String(row.owner_scope),
      name: String(row.name),
      description: String(row.description ?? ""),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
      itemCount: Number(row.item_count ?? 0),
    }));
  }

  createCollection(
    actor: AuthenticatedActor,
    projectId: string,
    input: { name: string; description?: string }
  ): ProjectCollectionRecord {
    const project = this.projects.requireProject(actor, projectId);
    const id = `col_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO project_collections (id, project_id, owner_scope, name, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        projectId,
        actor.ownerScope,
        input.name.trim().slice(0, 160),
        (input.description ?? "").trim().slice(0, 1000),
        now,
        now
      );

    recordProjectActivity(this.db, {
      ownerScope: actor.ownerScope,
      workspaceId: project.workspaceId,
      projectId,
      resourceType: "collection",
      resourceId: id,
      actionType: "collection_created",
      summary: `Created collection "${input.name.trim().slice(0, 80)}"`,
    });

    return this.listCollections(actor, projectId).find((c) => c.id === id)!;
  }

  listCollectionItems(
    actor: AuthenticatedActor,
    projectId: string,
    collectionId: string
  ): ProjectCollectionItemRecord[] {
    this.projects.requireProject(actor, projectId);
    const col = this.db
      .prepare(
        "SELECT id FROM project_collections WHERE id = ? AND project_id = ? AND owner_scope = ?"
      )
      .get(collectionId, projectId, actor.ownerScope);
    if (!col) {
      throw new ResearchError("Collection not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM project_collection_items
         WHERE collection_id = ? AND project_id = ? AND owner_scope = ?
         ORDER BY sort_order ASC, added_at DESC`
      )
      .all(collectionId, projectId, actor.ownerScope) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      collectionId: String(row.collection_id),
      projectId: String(row.project_id),
      ownerScope: String(row.owner_scope),
      itemType: String(row.item_type) as CollectionItemType,
      itemId: String(row.item_id),
      title: String(row.title),
      ...(row.note ? { note: String(row.note) } : {}),
      sortOrder: Number(row.sort_order ?? 0),
      addedAt: String(row.added_at),
    }));
  }

  addItemToCollection(
    actor: AuthenticatedActor,
    projectId: string,
    collectionId: string,
    input: { itemType: CollectionItemType; itemId: string; title?: string; note?: string }
  ): ProjectCollectionItemRecord {
    this.projects.requireProject(actor, projectId);
    const col = this.db
      .prepare(
        "SELECT id FROM project_collections WHERE id = ? AND project_id = ? AND owner_scope = ?"
      )
      .get(collectionId, projectId, actor.ownerScope);
    if (!col) {
      throw new ResearchError("Collection not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    // Enforce strict project-scope membership for the referenced resource
    let resolvedTitle = input.title?.trim();
    if (input.itemType === "note") {
      const n = this.db
        .prepare("SELECT title FROM project_notes WHERE id = ? AND project_id = ? AND owner_scope = ?")
        .get(input.itemId, projectId, actor.ownerScope) as { title?: string } | undefined;
      if (!n) throw new ResearchError("Note does not belong to this project", "unauthorized", { statusCode: 403 });
      resolvedTitle = resolvedTitle || n.title;
    } else if (input.itemType === "file") {
      const f = this.db
        .prepare(
          "SELECT display_name FROM project_files WHERE (id = ? OR attachment_id = ?) AND project_id = ? AND owner_scope = ?"
        )
        .get(input.itemId, input.itemId, projectId, actor.ownerScope) as { display_name?: string } | undefined;
      if (!f) throw new ResearchError("File does not belong to this project", "unauthorized", { statusCode: 403 });
      resolvedTitle = resolvedTitle || f.display_name;
    } else if (input.itemType === "source") {
      const ps = this.db
        .prepare("SELECT title FROM project_sources WHERE id = ? AND project_id = ? AND owner_scope = ?")
        .get(input.itemId, projectId, actor.ownerScope) as { title?: string } | undefined;
      const rs = this.db
        .prepare(
          `SELECT s.title FROM sources s
           INNER JOIN research_runs r ON s.research_id = r.id
           WHERE s.id = ? AND r.session_id = ? AND r.project_id = ?`
        )
        .get(input.itemId, actor.ownerScope, projectId) as { title?: string } | undefined;
      if (!ps && !rs) {
        throw new ResearchError("Source does not belong to this project", "unauthorized", { statusCode: 403 });
      }
      resolvedTitle = resolvedTitle || ps?.title || rs?.title;
    } else if (input.itemType === "research_run" || input.itemType === "report") {
      const r = this.db
        .prepare("SELECT query, title FROM research_runs WHERE id = ? AND session_id = ? AND project_id = ?")
        .get(input.itemId, actor.ownerScope, projectId) as { query?: string; title?: string } | undefined;
      if (!r) throw new ResearchError("Research run/report does not belong to this project", "unauthorized", { statusCode: 403 });
      resolvedTitle = resolvedTitle || r.title || r.query;
    } else if (input.itemType === "evidence") {
      const ev = this.db
        .prepare(
          `SELECT e.claim_text FROM evidence e
           INNER JOIN research_runs r ON e.research_id = r.id
           WHERE e.id = ? AND r.session_id = ? AND r.project_id = ?`
        )
        .get(input.itemId, actor.ownerScope, projectId) as { claim_text?: string } | undefined;
      if (!ev) throw new ResearchError("Evidence does not belong to this project", "unauthorized", { statusCode: 403 });
      resolvedTitle = resolvedTitle || ev.claim_text;
    } else if (input.itemType === "claim") {
      const cl = this.db
        .prepare(
          `SELECT c.claim_text FROM claims c
           INNER JOIN research_runs r ON c.research_id = r.id
           WHERE c.id = ? AND r.session_id = ? AND r.project_id = ?`
        )
        .get(input.itemId, actor.ownerScope, projectId) as { claim_text?: string } | undefined;
      if (!cl) throw new ResearchError("Claim does not belong to this project", "unauthorized", { statusCode: 403 });
      resolvedTitle = resolvedTitle || cl.claim_text;
    }

    const id = `citem_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    const maxSort = Number(
      (
        this.db
          .prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM project_collection_items WHERE collection_id = ?")
          .get(collectionId) as { m?: number } | undefined
      )?.m ?? -1
    );

    this.db
      .prepare(
        `INSERT INTO project_collection_items (
          id, collection_id, project_id, owner_scope, item_type, item_id, title, note, sort_order, added_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(collection_id, item_type, item_id) DO UPDATE SET
          title = excluded.title,
          note = COALESCE(excluded.note, project_collection_items.note)`
      )
      .run(
        id,
        collectionId,
        projectId,
        actor.ownerScope,
        input.itemType,
        input.itemId,
        (resolvedTitle || input.itemId).slice(0, 300),
        input.note ?? null,
        maxSort + 1,
        now
      );

    return this.listCollectionItems(actor, projectId, collectionId).find(
      (it) => it.itemType === input.itemType && it.itemId === input.itemId
    )!;
  }

  removeCollectionItem(
    actor: AuthenticatedActor,
    projectId: string,
    collectionId: string,
    itemId: string
  ): boolean {
    this.projects.requireProject(actor, projectId);
    const res = this.db
      .prepare(
        "DELETE FROM project_collection_items WHERE (id = ? OR item_id = ?) AND collection_id = ? AND project_id = ? AND owner_scope = ?"
      )
      .run(itemId, itemId, collectionId, projectId, actor.ownerScope);
    return Number(res.changes) > 0;
  }

  deleteCollection(actor: AuthenticatedActor, projectId: string, collectionId: string): boolean {
    this.projects.requireProject(actor, projectId);
    const res = this.db
      .prepare(
        "DELETE FROM project_collections WHERE id = ? AND project_id = ? AND owner_scope = ?"
      )
      .run(collectionId, projectId, actor.ownerScope);
    return Number(res.changes) > 0;
  }
}

export function getProjectResourceRepository(): SqliteProjectResourceRepository {
  return new SqliteProjectResourceRepository();
}
