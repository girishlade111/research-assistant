import { NextResponse } from "next/server";
import {
  NotificationActionSchema,
  NotificationPreferencesPatchSchema,
} from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteNotificationRepository } from "@/lib/engine/notifications/repository";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:read");
    const url = new URL(req.url);
    const unreadOnly = url.searchParams.get("unreadOnly") === "true";
    const includeDismissed = url.searchParams.get("includeDismissed") === "true";
    const projectId = url.searchParams.get("projectId") ?? undefined;

    const repo = new SqliteNotificationRepository();
    const list = repo.listNotifications(actor, { unreadOnly, includeDismissed, projectId });
    const preferences = repo.getPreferences(actor);

    const res = NextResponse.json({ ...list, preferences });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");

    const body = await req.json().catch(() => null);
    const parsed = NotificationActionSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid notification action",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const repo = new SqliteNotificationRepository();
    const d = parsed.data;
    if (d.action === "mark_all_read") {
      const updated = repo.markAllRead(actor);
      const res = NextResponse.json({ updated, ...repo.listNotifications(actor) });
      attachSessionCookie(res, access);
      return res;
    }
    if (!d.notificationId) {
      throw new ResearchError("notificationId is required", "invalid_request", { statusCode: 400 });
    }
    if (d.action === "mark_read") {
      const notification = repo.markRead(actor, d.notificationId);
      if (!notification) {
        throw new ResearchError("Notification not found", "invalid_request", { statusCode: 404 });
      }
      const res = NextResponse.json({ notification, ...repo.listNotifications(actor) });
      attachSessionCookie(res, access);
      return res;
    }

    const dismissed = repo.dismissNotification(actor, d.notificationId);
    if (!dismissed) {
      throw new ResearchError("Notification not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ dismissed: true, ...repo.listNotifications(actor) });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PUT(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PUT rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");

    const body = await req.json().catch(() => null);
    const parsed = NotificationPreferencesPatchSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid notification preferences",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const preferences = new SqliteNotificationRepository().updatePreferences(actor, parsed.data);
    const res = NextResponse.json({ preferences });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
