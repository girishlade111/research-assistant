"use client";

import { useMemo, useState } from "react";
import { Plus, Search, Star, Trash2 } from "lucide-react";
import {
  PROMPT_CATEGORIES,
  type PromptCategory,
  type PromptTemplateRecord,
} from "@/lib/core/contracts";
import { extractPromptVariables, substitutePromptVariables } from "@/lib/core/prompts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface PromptLibraryDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  prompts: PromptTemplateRecord[];
  onInsertPrompt: (text: string) => void;
  onCreatePrompt: (payload: {
    title: string;
    description?: string;
    category: PromptCategory;
    templateText: string;
  }) => Promise<PromptTemplateRecord | null>;
  onUpdatePrompt: (
    id: string,
    patch: Partial<Pick<PromptTemplateRecord, "isFavorite" | "title" | "templateText">>
  ) => Promise<boolean>;
  onDeletePrompt: (id: string) => Promise<boolean>;
  embedded?: boolean;
}

export function PromptLibraryDialog({
  open,
  onOpenChange,
  prompts,
  onInsertPrompt,
  onCreatePrompt,
  onUpdatePrompt,
  onDeletePrompt,
  embedded = false,
}: PromptLibraryDialogProps) {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("ALL");
  const [selectedPrompt, setSelectedPrompt] = useState<PromptTemplateRecord | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState<PromptCategory>("General assistant");
  const [newText, setNewText] = useState("");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return prompts.filter((p) => {
      if (category !== "ALL" && p.category !== category) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.templateText.toLowerCase().includes(q)
      );
    });
  }, [category, prompts, search]);

  const handleUsePrompt = (p: PromptTemplateRecord) => {
    const vars = extractPromptVariables(p.templateText);
    if (vars.length > 0) {
      setSelectedPrompt(p);
      setVarValues(Object.fromEntries(vars.map((v) => [v, ""])));
      return;
    }
    onInsertPrompt(p.templateText);
    if (!embedded) onOpenChange(false);
  };

  const handleApplyVariables = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPrompt) return;
    const filled = substitutePromptVariables(selectedPrompt.templateText, varValues);
    onInsertPrompt(filled);
    setSelectedPrompt(null);
    if (!embedded) onOpenChange(false);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newText.trim()) return;
    const created = await onCreatePrompt({
      title: newTitle.trim(),
      category: newCategory,
      templateText: newText.trim(),
    });
    if (created) {
      setNewTitle("");
      setNewText("");
      setCreating(false);
    }
  };

  const header = embedded ? (
    <div className="mb-4">
      <h2 className="text-base font-semibold text-foreground">Prompt Library</h2>
      <p className="text-xs text-muted-foreground">Search reusable prompt templates, customize variables, or save your own templates.</p>
    </div>
  ) : (
    <DialogHeader>
      <DialogTitle className="text-base font-semibold text-foreground">Prompt Library</DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">Search reusable prompt templates, customize variables, or save your own templates.</DialogDescription>
    </DialogHeader>
  );

  const body = (
    <>
      {header}
        {selectedPrompt ? (
          <form onSubmit={handleApplyVariables} className="space-y-3 text-xs">
            <p className="font-medium text-foreground">{selectedPrompt.title}</p>
            <p className="rounded-lg border border-border bg-[#1a1a1a] p-2.5 text-muted-foreground whitespace-pre-wrap">
              {selectedPrompt.templateText}
            </p>
            {selectedPrompt.variables.map((v) => (
              <div key={v} className="space-y-1">
                <label className="block font-medium text-foreground">{v}</label>
                <input
                  type="text"
                  value={varValues[v] ?? ""}
                  onChange={(e) => setVarValues((prev) => ({ ...prev, [v]: e.target.value }))}
                  placeholder={`Enter value for ${v}...`}
                  className="w-full rounded-lg border border-border bg-[#1b1b1b] px-2.5 py-1.5 text-xs text-foreground focus:outline-none"
                />
              </div>
            ))}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSelectedPrompt(null)}
                className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground"
              >
                Back
              </button>
              <button
                type="submit"
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#171717]"
              >
                Insert into composer
              </button>
            </div>
          </form>
        ) : creating ? (
          <form onSubmit={handleCreate} className="space-y-3 text-xs">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Prompt title..."
              className="w-full rounded-lg border border-border bg-[#1b1b1b] px-3 py-1.5 text-foreground"
            />
            <div className="flex flex-wrap gap-1">
              {PROMPT_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setNewCategory(c)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] ${
                    newCategory === c
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
            <textarea
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              rows={4}
              placeholder="Write template with optional {{variables}}..."
              className="w-full rounded-lg border border-border bg-[#1b1b1b] p-2.5 text-foreground"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-full border border-border px-3 py-1.5 text-muted-foreground"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-full bg-white px-4 py-1.5 font-semibold text-[#171717]"
              >
                Save template
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search templates..."
                  className="w-full rounded-lg border border-border bg-[#1b1b1b] py-1.5 pl-8 pr-3 text-xs text-foreground"
                />
              </div>
              <button
                type="button"
                onClick={() => setCreating(true)}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#171717]"
              >
                <Plus className="h-3.5 w-3.5" /> New
              </button>
            </div>

            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setCategory("ALL")}
                className={`rounded-md border px-2 py-0.5 text-[11px] ${
                  category === "ALL"
                    ? "border-white/40 bg-white/15 text-foreground"
                    : "border-border text-muted-foreground"
                }`}
              >
                All
              </button>
              {PROMPT_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCategory(c)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] ${
                    category === c
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>

            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {filtered.map((p) => (
                <div
                  key={p.id}
                  className="flex items-start justify-between gap-2 rounded-xl border border-border bg-[#1a1a1a] p-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-foreground">{p.title}</span>
                      <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-muted-foreground">
                        {p.category}
                      </span>
                    </div>
                    {p.description && (
                      <p className="mt-0.5 text-[11px] text-muted-foreground">{p.description}</p>
                    )}
                    <p className="mt-1 line-clamp-2 text-[11px] text-foreground/80">
                      {p.templateText}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!p.isBuiltIn && (
                      <>
                        <button
                          type="button"
                          onClick={() => void onUpdatePrompt(p.id, { isFavorite: !p.isFavorite })}
                          aria-label="Toggle favorite"
                          className="rounded p-1 text-muted-foreground hover:text-amber-300"
                        >
                          <Star className={`h-3.5 w-3.5 ${p.isFavorite ? "fill-amber-300 text-amber-300" : ""}`} />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeletePrompt(p.id)}
                          aria-label="Delete template"
                          className="rounded p-1 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => handleUsePrompt(p)}
                      className="rounded-lg border border-border bg-[#262626] px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-[#323232]"
                    >
                      Use
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
    </>
  );

  if (embedded) {
    return <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">{body}</div>;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-2xl rounded-2xl max-h-[82vh] overflow-y-auto">
        {body}
      </DialogContent>
    </Dialog>
  );
}

