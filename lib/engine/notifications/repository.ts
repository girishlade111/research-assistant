import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  NotificationCategory,
  NotificationPreferencesRecord,
  NotificationRecord,
} from "../../core/automations";
import type { AuthenticatedActor } from "../../core/contracts";
import { assertPermission } from "../security/authz";
import { getIntegrationDbHandle } from "../integrations/credentials";
import { getApplicationEventBus } from "../events/bus";

function mapNotificationRow(row: Record<string, unknown>): NotificationRecord {
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    ownerActorId: String(row.owner_actor_id),
    category: String(row.category) as NotificationCategory,
    title: String(row.title),
    description: String(row.description),
    priority: (row.priority as NotificationRecord["priority"]) ?? "normal",
    read: Number(row.read ?? 0) === 1,
    dismissed: Number(row.dismissed ?? 0) === 1,
    resourceKind: row.resource_kind ? String(row.resource_kind) : undefined,
    resourceId: row.resource_id ? String(row.resource_id) : undefined,
    projectId: row.project_id ? String(row.project_id) : undefined,
    createdAt: String(row.created_at),
  };
}

function defaultPrefs(ownerScope: string): NotificationPreferencesRecord {
  return {
    ownerScope,
    inAppEnabled: true,
    notifyOnResearchComplete: true,
    notifyOnArtifactGenerated: true,
    notifyOnAutomationRun: true,
    notifyOnApprovalRequired: true,
    externalDeliveryEnabled: false,
    defaultExternalChannel: "none",
    updatedAt: new Date().toISOString(),
  };
}

function mapPrefsRow(row: Record<string, unknown>): NotificationPreferencesRecord {
  return {
    ownerScope: String(row.owner_scope),
    inAppEnabled: Number(row.in_app_enabled ?? 1) === 1,
    notifyOnResearchComplete: Number(row.notify_research_complete ?? 1) === 1,
    notifyOnArtifactGenerated: Number(row.notify_artifact_generated ?? 1) === 1,
    notifyOnAutomationRun: Number(row.notify_automation_run ?? 1) === 1,
    notifyOnApprovalRequired: Number(row.notify_approval_required ?? 1) === 1,
    externalDeliveryEnabled: Number(row.external_delivery_enabled ?? 0) === 1,
    defaultExternalChannel:
      (row.default_external_channel as NotificationPreferencesRecord["defaultExternalChannel"]) ??
      "none",
    updatedAt: String(row.updated_at),
  };
}

export class SqliteNotificationRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getIntegrationDbHandle(db);
  }

  getPreferences(actor: AuthenticatedActor): NotificationPreferencesRecord {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM notification_preferences WHERE owner_scope = ?")
      .get(actor.ownerScope) as Record<string, unknown> | undefined;
    if (!row) return defaultPrefs(actor.ownerScope);
    return mapPrefsRow(row);
  }

  updatePreferences(
    actor: AuthenticatedActor,
    patch: Partial<{
      inAppEnabled: boolean;
      notifyOnResearchComplete: boolean;
      notifyOnArtifactGenerated: boolean;
      notifyOnAutomationRun: boolean;
      notifyOnApprovalRequired: boolean;
      externalDeliveryEnabled: boolean;
      defaultExternalChannel: "none" | "email" | "slack" | "teams";
    }>
  ): NotificationPreferencesRecord {
    assertPermission(actor, "conversations:write");
    const current = this.getPreferences(actor);
    const next: NotificationPreferencesRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.db
      .prepare(
        `INSERT INTO notification_preferences (
          owner_scope, in_app_enabled, notify_research_complete, notify_artifact_generated,
          notify_automation_run, notify_approval_required, external_delivery_enabled,
          default_external_channel, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_scope) DO UPDATE SET
          in_app_enabled = excluded.in_app_enabled,
          notify_research_complete = excluded.notify_research_complete,
          notify_artifact_generated = excluded.notify_artifact_generated,
          notify_automation_run = excluded.notify_automation_run,
          notify_approval_required = excluded.notify_approval_required,
          external_delivery_enabled = excluded.external_delivery_enabled,
          default_external_channel = excluded.default_external_channel,
          updated_at = excluded.updated_at`
      )
      .run(
        actor.ownerScope,
        next.inAppEnabled ? 1 : 0,
        next.notifyOnResearchComplete ? 1 : 0,
        next.notifyOnArtifactGenerated ? 1 : 0,
        next.notifyOnAutomationRun ? 1 : 0,
        next.notifyOnApprovalRequired ? 1 : 0,
        next.externalDeliveryEnabled ? 1 : 0,
        next.defaultExternalChannel,
        next.updatedAt
      );
    return next;
  }

  private shouldNotifyCategory(
    prefs: NotificationPreferencesRecord,
    category: NotificationCategory
  ): boolean {
    if (!prefs.inAppEnabled) return false;
    if (
      (category === "research_completed" ||
        category === "research_failed" ||
        category === "research_partial") &&
      !prefs.notifyOnResearchComplete
    ) {
      return false;
    }
    if (category === "artifact_generated" && !prefs.notifyOnArtifactGenerated) {
      return false;
    }
    if (
      (category === "automation_completed" || category === "automation_failed") &&
      !prefs.notifyOnAutomationRun
    ) {
      return false;
    }
    if (category === "approval_required" && !prefs.notifyOnApprovalRequired) {
      return false;
    }
    return true;
  }

  createNotification(
    actor: AuthenticatedActor,
    input: {
      category: NotificationCategory;
      title: string;
      description: string;
      priority?: "low" | "normal" | "high";
      resourceKind?: string;
      resourceId?: string;
      projectId?: string;
      bypassPreferences?: boolean;
    }
  ): NotificationRecord | null {
    const prefs = this.getPreferences(actor);
    if (!input.bypassPreferences && !this.shouldNotifyCategory(prefs, input.category)) {
      return null;
    }
    const id = `ntf_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO notifications (
          id, owner_scope, owner_actor_id, category, title, description, priority,
          read, dismissed, resource_kind, resource_id, project_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        actor.actorId,
        input.category,
        input.title.slice(0, 200),
        input.description.slice(0, 800),
        input.priority ?? "normal",
        input.resourceKind ?? null,
        input.resourceId ?? null,
        input.projectId ?? null,
        now
      );

    const record = this.getNotification(actor, id)!;
    getApplicationEventBus().emit({
      eventType: "notification.created",
      resourceId: id,
      actorScope: actor.ownerScope,
      payload: {
        notificationId: id,
        category: input.category,
        projectId: input.projectId,
      },
    });
    return record;
  }

  getNotification(actor: AuthenticatedActor, notificationId: string): NotificationRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM notifications WHERE id = ? AND owner_scope = ?")
      .get(notificationId, actor.ownerScope) as Record<string, unknown> | undefined;
    return row ? mapNotificationRow(row) : null;
  }

  listNotifications(
    actor: AuthenticatedActor,
    options?: {
      unreadOnly?: boolean;
      includeDismissed?: boolean;
      projectId?: string;
      limit?: number;
    }
  ): { items: NotificationRecord[]; unreadCount: number } {
    assertPermission(actor, "conversations:read");
    const clauses = ["owner_scope = ?"];
    const args: Array<string | number> = [actor.ownerScope];
    if (!options?.includeDismissed) {
      clauses.push("dismissed = 0");
    }
    if (options?.unreadOnly) {
      clauses.push("read = 0");
    }
    if (options?.projectId) {
      clauses.push("project_id = ?");
      args.push(options.projectId);
    }
    const limit = Math.max(1, Math.min(200, options?.limit ?? 60));
    const rows = this.db
      .prepare(
        `SELECT * FROM notifications WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC LIMIT ?`
      )
      .all(...args, limit) as Array<Record<string, unknown>>;

    const unreadRow = this.db
      .prepare(
        "SELECT COUNT(*) as cnt FROM notifications WHERE owner_scope = ? AND dismissed = 0 AND read = 0"
      )
      .get(actor.ownerScope) as { cnt?: number } | undefined;

    return {
      items: rows.map(mapNotificationRow),
      unreadCount: Number(unreadRow?.cnt ?? 0),
    };
  }

  markRead(actor: AuthenticatedActor, notificationId: string): NotificationRecord | null {
    assertPermission(actor, "conversations:write");
    const res = this.db
      .prepare("UPDATE notifications SET read = 1 WHERE id = ? AND owner_scope = ?")
      .run(notificationId, actor.ownerScope);
    if (res.changes === 0) return null;
    return this.getNotification(actor, notificationId);
  }

  markAllRead(actor: AuthenticatedActor): number {
    assertPermission(actor, "conversations:write");
    const res = this.db
      .prepare(
        "UPDATE notifications SET read = 1 WHERE owner_scope = ? AND dismissed = 0 AND read = 0"
      )
      .run(actor.ownerScope);
    return Number(res.changes ?? 0);
  }

  dismissNotification(actor: AuthenticatedActor, notificationId: string): boolean {
    assertPermission(actor, "conversations:write");
    const res = this.db
      .prepare("UPDATE notifications SET dismissed = 1, read = 1 WHERE id = ? AND owner_scope = ?")
      .run(notificationId, actor.ownerScope);
    return Number(res.changes ?? 0) > 0;
  }
}
