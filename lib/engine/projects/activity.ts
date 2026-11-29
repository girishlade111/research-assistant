import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { ProjectActivityRecord } from "../../core/projects";
import { getApplicationEventBus } from "../events/bus";

export function recordProjectActivity(
  db: DatabaseSync,
  input: {
    ownerScope: string;
    workspaceId: string;
    projectId?: string;
    resourceType: string;
    resourceId: string;
    actionType: string;
    summary: string;
    safeMetadata?: Record<string, string | number | boolean | null>;
  }
): ProjectActivityRecord {
  const id = `act_${randomUUID().replace(/-/g, "").slice(0, 14)}`;
  const createdAt = new Date().toISOString();
  const safeMetaJson = input.safeMetadata ? JSON.stringify(input.safeMetadata) : null;

  db.prepare(
    `INSERT INTO project_activities (
      id, owner_scope, workspace_id, project_id, resource_type, resource_id,
      action_type, summary, safe_metadata_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.ownerScope,
    input.workspaceId,
    input.projectId ?? null,
    input.resourceType,
    input.resourceId,
    input.actionType,
    input.summary.slice(0, 300),
    safeMetaJson,
    createdAt
  );

  if (input.projectId) {
    db.prepare(
      `UPDATE projects SET last_activity_at = ?, updated_at = ? WHERE id = ? AND owner_scope = ?`
    ).run(createdAt, createdAt, input.projectId, input.ownerScope);
  }

  try {
    getApplicationEventBus().emit({
      eventType: `workspace.${input.actionType}`,
      resourceId: input.projectId ?? input.workspaceId,
      actorScope: input.ownerScope,
      payload: {
        activityId: id,
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        resourceType: input.resourceType,
        resourceId: input.resourceId,
        summary: input.summary,
      },
    });
  } catch {
    // Non-fatal telemetry failure
  }

  return {
    id,
    ownerScope: input.ownerScope,
    workspaceId: input.workspaceId,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    actionType: input.actionType,
    summary: input.summary,
    ...(input.safeMetadata ? { safeMetadata: input.safeMetadata } : {}),
    createdAt,
  };
}

export function listActivitiesByScope(
  db: DatabaseSync,
  ownerScope: string,
  options?: { workspaceId?: string; projectId?: string; limit?: number }
): ProjectActivityRecord[] {
  const clauses = ["owner_scope = ?"];
  const params: Array<string | number> = [ownerScope];

  if (options?.workspaceId) {
    clauses.push("workspace_id = ?");
    params.push(options.workspaceId);
  }
  if (options?.projectId) {
    clauses.push("project_id = ?");
    params.push(options.projectId);
  }
  const limit = Math.max(1, Math.min(100, options?.limit ?? 30));
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT * FROM project_activities
       WHERE ${clauses.join(" AND ")}
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(...params) as Array<Record<string, unknown>>;

  return rows.map((row) => {
    let safeMetadata: Record<string, string | number | boolean | null> | undefined;
    if (typeof row.safe_metadata_json === "string" && row.safe_metadata_json) {
      try {
        safeMetadata = JSON.parse(row.safe_metadata_json) as Record<
          string,
          string | number | boolean | null
        >;
      } catch {
        safeMetadata = undefined;
      }
    }
    return {
      id: String(row.id),
      ownerScope: String(row.owner_scope),
      workspaceId: String(row.workspace_id),
      ...(row.project_id ? { projectId: String(row.project_id) } : {}),
      resourceType: String(row.resource_type),
      resourceId: String(row.resource_id),
      actionType: String(row.action_type),
      summary: String(row.summary),
      ...(safeMetadata ? { safeMetadata } : {}),
      createdAt: String(row.created_at),
    };
  });
}
