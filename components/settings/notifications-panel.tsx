"use client";

import { useState } from "react";
import { Bell, CheckCheck, ChevronRight, X } from "lucide-react";
import type {
  NotificationPreferencesRecord,
  NotificationRecord,
} from "@/lib/core/automations";

interface NotificationsPanelProps {
  notifications: NotificationRecord[];
  unreadCount: number;
  preferences: NotificationPreferencesRecord | null;
  onAct: (
    action: "mark_read" | "mark_all_read" | "dismiss",
    notificationId?: string
  ) => void;
  onUpdatePreferences: (patch: Partial<NotificationPreferencesRecord>) => Promise<void>;
  onOpenAutomations: () => void;
}

const PREFERENCE_TOGGLES: Array<{
  key: keyof Omit<
    NotificationPreferencesRecord,
    "ownerScope" | "updatedAt" | "defaultExternalChannel"
  >;
  label: string;
}> = [
  { key: "inAppEnabled", label: "Enable In-App Notifications" },
  { key: "notifyOnResearchComplete", label: "Notify on Deep Research Completion" },
  { key: "notifyOnArtifactGenerated", label: "Notify on Artifact Generation" },
  { key: "notifyOnAutomationRun", label: "Notify on Automation Run Completion/Failure" },
  { key: "notifyOnApprovalRequired", label: "Notify on Pending Tool Approval" },
  { key: "externalDeliveryEnabled", label: "Allow External Connector Delivery (approval still required)" },
];

export function NotificationsPanel({
  notifications,
  unreadCount,
  preferences,
  onAct,
  onUpdatePreferences,
  onOpenAutomations,
}: NotificationsPanelProps) {
  const [view, setView] = useState<"list" | "preferences">("list");

  return (
    <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">
      <div className="mb-4 flex items-start gap-2.5">
        <Bell className="mt-0.5 h-5 w-5 text-sky-400" />
        <div>
          <h2 className="text-sm font-semibold sm:text-base">Notifications</h2>
          <p className="text-xs text-muted-foreground">
            In-app alerts, unread badge and delivery preferences.
          </p>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {unreadCount} unread notification{unreadCount === 1 ? "" : "s"}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onAct("mark_all_read")}
            className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
          >
            <CheckCheck className="h-3 w-3" /> Read all
          </button>
          <button
            type="button"
            onClick={() => setView((v) => (v === "list" ? "preferences" : "list"))}
            className="rounded-lg border border-border px-2.5 py-1 text-[11px] hover:bg-accent"
          >
            {view === "list" ? "Delivery preferences" : "Back to notifications"}
          </button>
        </div>
      </div>

      {view === "preferences" ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-border bg-[#1a1a1a] p-4 text-xs">
            <div className="mb-3 flex items-center gap-2 font-semibold text-sm">
              <Bell className="h-4 w-4 text-sky-400" />
              Notification Preferences
            </div>
            {preferences ? (
              PREFERENCE_TOGGLES.map(({ key, label }) => (
                <label
                  key={key}
                  className="flex items-center justify-between border-b border-border/40 py-2 last:border-b-0"
                >
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(preferences[key])}
                    onChange={(e) => void onUpdatePreferences({ [key]: e.target.checked })}
                    className="h-4 w-4 accent-white"
                  />
                </label>
              ))
            ) : (
              <p className="text-muted-foreground">Loading notification preferences...</p>
            )}
            <p className="mt-3 text-[11px] leading-snug text-muted-foreground">
              Scheduled delivery channels and external connector settings are managed in
              Scheduled Automations.
            </p>
            <button
              type="button"
              onClick={onOpenAutomations}
              className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717]"
            >
              Open Scheduled Automations <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          {notifications.map((n) => (
            <div
              key={n.id}
              className={`rounded-xl border p-3 text-xs ${
                n.read
                  ? "border-border/50 bg-[#171717] text-muted-foreground"
                  : "border-sky-500/40 bg-[#242933] text-foreground"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onAct("mark_read", n.id)}
                  className="text-left font-medium hover:underline"
                >
                  {n.title}
                </button>
                <button
                  type="button"
                  aria-label="Dismiss notification"
                  onClick={() => onAct("dismiss", n.id)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <p className="mt-1 text-[11px] opacity-85">{n.description}</p>
            </div>
          ))}
          {notifications.length === 0 && (
            <p className="py-6 text-center text-xs text-muted-foreground">
              No notifications yet.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
