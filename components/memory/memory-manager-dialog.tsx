"use client";

import { useState } from "react";
import { Archive, Brain, Check, Download, Pin, Plus, Search, Trash2, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  MEMORY_CATEGORIES,
  type ConversationSummaryRecord,
  type MemoryCategory,
  type MemoryPreferences,
  type MemoryRecord,
  type MemoryScope,
} from "@/lib/core/knowledge";

interface MemoryManagerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  memories: MemoryRecord[];
  preferences: MemoryPreferences;
  summary: ConversationSummaryRecord | null;
  activeProjectId?: string | null;
  activeConversationId?: string | null;
  busy: boolean;
  error: string | null;
  onUpdatePreferences: (patch: Partial<MemoryPreferences>) => Promise<MemoryPreferences | null>;
  onCreateMemory: (input: {
    scope: MemoryScope;
    category: MemoryCategory;
    content: string;
    pinned?: boolean;
    expiresInDays?: number;
  }) => Promise<MemoryRecord | null>;
  onUpdateMemory: (memoryId: string, patch: Record<string, unknown>) => Promise<MemoryRecord | null>;
  onDeleteMemory: (memoryId: string) => Promise<boolean>;
  onReviewSuggestion: (memoryId: string, action: "accept" | "reject") => Promise<void>;
  onClearScope: (scope: "personal" | "project") => Promise<boolean>;
  onSearchMemories: (opts?: { scope?: MemoryScope; search?: string }) => Promise<void>;
  onGenerateSummary: () => Promise<ConversationSummaryRecord | null>;
  embedded?: boolean;
}

export function MemoryManagerDialog({
  open,
  onOpenChange,
  memories,
  preferences,
  summary,
  activeProjectId,
  activeConversationId,
  busy,
  error,
  onUpdatePreferences,
  onCreateMemory,
  onUpdateMemory,
  onDeleteMemory,
  onReviewSuggestion,
  onClearScope,
  onSearchMemories,
  onGenerateSummary,
  embedded = false,
}: MemoryManagerDialogProps) {
  const [scopeTab, setScopeTab] = useState<"all" | MemoryScope | "suggested">("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [newScope, setNewScope] = useState<MemoryScope>(activeProjectId ? "project" : "personal");
  const [newCategory, setNewCategory] = useState<MemoryCategory>("user_preference");
  const [newContent, setNewContent] = useState("");
  const [newPinned, setNewPinned] = useState(false);

  const filtered = memories.filter((m) => {
    if (scopeTab === "suggested") return m.status === "suggested";
    if (scopeTab !== "all" && m.scope !== scopeTab) return false;
    if (searchQuery.trim()) {
      return m.content.toLowerCase().includes(searchQuery.trim().toLowerCase());
    }
    return m.status !== "deleted";
  });

  const header = embedded ? (
    <div className="mb-4">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <Brain className="h-4 w-4 text-emerald-400" />
        <span>Persistent AI Memory & Branch Summaries</span>
      </h2>
      <p className="text-xs text-muted-foreground">
        Control what preferences and project decisions persist across sessions. Deleting memories never removes original conversations or documents.
      </p>
    </div>
  ) : (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
        <Brain className="h-4 w-4 text-emerald-400" />
        <span>Persistent AI Memory & Branch Summaries</span>
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        Control what preferences and project decisions persist across sessions. Deleting memories never removes original conversations or documents.
      </DialogDescription>
    </DialogHeader>
  );

  const body = (
    <>
      {header}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto space-y-3 pr-1 text-xs">
          <div className="rounded-xl border border-border bg-[#171717] p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void onUpdatePreferences({ memoryEnabled: !preferences.memoryEnabled })}
                className={`rounded-full border px-3 py-1 text-[11px] ${
                  preferences.memoryEnabled
                    ? "border-emerald-400 bg-emerald-500/20 text-foreground"
                    : "border-border text-muted-foreground"
                }`}
              >
                Memory: {preferences.memoryEnabled ? "Enabled" : "Disabled"}
              </button>
              <button
                type="button"
                onClick={() =>
                  void onUpdatePreferences({ projectMemoryEnabled: !preferences.projectMemoryEnabled })
                }
                className={`rounded-full border px-3 py-1 text-[11px] ${
                  preferences.projectMemoryEnabled
                    ? "border-emerald-400 bg-emerald-500/20 text-foreground"
                    : "border-border text-muted-foreground"
                }`}
              >
                Project Memory: {preferences.projectMemoryEnabled ? "Enabled" : "Disabled"}
              </button>
              <button
                type="button"
                onClick={() =>
                  void onUpdatePreferences({ autoSuggestEnabled: !preferences.autoSuggestEnabled })
                }
                className={`rounded-full border px-3 py-1 text-[11px] ${
                  preferences.autoSuggestEnabled
                    ? "border-amber-400 bg-amber-500/20 text-foreground"
                    : "border-border text-muted-foreground"
                }`}
              >
                Auto Suggestions: {preferences.autoSuggestEnabled ? "Opted-in" : "Off"}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <a
                href="/api/memory?export=1"
                download="resagent-memories.json"
                className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] hover:bg-white/10"
              >
                <Download className="h-3 w-3" />
                <span>Export</span>
              </a>
              <button
                type="button"
                onClick={() => void onClearScope("personal")}
                className="rounded-full border border-destructive/40 px-2.5 py-1 text-[11px] text-destructive hover:bg-destructive/10"
              >
                Clear Personal
              </button>
              {activeProjectId && (
                <button
                  type="button"
                  onClick={() => void onClearScope("project")}
                  className="rounded-full border border-destructive/40 px-2.5 py-1 text-[11px] text-destructive hover:bg-destructive/10"
                >
                  Clear Project
                </button>
              )}
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newContent.trim()) return;
              const created = await onCreateMemory({
                scope: newScope,
                category: newCategory,
                content: newContent.trim(),
                pinned: newPinned,
              });
              if (created) {
                setNewContent("");
                setNewPinned(false);
              }
            }}
            className="rounded-xl border border-border bg-[#171717] p-3 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-foreground">Add Confirmed Memory</span>
              <div className="flex flex-wrap gap-1">
                {(["personal", "project"] as MemoryScope[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    disabled={s === "project" && !activeProjectId}
                    onClick={() => setNewScope(s)}
                    className={`rounded border px-2 py-0.5 text-[10px] capitalize disabled:opacity-40 ${
                      newScope === s ? "border-emerald-400 bg-emerald-500/20" : "border-border text-muted-foreground"
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-1">
              {MEMORY_CATEGORIES.slice(0, 7).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setNewCategory(cat)}
                  className={`rounded border px-2 py-0.5 text-[10px] ${
                    newCategory === cat
                      ? "border-white/50 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {cat.replace(/_/g, " ")}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <input
                type="text"
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="e.g. Prefer strict TypeScript examples and verified primary sources"
                className="flex-1 rounded-lg border border-border bg-[#212121] px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => setNewPinned((v) => !v)}
                className={`rounded-lg border px-2 py-1 text-[11px] ${
                  newPinned ? "border-amber-400 text-amber-300" : "border-border text-muted-foreground"
                }`}
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
              <button
                type="submit"
                disabled={busy || !newContent.trim()}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Save</span>
              </button>
            </div>
          </form>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {(["all", "personal", "workspace", "project", "suggested"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setScopeTab(t)}
                  className={`rounded-lg px-2 py-1 text-[11px] capitalize ${
                    scopeTab === t
                      ? "bg-white text-[#171717] font-semibold"
                      : "text-muted-foreground hover:bg-white/10"
                  }`}
                >
                  {t === "suggested" ? "Pending Suggestions" : t}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1">
              <Search className="h-3.5 w-3.5 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  void onSearchMemories({ search: e.target.value });
                }}
                placeholder="Filter memories..."
                className="w-40 rounded-lg border border-border bg-[#171717] px-2 py-1 text-[11px]"
              />
            </div>
          </div>

          <div className="space-y-1.5 max-h-56 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="rounded-xl border border-border bg-[#171717] p-3 text-muted-foreground">
                No memories matching current filter.
              </p>
            ) : (
              filtered.map((m) => (
                <div
                  key={m.id}
                  className="rounded-xl border border-border bg-[#171717] px-3 py-2 flex items-start justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground mb-0.5">
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-foreground">{m.scope}</span>
                      <span>{m.category.replace(/_/g, " ")}</span>
                      <span>origin: {m.origin}</span>
                      {m.status === "suggested" && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
                          pending review
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-foreground">{m.content}</p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    {m.status === "suggested" ? (
                      <>
                        <button
                          type="button"
                          title="Accept suggestion"
                          onClick={() => void onReviewSuggestion(m.id, "accept")}
                          className="rounded p-1 text-emerald-400 hover:bg-emerald-500/15"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Reject suggestion"
                          onClick={() => void onReviewSuggestion(m.id, "reject")}
                          className="rounded p-1 text-destructive hover:bg-destructive/15"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          title="Pin memory"
                          onClick={() => void onUpdateMemory(m.id, { pinned: !m.pinned })}
                          className={`rounded p-1 ${m.pinned ? "text-amber-400" : "text-muted-foreground hover:text-foreground"}`}
                        >
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Archive memory"
                          onClick={() =>
                            void onUpdateMemory(m.id, {
                              status: m.status === "archived" ? "active" : "archived",
                            })
                          }
                          className="rounded p-1 text-muted-foreground hover:text-foreground"
                        >
                          <Archive className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      title="Delete memory"
                      onClick={() => void onDeleteMemory(m.id)}
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {activeConversationId && (
            <div className="rounded-xl border border-border bg-[#171717] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">
                  Active Conversation Branch Summary
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onGenerateSummary()}
                  className="rounded-full border border-border bg-white/10 px-3 py-1 text-[11px] hover:bg-white/20 disabled:opacity-50"
                >
                  {summary ? "Refresh Branch Summary" : "Summarize Branch"}
                </button>
              </div>
              {summary ? (
                <div className="text-[11px] text-muted-foreground space-y-1">
                  <div>
                    Branch: {summary.branchId} | rev {summary.revision} | messages #{summary.messageStartSeq}–#{summary.messageEndSeq}
                    {summary.stale ? " (stale after edit)" : ""}
                  </div>
                  <div className="whitespace-pre-wrap text-foreground">{summary.summaryMarkdown}</div>
                </div>
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  No summary generated for this branch yet. Summaries preserve all original messages and branches.
                </p>
              )}
            </div>
          )}
        </div>
    </>
  );

  if (embedded) {
    return <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">{body}</div>;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-3xl max-h-[88vh] flex flex-col rounded-2xl overflow-hidden">
        {body}
      </DialogContent>
    </Dialog>
  );
}

