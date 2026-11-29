"use client";

import { Brain, Database, X } from "lucide-react";
import type { KnowledgeBaseRecord, RetrievalStrategy } from "@/lib/core/knowledge";
import type { KnowledgeContextSelection } from "@/hooks/use-knowledge";

interface KnowledgeContextBarProps {
  knowledgeBases: KnowledgeBaseRecord[];
  selection: KnowledgeContextSelection;
  onToggleKb: (kbId: string) => void;
  onChangeStrategy: (strategy: RetrievalStrategy) => void;
  onToggleKnowledgeOnly: () => void;
  onOpenKnowledgeDrawer: () => void;
  onOpenMemoryDialog: () => void;
  onPickSuggestedQuestion?: (question: string) => void;
}

export function KnowledgeContextBar({
  knowledgeBases,
  selection,
  onToggleKb,
  onChangeStrategy,
  onToggleKnowledgeOnly,
  onOpenKnowledgeDrawer,
  onOpenMemoryDialog,
  onPickSuggestedQuestion,
}: KnowledgeContextBarProps) {
  const hasAnyKbs = knowledgeBases.length > 0;
  const selectedCount = selection.selectedKbIds.length;

  return (
    <div className="mb-2 rounded-2xl border border-border bg-[#1c1c1c] p-2.5 text-xs text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenKnowledgeDrawer}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-[#262626] px-2.5 py-1 text-[11px] hover:bg-[#303030]"
          >
            <Database className="h-3.5 w-3.5 text-indigo-400" />
            <span>
              Knowledge{selectedCount > 0 ? ` (${selectedCount})` : hasAnyKbs ? ` (${knowledgeBases.length})` : ""}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenMemoryDialog}
            className="inline-flex items-center gap-1.5 rounded-full border border-border bg-[#262626] px-2.5 py-1 text-[11px] hover:bg-[#303030]"
          >
            <Brain className="h-3.5 w-3.5 text-emerald-400" />
            <span>Memory</span>
          </button>

          {selectedCount > 0 && (
            <>
              <button
                type="button"
                onClick={onToggleKnowledgeOnly}
                className={`rounded-full border px-2.5 py-1 text-[11px] ${
                  selection.knowledgeOnlyMode
                    ? "border-indigo-400 bg-indigo-500/20 text-indigo-200 font-medium"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                {selection.knowledgeOnlyMode ? "Knowledge-Only Active" : "Hybrid Chat"}
              </button>

              <div className="flex items-center gap-1 rounded-full border border-border bg-[#242424] px-1.5 py-0.5">
                {(["auto", "hybrid", "keyword", "semantic"] as RetrievalStrategy[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => onChangeStrategy(s)}
                    className={`rounded-full px-1.5 py-0.5 text-[10px] capitalize ${
                      selection.retrievalStrategy === s
                        ? "bg-white text-[#171717] font-semibold"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        {hasAnyKbs && (
          <div className="flex flex-wrap items-center gap-1">
            {knowledgeBases.slice(0, 4).map((kb) => {
              const selected = selection.selectedKbIds.includes(kb.id);
              return (
                <button
                  key={kb.id}
                  type="button"
                  onClick={() => onToggleKb(kb.id)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
                    selected
                      ? "border-indigo-400 bg-indigo-500/20 text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span>{kb.name}</span>
                  {selected && <X className="h-2.5 w-2.5" />}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {selectedCount > 0 && onPickSuggestedQuestion && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-1.5">
          <span className="text-[10px] text-muted-foreground">Grounded templates:</span>
          {[
            "Summarize key findings from the selected documents with citations",
            "Compare main claims and disagreements across selected sources",
            "Extract key definitions and constraints cited in these documents",
          ].map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => onPickSuggestedQuestion(q)}
              className="rounded-full border border-border bg-[#242424] px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
            >
              {q.slice(0, 46)}...
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
