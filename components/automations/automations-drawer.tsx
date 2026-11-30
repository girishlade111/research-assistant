"use client";

import { useState } from "react";
import { Bell, Clock, Pause, Play, Plus, Trash2, X } from "lucide-react";
import type {
  AutomationRecord,
  AutomationRunRecord,
  AutomationType,
  NotificationPreferencesRecord,
  ScheduleFrequency,
} from "@/lib/core/automations";
import { AUTOMATION_TYPES, SCHEDULE_FREQUENCIES } from "@/lib/core/automations";

interface AutomationsDrawerProps {
  open: boolean;
  onClose: () => void;
  automations: AutomationRecord[];
  recentRuns: AutomationRunRecord[];
  notifPreferences: NotificationPreferencesRecord | null;
  error: string | null;
  onCreateAutomation: (payload: {
    name: string;
    description?: string;
    automationType: AutomationType;
    trigger: Record<string, unknown>;
    action: Record<string, unknown>;
    budget?: Record<string, unknown>;
  }) => Promise<AutomationRecord | null>;
  onMutateAutomation: (
    automationId: string,
    actionCommand: "enable" | "disable" | "pause" | "resume" | "run_now"
  ) => Promise<void>;
  onDeleteAutomation: (automationId: string) => Promise<void>;
  onUpdateNotifPreferences: (patch: Partial<NotificationPreferencesRecord>) => Promise<void>;
}

export function AutomationsDrawer({
  open,
  onClose,
  automations,
  recentRuns,
  notifPreferences,
  error,
  onCreateAutomation,
  onMutateAutomation,
  onDeleteAutomation,
  onUpdateNotifPreferences,
}: AutomationsDrawerProps) {
  const [tab, setTab] = useState<"automations" | "runs" | "preferences">("automations");
  const [name, setName] = useState("");
  const [automationType, setAutomationType] = useState<AutomationType>("SCHEDULED_ARTIFACT_GENERATION");
  const [frequency, setFrequency] = useState<ScheduleFrequency>("daily");
  const [cronExpression, setCronExpression] = useState("0 9 * * *");
  const [timezone, setTimezone] = useState("UTC");
  const [targetTopic, setTargetTopic] = useState("");
  const [maxRunsPerDay, setMaxRunsPerDay] = useState(5);

  if (!open) return null;

  const handleCreate = async () => {
    if (!name.trim()) return;
    await onCreateAutomation({
      name: name.trim(),
      description: targetTopic.trim(),
      automationType,
      trigger: {
        mode: automationType === "MANUAL_AUTOMATION"
          ? "manual"
          : automationType === "EVENT_TRIGGERED_AUTOMATION"
            ? "event"
            : "schedule",
        frequency,
        cronExpression: frequency === "cron" ? cronExpression.trim() : undefined,
        timezone: timezone.trim() || "UTC",
        missedRunPolicy: "skip",
        maxCatchUpRuns: 1,
        allowOverlap: false,
      },
      action: {
        targetResearchTopic: targetTopic.trim() || name.trim(),
        artifactType: "RESEARCH_REPORT",
        notifyOnComplete: true,
        notifyOnFailure: true,
        externalDeliveryChannel: "none",
      },
      budget: {
        maxRunsPerDay,
        maxDurationMs: 120_000,
        maxModelCalls: 8,
        maxTokens: 20_000,
        allowPaidModel: false,
        requireApprovalForExternalWrites: true,
      },
    });
    setName("");
    setTargetTopic("");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-label="Automations & Notifications Settings"
    >
      <div className="flex h-full w-full max-w-4xl flex-col border-l border-border bg-[#1b1b1b] text-foreground shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <Clock className="h-5 w-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold sm:text-base">
                Scheduled Automations &amp; Delivery Policy
              </h2>
              <p className="text-xs text-muted-foreground">
                Timezone-aware schedules, event triggers, budget limits, and notification routing
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Automations"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1.5 border-b border-border px-4 py-2 sm:px-6">
          {(["automations", "runs", "preferences"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize ${
                tab === t
                  ? "bg-white text-[#171717]"
                  : "border border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {t === "automations"
                ? `Automations (${automations.length})`
                : t === "runs"
                  ? `Run History (${recentRuns.length})`
                  : "Notification Policy"}
            </button>
          ))}
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {tab === "automations" && (
            <>
              <div className="rounded-xl border border-border bg-[#212121] p-4 space-y-3">
                <h3 className="text-sm font-semibold">Create Persistent Automation</h3>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Automation name (e.g. Weekly Competitor Brief)"
                    className="rounded-lg border border-border bg-[#171717] px-3 py-2 text-xs text-foreground"
                  />
                  <input
                    type="text"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    placeholder="Timezone (e.g. UTC, America/New_York)"
                    className="rounded-lg border border-border bg-[#171717] px-3 py-2 text-xs text-foreground"
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="text-[11px] text-muted-foreground">Automation Type</p>
                  <div className="flex flex-wrap gap-1">
                    {AUTOMATION_TYPES.map((at) => (
                      <button
                        key={at}
                        type="button"
                        onClick={() => setAutomationType(at)}
                        className={`rounded-md px-2 py-1 text-[11px] ${
                          automationType === at
                            ? "bg-emerald-500 text-white"
                            : "border border-border text-muted-foreground"
                        }`}
                      >
                        {at}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {SCHEDULE_FREQUENCIES.map((freq) => (
                    <button
                      key={freq}
                      type="button"
                      onClick={() => setFrequency(freq)}
                      className={`rounded-md px-2 py-1 text-[11px] capitalize ${
                        frequency === freq
                          ? "bg-white text-[#171717]"
                          : "border border-border text-muted-foreground"
                      }`}
                    >
                      {freq}
                    </button>
                  ))}
                  {frequency === "cron" && (
                    <input
                      type="text"
                      value={cronExpression}
                      onChange={(e) => setCronExpression(e.target.value)}
                      placeholder="5-field cron"
                      className="rounded-lg border border-border bg-[#171717] px-2.5 py-1 text-xs font-mono"
                    />
                  )}
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    Max/day:
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={maxRunsPerDay}
                      onChange={(e) => setMaxRunsPerDay(Number(e.target.value) || 5)}
                      className="w-14 rounded border border-border bg-[#171717] px-2 py-0.5 text-xs text-foreground"
                    />
                  </label>
                </div>
                <input
                  type="text"
                  value={targetTopic}
                  onChange={(e) => setTargetTopic(e.target.value)}
                  placeholder="Research topic / prompt / instructions..."
                  className="w-full rounded-lg border border-border bg-[#171717] px-3 py-2 text-xs text-foreground"
                />
                <button
                  type="button"
                  disabled={!name.trim()}
                  onClick={() => void handleCreate()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" /> Save Automation
                </button>
              </div>

              <div className="space-y-3">
                {automations.map((aut) => (
                  <div
                    key={aut.id}
                    className="flex flex-col gap-2 rounded-xl border border-border bg-[#212121] p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-foreground">{aut.name}</span>
                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-emerald-400">
                          {aut.automationType}
                        </span>
                        <span className="text-[11px] text-muted-foreground">
                          {aut.paused ? "Paused" : aut.enabled ? "Active" : "Disabled"}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Next: {aut.nextRunAt ? new Date(aut.nextRunAt).toLocaleString() : "Manual / Event"} |{" "}
                        Limit: {aut.budget.maxRunsPerDay}/day | Paid AI:{" "}
                        {aut.budget.allowPaidModel ? "Allowed" : "Restricted"}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onMutateAutomation(aut.id, "run_now")}
                        className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                      >
                        <Play className="h-3 w-3" /> Run Now
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onMutateAutomation(aut.id, aut.paused ? "resume" : "pause")
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1 text-[11px] hover:bg-accent"
                      >
                        <Pause className="h-3 w-3" /> {aut.paused ? "Resume" : "Pause"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteAutomation(aut.id)}
                        aria-label="Delete automation"
                        className="p-1.5 text-red-400 hover:text-red-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {automations.length === 0 && (
                  <p className="text-xs text-muted-foreground">No automations configured yet.</p>
                )}
              </div>
            </>
          )}

          {tab === "runs" && (
            <div className="space-y-2.5">
              {recentRuns.map((run) => (
                <div
                  key={run.id}
                  className="rounded-xl border border-border bg-[#212121] p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-foreground">{run.id}</span>
                    <span className="rounded-full border border-border px-2 py-0.5 text-[10px]">
                      {run.state}
                    </span>
                  </div>
                  {run.summary ? <p className="text-muted-foreground">{run.summary}</p> : null}
                  {run.errorMessage ? <p className="text-red-400">{run.errorMessage}</p> : null}
                </div>
              ))}
              {recentRuns.length === 0 && (
                <p className="text-xs text-muted-foreground">No automation runs recorded yet.</p>
              )}
            </div>
          )}

          {tab === "preferences" && notifPreferences && (
            <div className="rounded-xl border border-border bg-[#212121] p-4 space-y-3 text-xs">
              <div className="flex items-center gap-2 font-semibold text-sm">
                <Bell className="h-4 w-4 text-sky-400" /> In-App &amp; External Notification Controls
              </div>
              {(
                [
                  ["inAppEnabled", "Enable In-App Notifications"],
                  ["notifyOnResearchComplete", "Notify on Deep Research Completion"],
                  ["notifyOnArtifactGenerated", "Notify on Artifact Generation"],
                  ["notifyOnAutomationRun", "Notify on Automation Run Completion/Failure"],
                  ["notifyOnApprovalRequired", "Notify on Pending Tool Approval"],
                  [
                    "externalDeliveryEnabled",
                    "Allow External Connector Delivery (approval still required)",
                  ],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between border-b border-border/40 pb-2">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(notifPreferences[key])}
                    onChange={(e) =>
                      void onUpdateNotifPreferences({ [key]: e.target.checked })
                    }
                  />
                </label>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
