import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  ProjectExportBundle,
  ProjectRecord,
  ProjectSettingsPatch,
} from "../../core/projects";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { extractDomain, normalizeUrl } from "../search/normalization";
import { SqliteProjectRepository } from "./repository";
import { SqliteProjectResourceRepository } from "./resources";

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

export function exportProjectBundle(
  actor: AuthenticatedActor,
  projectId: string,
  options?: { includeConversations?: boolean; includeReports?: boolean },
  db?: DatabaseSync
): ProjectExportBundle {
  const handle = getDbHandle(db);
  const projectRepo = new SqliteProjectRepository(handle);
  const resourceRepo = new SqliteProjectResourceRepository(handle);
  const project = projectRepo.requireProject(actor, projectId);

  const folders = resourceRepo.listFolders(actor, projectId).map((f) => {
    const { ownerScope: _os, ...rest } = f;
    void _os;
    return rest;
  });
  const notes = resourceRepo.listNotes(actor, projectId).map((n) => {
    const { ownerScope: _os, ...rest } = n;
    void _os;
    return rest;
  });
  const savedSources = resourceRepo.listSavedSources(actor, projectId).map((s) => {
    const { ownerScope: _os, ...rest } = s;
    void _os;
    return rest;
  });
  const collections = resourceRepo.listCollections(actor, projectId).map((c) => {
    const { ownerScope: _os, ...rest } = c;
    void _os;
    const items = resourceRepo.listCollectionItems(actor, projectId, c.id).map((it) => {
      const { ownerScope: _ios, ...itemRest } = it;
      void _ios;
      return itemRest;
    });
    return { ...rest, items };
  });
  const fileRefs = resourceRepo.listProjectFiles(actor, projectId).map((pf) => ({
    displayName: pf.displayName,
    mimeType: pf.mimeType,
    extension: pf.extension,
    sizeBytes: pf.sizeBytes,
    ...(pf.folderId ? { folderId: pf.folderId } : {}),
    tags: pf.tags,
  }));

  const conversations: ProjectExportBundle["conversations"] = [];
  if (options?.includeConversations !== false) {
    const convRows = handle
      .prepare(
        `SELECT id, title, workflow_mode FROM conversations
         WHERE owner_scope = ? AND project_id = ?
         ORDER BY updated_at DESC LIMIT 50`
      )
      .all(actor.ownerScope, projectId) as Array<Record<string, unknown>>;
    for (const c of convRows) {
      const msgRows = handle
        .prepare(
          `SELECT role, content, created_at FROM conversation_messages
           WHERE conversation_id = ? AND owner_scope = ? AND is_active_branch = 1
           ORDER BY seq ASC LIMIT 200`
        )
        .all(String(c.id), actor.ownerScope) as Array<Record<string, unknown>>;
      conversations.push({
        id: String(c.id),
        title: String(c.title),
        workflowMode: String(c.workflow_mode) as ProjectExportBundle["conversations"][number]["workflowMode"],
        messages: msgRows.map((m) => ({
          role: String(m.role),
          content: String(m.content ?? ""),
          createdAt: String(m.created_at),
        })),
      });
    }
  }

  const reports: ProjectExportBundle["reports"] = [];
  if (options?.includeReports !== false) {
    const repRows = handle
      .prepare(
        `SELECT r.id, r.title, r.query, r.state, rr.report_json
         FROM research_runs r
         LEFT JOIN research_reports rr ON rr.research_id = r.id
         WHERE r.session_id = ? AND r.project_id = ?
         ORDER BY r.updated_at DESC LIMIT 40`
      )
      .all(actor.ownerScope, projectId) as Array<Record<string, unknown>>;
    for (const r of repRows) {
      let md: string | undefined;
      if (typeof r.report_json === "string" && r.report_json) {
        try {
          md = (JSON.parse(r.report_json) as { overview?: string }).overview;
        } catch {
          md = undefined;
        }
      }
      reports.push({
        researchId: String(r.id),
        title: String(r.title || r.query),
        state: String(r.state),
        ...(md ? { reportMarkdown: md } : {}),
      });
    }
  }

  // Explicitly strip actor ownership / credential / lease fields
  const { ownerScope: _ownerScope, ownerActorId: _ownerActorId, ...safeProject } = project;
  void _ownerScope;
  void _ownerActorId;

  return {
    schemaVersion: "resagent-project-v1",
    exportedAt: new Date().toISOString(),
    project: safeProject,
    folders,
    notes,
    savedSources,
    collections,
    fileRefs,
    conversations,
    reports,
  };
}

export function importProjectBundle(
  actor: AuthenticatedActor,
  input: {
    workspaceId?: string;
    nameOverride?: string;
    bundle: {
      schemaVersion: "resagent-project-v1";
      project: {
        name: string;
        description?: string;
        icon?: string;
        color?: string;
        tags?: string[];
        settings?: ProjectSettingsPatch;
      };
      folders?: Array<{
        id: string;
        parentFolderId?: string | null;
        name: string;
        sortOrder?: number;
      }>;
      notes?: Array<{
        id: string;
        folderId?: string | null;
        title: string;
        contentMarkdown?: string;
        tags?: string[];
        pinned?: boolean;
        favorite?: boolean;
      }>;
      savedSources?: Array<{
        id: string;
        folderId?: string | null;
        url: string;
        title: string;
        description?: string;
        sourceType?: string;
        domain?: string;
        author?: string;
        publishedAt?: string;
        annotation?: string;
        tags?: string[];
        bookmarked?: boolean;
      }>;
      collections?: Array<{
        id?: string;
        name: string;
        description?: string;
        items?: Array<{
          itemType: string;
          itemId: string;
          title?: string;
          note?: string;
          sortOrder?: number;
        }>;
      }>;
    };
  },
  db?: DatabaseSync
): ProjectRecord {
  const handle = getDbHandle(db);
  if (input.bundle.schemaVersion !== "resagent-project-v1") {
    throw new ResearchError("Unsupported project bundle schemaVersion", "invalid_request", {
      statusCode: 400,
      retryable: false,
    });
  }

  const projectRepo = new SqliteProjectRepository(handle);
  const created = projectRepo.createProject(actor, {
    workspaceId: input.workspaceId,
    name: (input.nameOverride || input.bundle.project.name).slice(0, 160),
    description: input.bundle.project.description,
    icon: input.bundle.project.icon,
    color: input.bundle.project.color,
    tags: input.bundle.project.tags,
    settings: input.bundle.project.settings,
  });

  const now = new Date().toISOString();
  const folderIdMap = new Map<string, string>();
  const folders = input.bundle.folders ?? [];
  for (const f of folders) {
    folderIdMap.set(f.id, `fld_${randomUUID().replace(/-/g, "").slice(0, 12)}`);
  }

  // Insert folders roots-first topologically; orphan cyclic/missing parents remap to root (null)
  const insertedFolders = new Set<string>();
  const fStmt = handle.prepare(
    `INSERT INTO project_folders (id, project_id, owner_scope, parent_folder_id, name, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  let remaining = [...folders];
  while (remaining.length > 0) {
    const nextRemaining: typeof folders = [];
    let progressed = false;
    for (const f of remaining) {
      const parentKnown = f.parentFolderId ? folderIdMap.has(f.parentFolderId) : false;
      if (parentKnown && !insertedFolders.has(f.parentFolderId!)) {
        nextRemaining.push(f);
        continue;
      }
      const newId = folderIdMap.get(f.id)!;
      const mappedParent =
        f.parentFolderId && insertedFolders.has(f.parentFolderId)
          ? folderIdMap.get(f.parentFolderId) ?? null
          : null;
      fStmt.run(
        newId,
        created.id,
        actor.ownerScope,
        mappedParent,
        f.name.slice(0, 120),
        f.sortOrder ?? 0,
        now,
        now
      );
      insertedFolders.add(f.id);
      progressed = true;
    }
    if (!progressed) {
      // Break any cycles remaining in untrusted bundle cleanly at root level
      for (const f of nextRemaining) {
        fStmt.run(
          folderIdMap.get(f.id)!,
          created.id,
          actor.ownerScope,
          null,
          f.name.slice(0, 120),
          f.sortOrder ?? 0,
          now,
          now
        );
        insertedFolders.add(f.id);
      }
      break;
    }
    remaining = nextRemaining;
  }

  const noteIdMap = new Map<string, string>();
  const nStmt = handle.prepare(
    `INSERT INTO project_notes (id, project_id, owner_scope, folder_id, title, content_markdown, tags_json, pinned, favorite, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const n of input.bundle.notes ?? []) {
    const newNoteId = `note_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    noteIdMap.set(n.id, newNoteId);
    const mappedFolder = n.folderId ? folderIdMap.get(n.folderId) ?? null : null;
    nStmt.run(
      newNoteId,
      created.id,
      actor.ownerScope,
      mappedFolder,
      n.title.slice(0, 200),
      n.contentMarkdown ?? "",
      JSON.stringify(n.tags ?? []),
      n.pinned ? 1 : 0,
      n.favorite ? 1 : 0,
      now,
      now
    );
  }

  // Imported URLs strictly keep retrieval_status = 'unverified_manual' and reject non-HTTP(S) URLs
  const sourceIdMap = new Map<string, string>();
  const sStmt = handle.prepare(
    `INSERT OR IGNORE INTO project_sources (
      id, project_id, owner_scope, folder_id, url, canonical_url, title, description,
      source_type, domain, author, published_at, retrieval_status, annotation, tags_json,
      bookmarked, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unverified_manual', ?, ?, ?, ?, ?)`
  );
  for (const s of input.bundle.savedSources ?? []) {
    if (!/^https?:\/\//i.test(s.url)) continue;
    const newSourceId = `psrc_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    sourceIdMap.set(s.id, newSourceId);
    const canonical = normalizeUrl(s.url) || s.url;
    const domain = s.domain || extractDomain(canonical);
    const mappedFolder = s.folderId ? folderIdMap.get(s.folderId) ?? null : null;
    sStmt.run(
      newSourceId,
      created.id,
      actor.ownerScope,
      mappedFolder,
      s.url,
      canonical,
      s.title.slice(0, 300),
      (s.description ?? "").slice(0, 2000),
      s.sourceType ?? "manual",
      domain,
      s.author ?? null,
      s.publishedAt ?? null,
      s.annotation ?? null,
      JSON.stringify(s.tags ?? []),
      s.bookmarked ? 1 : 0,
      now,
      now
    );
  }

  // Import collections and remap note/source item IDs strictly within the newly created project
  const colStmt = handle.prepare(
    `INSERT INTO project_collections (id, project_id, owner_scope, name, description, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  const itemStmt = handle.prepare(
    `INSERT OR IGNORE INTO project_collection_items (
      id, collection_id, project_id, owner_scope, item_type, item_id, title, note, sort_order, added_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  for (const col of input.bundle.collections ?? []) {
    const newColId = `col_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    colStmt.run(
      newColId,
      created.id,
      actor.ownerScope,
      col.name.slice(0, 160),
      (col.description ?? "").slice(0, 1000),
      now,
      now
    );
    for (const item of col.items ?? []) {
      const remappedItemId =
        item.itemType === "note"
          ? noteIdMap.get(item.itemId)
          : item.itemType === "source"
            ? sourceIdMap.get(item.itemId)
            : undefined;
      if (!remappedItemId) continue;
      itemStmt.run(
        `citem_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
        newColId,
        created.id,
        actor.ownerScope,
        item.itemType,
        remappedItemId,
        (item.title ?? "").slice(0, 300),
        item.note ?? null,
        item.sortOrder ?? 0,
        now
      );
    }
  }

  return projectRepo.getProject(actor, created.id)!;
}
