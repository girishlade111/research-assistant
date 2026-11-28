"use client";

import {
  ChevronDown,
  Globe,
  ListChecks,
  MessageSquare,
  Paperclip,
  Search,
  Check,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { WorkflowMode } from "@/lib/engine/types";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

interface SearchControlsProps {
  workflowMode: WorkflowMode;
  onWorkflowModeChange: (mode: WorkflowMode) => void;
  webSearchEnabled: boolean;
  onToggleWebSearch: () => void;
  onAttachClick: () => void;
  isLoading: boolean;
  isParsing: boolean;
}

const workflowModes: {
  value: WorkflowMode;
  label: string;
  description: string;
  icon: typeof MessageSquare;
}[] = [
  {
    value: "chat",
    label: "Chat",
    description: "Fast conversational answers",
    icon: MessageSquare,
  },
  {
    value: "research",
    label: "Research",
    description: "Step-by-step analysis and citations",
    icon: Search,
  },
  {
    value: "planning",
    label: "Plan",
    description: "Outline scope before researching",
    icon: ListChecks,
  },
];

export function SearchControls({
  workflowMode,
  onWorkflowModeChange,
  webSearchEnabled,
  onToggleWebSearch,
  onAttachClick,
  isLoading,
  isParsing,
}: SearchControlsProps) {
  const activeMode =
    workflowModes.find((m) => m.value === workflowMode) ?? workflowModes[0];
  const ActiveIcon = activeMode.icon;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {/* Attach File */}
      <button
        type="button"
        onClick={onAttachClick}
        disabled={isLoading || isParsing}
        title="Attach files"
        aria-label="Attach files"
        className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/[0.08] hover:text-foreground disabled:opacity-40"
      >
        {isParsing ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : (
          <Paperclip className="h-4 w-4" />
        )}
      </button>

      {/* Web Search Toggle */}
      <button
        type="button"
        onClick={onToggleWebSearch}
        disabled={isLoading}
        aria-pressed={webSearchEnabled}
        title="Toggle web search"
        className={cn(
          "inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors",
          webSearchEnabled
            ? "border-white/20 bg-white/12 text-foreground"
            : "border-transparent text-muted-foreground hover:bg-white/[0.08] hover:text-foreground"
        )}
      >
        <Globe className="h-3.5 w-3.5" />
        <span>Search</span>
      </button>

      {/* Workflow Mode Dropdown */}
      <DropdownMenu>
        <DropdownMenuTrigger
          disabled={isLoading}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors outline-none",
            "text-muted-foreground hover:bg-white/[0.08] hover:text-foreground"
          )}
        >
          <ActiveIcon className="h-3.5 w-3.5" />
          <span>{activeMode.label}</span>
          <ChevronDown className="h-3 w-3 opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-56 rounded-2xl border border-border bg-popover p-1.5 shadow-xl"
        >
          {workflowModes.map((m) => {
            const Icon = m.icon;
            const isActive = workflowMode === m.value;
            return (
              <DropdownMenuItem
                key={m.value}
                onClick={() => onWorkflowModeChange(m.value)}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-xl px-3 py-2 cursor-pointer",
                  isActive && "bg-accent"
                )}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-foreground">{m.label}</p>
                    <p className="text-[11px] text-muted-foreground truncate">
                      {m.description}
                    </p>
                  </div>
                </div>
                {isActive && <Check className="h-3.5 w-3.5 text-foreground shrink-0" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
