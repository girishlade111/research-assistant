import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type { ProjectSearchHit } from "../../core/projects";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { SqliteProjectRepository } from "./repository";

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

function buildHighlightedSnippet(text: string, query: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx < 0) return clean.slice(0, 160);
  const start = Math.max(0, idx - 45);
  const end = Math.min(clean.length, idx + query.length + 90);
  const slice = clean.slice(start, end);
  return `${start > 0 ? "..." : ""}${slice}${end < clean.length ? "..." : ""}`;
}

export function searchAuthorizedScope(
  actor: AuthenticatedActor,
  options: {
    query: string;
    workspaceId?: string;
    projectId?: string;
    types?: Array<ProjectSearchHit["resourceType"]>;
    limit?: number;
    offset?: number;
  },
  db?: DatabaseSync
): { hits: ProjectSearchHit[]; total: number; groupedCounts: Record<string, number> } {
  const handle = getDbHandle(db);
  const q = options.query.trim();
  if (!q) {
    return { hits: [], total: 0, groupedCounts: {} };
  }

  const projectRepo = new SqliteProjectRepository(handle);
  if (options.projectId) {
    projectRepo.requireProject(actor, options.projectId);
  }

  const like = `%${q.toLowerCase()}%`;
  const allowedTypes = options.types?.length
    ? new Set(options.types)
    : new Set<ProjectSearchHit["resourceType"]>([
        "conversation",
        "message",
        "research_run",
        "report",
        "file",
        "note",
        "source",
        "collection",
      ]);

  const hits: ProjectSearchHit[] = [];

  const scopeClause = (alias: string, hasWorkspaceCol = true) => {
    const parts: string[] = [];
    const args: string[] = [];
    if (options.projectId) {
      parts.push(`${alias}.project_id = ?`);
      args.push(options.projectId);
    } else if (options.workspaceId && hasWorkspaceCol) {
      parts.push(`${alias}.workspace_id = ?`);
      args.push(options.workspaceId);
    } else if (options.workspaceId && !hasWorkspaceCol) {
      parts.push(
        `${alias}.project_id IN (SELECT id FROM projects WHERE workspace_id = ? AND owner_scope = ?)`
      );
      args.push(options.workspaceId, actor.ownerScope);
    } else {
      parts.push(`${alias}.project_id IS NOT NULL`);
    }
    return { sql: parts.join(" AND "), args };
  };

  if (allowedTypes.has("conversation")) {
    const sc = scopeClause("c");
    const rows = handle
      .prepare(
        `SELECT c.id, c.workspace_id, c.project_id, c.title, c.updated_at
         FROM conversations c
         WHERE c.owner_scope = ? AND ${sc.sql} AND LOWER(c.title) LIKE ?
         ORDER BY c.updated_at DESC LIMIT 30`
      )
      .all(actor.ownerScope, ...sc.args, like) as Array<Record<string, unknown>>;
    for (const r of rows) {
      hits.push({
        resourceType: "conversation",
        resourceId: String(r.id),
        projectId: String(r.project_id ?? ""),
        workspaceId: String(r.workspace_id ?? ""),
        title: String(r.title),
        snippet: buildHighlightedSnippet(String(r.title), q),
        updatedAt: String(r.updated_at),
      });
    }
  }

  if (allowedTypes.has("message")) {
    const sc = scopeClause("c");
    const rows = handle
      .prepare(
        `SELECT m.id, c.id AS conv_id, c.workspace_id, c.project_id, c.title, m.content, m.updated_at
         FROM conversation_messages m
         INNER JOIN conversations c ON c.id = m.conversation_id
         WHERE c.owner_scope = ? AND ${sc.sql} AND LOWER(m.content) LIKE ?
         ORDER BY m.updated_at DESC LIMIT 30`
      )
      .all(actor.ownerScope, ...sc.args, like) as Array<Record<string, unknown>>;
    for (const r of rows) {
      hits.push({
        resourceType: "message",
        resourceId: String(r.conv_id),
        projectId: String(r.project_id ?? ""),
        workspaceId: String(r.workspace_id ?? ""),
        title: `Message in "${String(r.title)}"`,
        snippet: buildHighlightedSnippet(String(r.content ?? ""), q),
        updatedAt: String(r.updated_at),
      });
    }
  }

  if (allowedTypes.has("research_run")) {
    const sc = scopeClause("r");
    const rows = handle
      .prepare(
        `SELECT r.id, r.workspace_id, r.project_id, r.title, r.query, r.updated_at
         FROM research_runs r
         WHERE r.session_id = ? AND ${sc.sql} AND (LOWER(COALESCE(r.title, '')) LIKE ? OR LOWER(r.query) LIKE ?)
         ORDER BY r.updated_at DESC LIMIT 30`
      )
      .all(actor.ownerScope, ...sc.args, like, like) as Array<Record<string, unknown>>;
    for (const r of rows) {
      hits.push({
        resourceType: "research_run",
        resourceId: String(r.id),
        projectId: String(r.project_id ?? ""),
        workspaceId: String(r.workspace_id ?? ""),
        title: String(r.title || r.query),
        snippet: buildHighlightedSnippet(String(r.query), q),
        updatedAt: String(r.updated_at),
      });
    }
  }

  if (allowedTypes.has("report")) {
    const sc = scopeClause("r");
    const rows = handle
      .prepare(
        `SELECT r.id, r.workspace_id, r.project_id, r.title, r.query, rr.report_json, rr.created_at
         FROM research_reports rr
         INNER JOIN research_runs r ON r.id = rr.research_id
         WHERE r.session_id = ? AND ${sc.sql} AND LOWER(rr.report_json) LIKE ?
         ORDER BY rr.created_at DESC LIMIT 20`
      )
      .all(actor.ownerScope, ...sc.args, like) as Array<Record<string, unknown>>;
    for (const r of rows) {
      let overview = String(r.title || r.query);
      try {
        const parsed = JSON.parse(String(r.report_json)) as { overview?: string };
        if (parsed.overview) overview = parsed.overview;
      } catch {
        // fallback
      }
      hits.push({
        resourceType: "report",
        resourceId: String(r.id),
        projectId: String(r.project_id ?? ""),
        workspaceId: String(r.workspace_id ?? ""),
        title: `Report: ${String(r.title || r.query)}`,
        snippet: buildHighlightedSnippet(overview, q),
        updatedAt: String(r.created_at),
      });
    }
  }

  if (allowedTypes.has("file")) {
    const sc = scopeClause("pf", false);
    const rows = handle
      .prepare(
        `SELECT pf.id, pf.project_id, p.workspace_id, pf.display_name, ca.extracted_text, pf.updated_at
         FROM project_files pf
         INNER JOIN projects p ON p.id = pf.project_id
         INNER JOIN conversation_attachments ca ON ca.id = pf.attachment_id
         WHERE pf.owner_scope = ? AND ${sc.sql}
           AND (LOWER(pf.display_name) LIKE ? OR LOWER(COALESCE(ca.extracted_text, '')) LIKE ?)
         ORDER BY pf.updated_at DESC LIMIT 30`
      )
      .all(actor.ownerScope, ...sc.args, like, like) as Array<Record<string, unknown>>;
    for (const r of rows) {
      hits.push({
        resourceType: "file",
        resourceId: String(r.id),
        projectId: String(r.project_id),
        workspaceId: String(r.workspace_id),
        title: String(r.display_name),
        snippet: buildHighlightedSnippet(
          String(r.extracted_text || r.display_name),
          q
        ),
        updatedAt: String(r.updated_at),
      });
    }
  }

  if (allowedTypes.has("note")) {
    const sc = scopeClause("n", false);
    const rows = handle
      .prepare(
        `SELECT n.id, n.project_id, p.workspace_id, n.title, n.content_markdown, n.updated_at
         FROM project_notes n
         INNER JOIN projects p ON p.id = n.project_id
         WHERE n.owner_scope = ? AND ${sc.sql}
           AND (LOWER(n.title) LIKE ? OR LOWER(n.content_markdown) LIKE ?)
         ORDER BY n.updated_at DESC LIMIT 30`
      )
      .all(actor.ownerScope, ...sc.args, like, like) as Array<Record<string, unknown>>;
    for (const r of rows) {
      hits.push({
        resourceType: "note",
        resourceId: String(r.id),
        projectId: String(r.project_id),
        workspaceId: String(r.workspace_id),
        title: String(r.title),
        snippet: buildHighlightedSnippet(String(r.content_markdown || r.title), q),
        updatedAt: String(r.updated_at),
      });
    }
  }

  if (allowedTypes.has("source")) {
    const sc = scopeClause("s", false);
    const rows = handle
      .prepare(
        `SELECT s.id, s.project_id, p.workspace_id, s.title, s.description, s.annotation, s.url, s.updated_at
         FROM project_sources s
         INNER JOIN projects p ON p.id = s.project_id
         WHERE s.owner_scope = ? AND ${sc.sql}
           AND (LOWER(s.title) LIKE ? OR LOWER(s.description) LIKE ? OR LOWER(COALESCE(s.annotation, '')) LIKE ? OR LOWER(s.url) LIKE ?)
         ORDER BY s.updated_at DESC LIMIT 30`
      )
      .all(actor.ownerScope, ...sc.args, like, like, like, like) as Array<
      Record<string, unknown>
    >;
    for (const r of rows) {
      hits.push({
        resourceType: "source",
        resourceId: String(r.id),
        projectId: String(r.project_id),
        workspaceId: String(r.workspace_id),
        title: String(r.title),
        snippet: buildHighlightedSnippet(
          String(r.annotation || r.description || r.url),
          q
        ),
        updatedAt: String(r.updated_at),
      });
    }
  }

  if (allowedTypes.has("collection")) {
    const sc = scopeClause("c", false);
    const rows = handle
      .prepare(
        `SELECT c.id, c.project_id, p.workspace_id, c.name, c.description, c.updated_at
         FROM project_collections c
         INNER JOIN projects p ON p.id = c.project_id
         WHERE c.owner_scope = ? AND ${sc.sql}
           AND (LOWER(c.name) LIKE ? OR LOWER(c.description) LIKE ?)
         ORDER BY c.updated_at DESC LIMIT 20`
      )
      .all(actor.ownerScope, ...sc.args, like, like) as Array<Record<string, unknown>>;
    for (const r of rows) {
      hits.push({
        resourceType: "collection",
        resourceId: String(r.id),
        projectId: String(r.project_id),
        workspaceId: String(r.workspace_id),
        title: String(r.name),
        snippet: buildHighlightedSnippet(String(r.description || r.name), q),
        updatedAt: String(r.updated_at),
      });
    }
  }

  hits.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const groupedCounts: Record<string, number> = {};
  for (const h of hits) {
    groupedCounts[h.resourceType] = (groupedCounts[h.resourceType] ?? 0) + 1;
  }

  const offset = Math.max(0, options.offset ?? 0);
  const limit = Math.max(1, Math.min(100, options.limit ?? 40));
  return {
    hits: hits.slice(offset, offset + limit),
    total: hits.length,
    groupedCounts,
  };
}
