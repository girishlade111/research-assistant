"use client";

import { useCallback } from "react";
import {
  ArrowLeft,
  Bell,
  Blocks,
  BookOpen,
  Bot,
  Brain,
  ChevronRight,
  Clock,
  Database,
  FileSpreadsheet,
  SlidersHorizontal,
  X,
} from "lucide-react";

export type SettingsSectionId =
  | "general"
  | "providers"
  | "generation"
  | "usage"
  | "capabilities"
  | "artifacts"
  | "automations"
  | "notifications"
  | "integrations"
  | "agents"
  | "knowledge"
  | "memory"
  | "prompts";

export const SETTINGS_SECTION_IDS: SettingsSectionId[] = [
  "general",
  "providers",
  "generation",
  "usage",
  "capabilities",
  "artifacts",
  "automations",
  "notifications",
  "integrations",
  "agents",
  "knowledge",
  "memory",
  "prompts",
];

export function isSettingsSectionId(value: string | null | undefined): value is SettingsSectionId {
  return Boolean(value && SETTINGS_SECTION_IDS.includes(value as SettingsSectionId));
}

export interface SettingsSectionEntry {
  id: SettingsSectionId;
  label: string;
  description: string;
  icon: React.ElementType;
  group: "Workspace" | "Features";
}

export const SETTINGS_SECTIONS: SettingsSectionEntry[] = [
  { id: "general", label: "General", description: "Default model, workflow, research preset & instructions", icon: SlidersHorizontal, group: "Workspace" },
  { id: "providers", label: "AI Providers", description: "BYOK keys, provider defaults and model catalog", icon: SlidersHorizontal, group: "Workspace" },
  { id: "generation", label: "Generation", description: "Temperature, length, style and streaming defaults", icon: SlidersHorizontal, group: "Workspace" },
  { id: "usage", label: "Usage & Cost", description: "Request, token and known-cost statistics", icon: SlidersHorizontal, group: "Workspace" },
  { id: "capabilities", label: "Capabilities", description: "What this build can and cannot do right now", icon: SlidersHorizontal, group: "Workspace" },
  { id: "artifacts", label: "Artifact Studio", description: "Documents, spreadsheets, decks, charts & exports", icon: FileSpreadsheet, group: "Features" },
  { id: "automations", label: "Scheduled Automations", description: "Schedules, event triggers, budgets & delivery", icon: Clock, group: "Features" },
  { id: "notifications", label: "Notifications", description: "In-app alerts and delivery preferences", icon: Bell, group: "Features" },
  { id: "integrations", label: "Integrations Center", description: "Connectors, plugins, MCP servers & approvals", icon: Blocks, group: "Features" },
  { id: "agents", label: "Agents & Skills", description: "Agents, skills, tools, workflows & playground", icon: Bot, group: "Features" },
  { id: "knowledge", label: "Knowledge Bases", description: "Sources, documents, search & analysis", icon: Database, group: "Features" },
  { id: "memory", label: "AI Memory", description: "Persistent memory & branch summaries", icon: Brain, group: "Features" },
  { id: "prompts", label: "Prompt Library", description: "Saved prompts for quick reuse in chat", icon: BookOpen, group: "Features" },
];

interface SettingsViewProps {
  section: SettingsSectionId;
  onSelectSection: (section: SettingsSectionId) => void;
  onBack: () => void;
  unreadNotificationCount?: number;
  children: React.ReactNode;
}

export function SettingsView({
  section,
  onSelectSection,
  onBack,
  unreadNotificationCount = 0,
  children,
}: SettingsViewProps) {
  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === "Escape") onBack();
    },
    [onBack]
  );

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col bg-background text-foreground"
      role="region"
      aria-label="Settings"
      onKeyDown={handleKeyDown}
    >
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-3 sm:px-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to chat"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <h1 className="text-sm font-semibold">Settings</h1>
        </div>
        <button
          type="button"
          onClick={onBack}
          aria-label="Close Settings"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <nav
          aria-label="Settings sections"
          className="w-52 shrink-0 overflow-y-auto border-r border-border p-3 sm:w-60"
        >
          {(["Workspace", "Features"] as const).map((group) => (
            <div key={group} className="mb-4">
              <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                {group}
              </p>
              <div className="space-y-0.5">
                {SETTINGS_SECTIONS.filter((s) => s.group === group).map((entry) => {
                  const Icon = entry.icon;
                  const active = section === entry.id;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => onSelectSection(entry.id)}
                      className={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors ${
                        active
                          ? "bg-white/15 text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-xs font-medium">
                          {entry.label}
                          {entry.id === "notifications" && unreadNotificationCount > 0 && (
                            <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-semibold text-white">
                              {unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                          {entry.description}
                        </span>
                      </span>
                      <ChevronRight className="mt-1 h-3.5 w-3.5 shrink-0 opacity-60" />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="flex min-w-0 flex-1 flex-col">{children}</div>
      </div>
    </div>
  );
}
