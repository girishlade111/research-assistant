"use client";

import { SearchInput } from "@/components/search/search-input";
import type { SimpleCapabilities } from "@/hooks/use-app-settings";
import type { ParsedFile } from "@/lib/engine/file-parser";
import type { WorkflowMode } from "@/lib/engine/types";

interface ChatComposerProps {
  query: string;
  onQueryChange: (value: string) => void;
  onSubmit: (files: ParsedFile[]) => void;
  onStop: () => void;
  isLoading: boolean;
  workflowMode: WorkflowMode;
  onWorkflowModeChange: (mode: WorkflowMode) => void;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  onOpenPrompts: () => void;
  capabilities: SimpleCapabilities | null;
}

export function ChatComposer({
  query,
  onQueryChange,
  onSubmit,
  onStop,
  isLoading,
  workflowMode,
  onWorkflowModeChange,
  webSearchEnabled,
  onToggleWebSearch,
  onOpenPrompts,
  capabilities,
}: ChatComposerProps) {
  const showBanner =
    capabilities &&
    ((workflowMode === "research" && !capabilities.deepResearch) ||
      (workflowMode !== "research" && webSearchEnabled && !capabilities.search) ||
      !capabilities.chat);

  return (
    <div className="shrink-0 px-4 pb-4 pt-2 bg-background">
      <div className="mx-auto w-full max-w-3xl">
        {showBanner && capabilities && (
          <div
            role="status"
            aria-live="polite"
            className="mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200"
          >
            {!capabilities.chat
              ? "AI provider unavailable. Configure an API key in Settings -> AI Providers."
              : workflowMode === "research" && !capabilities.deepResearch
                ? "Deep research infrastructure offline (SearXNG/Crawl4AI unreachable). Normal chat works."
                : "Web search service offline (SearXNG unreachable); chat answers will not cite live web results."}
          </div>
        )}
        <SearchInput
          value={query}
          onChange={onQueryChange}
          onSubmit={onSubmit}
          onStop={onStop}
          isLoading={isLoading}
          workflowMode={workflowMode}
          onWorkflowModeChange={onWorkflowModeChange}
          webSearchEnabled={webSearchEnabled}
          onToggleWebSearch={onToggleWebSearch}
          onOpenPrompts={onOpenPrompts}
        />
        <p className="mt-2 text-center text-[11px] text-muted-foreground/70">
          Prompts and attached file excerpts are sent to external AI providers. Do not upload secrets or sensitive personal data.
        </p>
      </div>
    </div>
  );
}
