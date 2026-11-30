"use client";

import { Bot, Check, Play, ShieldAlert, Sparkles, Wrench, X } from "lucide-react";
import type { AgentRecord } from "@/lib/core/agents";
import type { SkillRecord } from "@/lib/core/skills";
import type { ToolApprovalRecord, ToolMetadata } from "@/lib/core/tools";

interface AgentContextBarProps {
  agents: AgentRecord[];
  activeAgent: AgentRecord | null;
  skills: SkillRecord[];
  selectedSkillIds: string[];
  tools: ToolMetadata[];
  pendingApprovals: ToolApprovalRecord[];
  onSelectAgent: (agentId: string | null) => void;
  onRemoveSkill: (skillId: string) => void;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => void;
  onOpenStudio: () => void;
}

export function AgentContextBar({
  activeAgent,
  skills,
  selectedSkillIds,
  tools,
  pendingApprovals,
  onSelectAgent,
  onRemoveSkill,
  onResolveApproval,
  onOpenStudio,
}: AgentContextBarProps) {
  const hasState = Boolean(activeAgent) || selectedSkillIds.length > 0 || pendingApprovals.length > 0;

  if (!hasState) {
    return (
      <div className="mb-1.5 flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
        <button
          type="button"
          onClick={onOpenStudio}
          className="inline-flex items-center gap-1.5 rounded-full border border-border/70 px-2.5 py-0.5 transition-colors hover:bg-accent hover:text-foreground"
        >
          <Bot className="h-3 w-3" />
          <span>Agents & Skills</span>
        </button>
        <span className="truncate">
          Default Assistant active ({tools.filter((t) => t.availability === "AVAILABLE").length} tools ready)
        </span>
      </div>
    );
  }

  return (
    <div className="mb-2 space-y-1.5 rounded-xl border border-border/80 bg-card/80 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {activeAgent ? (
            <span className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 font-medium text-foreground">
              <Bot className="h-3 w-3 text-primary" />
              <span>
                {activeAgent.name} (v{activeAgent.activeVersion})
              </span>
              <button
                type="button"
                aria-label="Return to default assistant"
                onClick={() => onSelectAgent(null)}
                className="ml-0.5 rounded-full p-0.5 hover:bg-background/70"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-muted-foreground">
              <Bot className="h-3 w-3" />
              <span>Default Assistant</span>
            </span>
          )}

          {selectedSkillIds.map((sid) => {
            const skill = skills.find((s) => s.id === sid);
            return (
              <span
                key={sid}
                className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-2 py-0.5 text-[11px]"
              >
                <Sparkles className="h-3 w-3 text-primary" />
                <span>{skill?.name ?? sid}</span>
                <button
                  type="button"
                  aria-label={`Remove skill ${skill?.name ?? sid}`}
                  onClick={() => onRemoveSkill(sid)}
                  className="ml-0.5 rounded-full p-0.5 hover:bg-accent"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {activeAgent && (
            <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
              <Wrench className="h-3 w-3" />
              <span>{activeAgent.enabledTools.length} permitted tools</span>
            </span>
          )}
          <button
            type="button"
            onClick={onOpenStudio}
            className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-0.5 text-[11px] font-medium hover:bg-accent"
          >
            <Play className="h-3 w-3" />
            <span>Configure</span>
          </button>
        </div>
      </div>

      {pendingApprovals.map((apr) => (
        <div
          key={apr.id}
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px]"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span className="truncate font-medium">
              Approval required: {apr.requestedAction} [{apr.riskClass}]
            </span>
            {apr.affectedResource && (
              <span className="text-muted-foreground">({apr.affectedResource})</span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onResolveApproval(apr.id, "approve")}
              className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-400 hover:bg-emerald-500/25"
            >
              <Check className="h-3 w-3" />
              <span>Approve & Resume</span>
            </button>
            <button
              type="button"
              onClick={() => onResolveApproval(apr.id, "deny")}
              className="inline-flex items-center gap-1 rounded border border-destructive/40 bg-destructive/15 px-2 py-0.5 font-medium text-destructive hover:bg-destructive/25"
            >
              <X className="h-3 w-3" />
              <span>Deny</span>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
