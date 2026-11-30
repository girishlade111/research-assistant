"use client";

import { useState } from "react";
import {
  Bell,
  Blocks,
  BookOpen,
  Bot,
  Brain,
  CheckCheck,
  Clock,
  Database,
  FileSpreadsheet,
  Settings,
  SquarePen,
  X,
} from "lucide-react";
import type { NotificationRecord } from "@/lib/core/automations";
import type { CatalogModelRecord, RoutingStrategy } from "@/lib/core/contracts";
import { MobileMenuButton } from "@/components/layout/sidebar";
import { ModelSelector } from "@/components/search/model-selector";

interface ChatHeaderProps {
  sidebarOpen: boolean;
  onOpenSidebar: () => void;
  onNewThread: () => void;
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  routingStrategy?: RoutingStrategy;
  onSelectRoutingStrategy?: (strategy: RoutingStrategy) => void;
  models?: CatalogModelRecord[];
  favoriteModels?: string[];
  recentModels?: string[];
  onToggleFavoriteModel?: (modelId: string) => void;
  onRefreshModels?: () => void;
  refreshingModels?: boolean;
  resolvedModelNotice?: string | null;
  onOpenPrompts: () => void;
  onOpenSettings: () => void;
  onOpenKnowledge?: () => void;
  onOpenMemory?: () => void;
  onOpenAgents?: () => void;
  onOpenIntegrations?: () => void;
  onOpenStudio?: () => void;
  onOpenAutomations?: () => void;
  notifications?: NotificationRecord[];
  unreadNotificationCount?: number;
  onActNotification?: (
    action: "mark_read" | "mark_all_read" | "dismiss",
    notificationId?: string
  ) => void;
}

export function ChatHeader({
  sidebarOpen,
  onOpenSidebar,
  onNewThread,
  selectedModel,
  onSelectModel,
  routingStrategy,
  onSelectRoutingStrategy,
  models,
  favoriteModels,
  recentModels,
  onToggleFavoriteModel,
  onRefreshModels,
  refreshingModels,
  resolvedModelNotice,
  onOpenPrompts,
  onOpenSettings,
  onOpenKnowledge,
  onOpenMemory,
  onOpenAgents,
  onOpenIntegrations,
  onOpenStudio,
  onOpenAutomations,
  notifications = [],
  unreadNotificationCount = 0,
  onActNotification,
}: ChatHeaderProps) {
  const [notifOpen, setNotifOpen] = useState(false);

  return (
    <header className="flex h-14 shrink-0 items-center justify-between px-3 sm:px-4">
      <div className="flex items-center gap-1.5 min-w-0">
        {!sidebarOpen && (
          <>
            <MobileMenuButton onClick={onOpenSidebar} />
            <button
              type="button"
              onClick={onNewThread}
              title="New chat"
              aria-label="New chat"
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <SquarePen className="h-5 w-5" />
            </button>
          </>
        )}
        <ModelSelector
          selected={selectedModel}
          onSelect={onSelectModel}
          routingStrategy={routingStrategy}
          onSelectRoutingStrategy={onSelectRoutingStrategy}
          models={models}
          favoriteModels={favoriteModels}
          recentModels={recentModels}
          onToggleFavorite={onToggleFavoriteModel}
          onRefreshCatalog={onRefreshModels}
          refreshing={refreshingModels}
          resolvedModelNotice={resolvedModelNotice}
        />
      </div>

      <div className="relative flex items-center gap-1">
        {onOpenStudio && (
          <button
            type="button"
            onClick={onOpenStudio}
            title="Artifact Studio & Data Analysis"
            aria-label="Artifact Studio & Data Analysis"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <FileSpreadsheet className="h-4 w-4" />
          </button>
        )}
        {onOpenAutomations && (
          <button
            type="button"
            onClick={onOpenAutomations}
            title="Scheduled Automations"
            aria-label="Scheduled Automations"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Clock className="h-4 w-4" />
          </button>
        )}
        {onActNotification && (
          <div className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              title="Notifications"
              aria-label="Notifications"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Bell className="h-4 w-4" />
              {unreadNotificationCount > 0 && (
                <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-semibold text-white">
                  {unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}
                </span>
              )}
            </button>
            {notifOpen && (
              <div className="absolute right-0 top-11 z-40 w-80 rounded-xl border border-border bg-[#1f1f1f] p-3 shadow-2xl">
                <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
                  <span className="text-xs font-semibold text-foreground">
                    Notifications ({unreadNotificationCount} unread)
                  </span>
                  <button
                    type="button"
                    onClick={() => onActNotification("mark_all_read")}
                    className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
                  >
                    <CheckCheck className="h-3 w-3" /> Read all
                  </button>
                </div>
                <div className="max-h-72 space-y-2 overflow-y-auto">
                  {notifications.map((n) => (
                    <div
                      key={n.id}
                      className={`rounded-lg border p-2 text-xs ${
                        n.read
                          ? "border-border/50 bg-[#171717] text-muted-foreground"
                          : "border-sky-500/40 bg-[#242933] text-foreground"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => onActNotification("mark_read", n.id)}
                          className="text-left font-medium hover:underline"
                        >
                          {n.title}
                        </button>
                        <button
                          type="button"
                          aria-label="Dismiss notification"
                          onClick={() => onActNotification("dismiss", n.id)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                      <p className="mt-1 text-[11px] opacity-85">{n.description}</p>
                    </div>
                  ))}
                  {notifications.length === 0 && (
                    <p className="py-4 text-center text-xs text-muted-foreground">
                      No notifications yet.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        {onOpenIntegrations && (
          <button
            type="button"
            onClick={onOpenIntegrations}
            title="Integrations, Plugins & MCP"
            aria-label="Integrations, Plugins & MCP"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Blocks className="h-4 w-4" />
          </button>
        )}
        {onOpenAgents && (
          <button
            type="button"
            onClick={onOpenAgents}
            title="Agents & Skills Studio"
            aria-label="Agents & Skills Studio"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Bot className="h-4 w-4" />
          </button>
        )}
        {onOpenKnowledge && (
          <button
            type="button"
            onClick={onOpenKnowledge}
            title="Knowledge bases"
            aria-label="Knowledge bases"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Database className="h-4 w-4" />
          </button>
        )}
        {onOpenMemory && (
          <button
            type="button"
            onClick={onOpenMemory}
            title="AI Memory"
            aria-label="AI Memory"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Brain className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onOpenPrompts}
          title="Prompt library"
          aria-label="Prompt library"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <BookOpen className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onOpenSettings}
          title="Settings"
          aria-label="Settings"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Settings className="h-4 w-4" />
        </button>
      </div>
    </header>
  );
}
