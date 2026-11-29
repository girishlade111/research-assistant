"use client";

import { BookOpen, Brain, Database, Settings, SquarePen } from "lucide-react";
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
}: ChatHeaderProps) {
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

      <div className="flex items-center gap-1">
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
