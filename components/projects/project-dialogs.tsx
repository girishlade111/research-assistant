"use client";

import { useState } from "react";
import { Plus, Trash2, Archive, ArchiveRestore, Star, Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  WORKSPACE_TYPES,
  type ProjectRecord,
  type ProjectTemplateDefinition,
  type WorkspaceRecord,
  type WorkspaceType,
} from "@/lib/core/projects";

const COLOR_SWATCHES = [
  "#3b82f6",
  "#10b981",
  "#8b5cf6",
  "#f59e0b",
  "#ec4899",
  "#0ea5e9",
  "#71717a",
] as const;

export function CreateProjectDialog({
  open,
  onOpenChange,
  templates,
  workspaces,
  activeWorkspaceId,
  busy,
  error,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: ProjectTemplateDefinition[];
  workspaces: WorkspaceRecord[];
  activeWorkspaceId: string | null;
  busy: boolean;
  error: string | null;
  onCreate: (input: {
    name: string;
    description?: string;
    color?: string;
    tags?: string[];
    templateId?: string;
    workspaceId?: string;
    customInstructions?: string;
  }) => Promise<ProjectRecord | null>;
}) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [templateId, setTemplateId] = useState<string>("blank");
  const [workspaceId, setWorkspaceId] = useState<string>(activeWorkspaceId ?? "");
  const [color, setColor] = useState<string>("#3b82f6");
  const [tagsRaw, setTagsRaw] = useState("");
  const [instructions, setInstructions] = useState("");

  const effectiveWsId = workspaceId || activeWorkspaceId || workspaces[0]?.id || "";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const created = await onCreate({
      name: name.trim(),
      description: description.trim(),
      templateId,
      workspaceId: effectiveWsId || undefined,
      color,
      tags: tagsRaw
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      customInstructions: instructions.trim() || undefined,
    });
    if (created) {
      setName("");
      setDescription("");
      setTagsRaw("");
      setInstructions("");
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-xl rounded-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Create New Project
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Organize conversations, deep research runs, notes, files, and AI instructions inside a project.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </p>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="space-y-1">
            <label className="block font-medium text-foreground">Project Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Distributed Consensus Research"
              className="w-full rounded-xl border border-border bg-[#1b1b1b] px-3 py-2 text-xs text-foreground"
            />
          </div>

          <div className="space-y-1">
            <label className="block font-medium text-foreground">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Scope and purpose..."
              className="w-full rounded-xl border border-border bg-[#1b1b1b] px-3 py-2 text-xs text-foreground"
            />
          </div>

          <div className="space-y-1.5">
            <span className="block font-medium text-foreground">Workspace</span>
            <div className="flex flex-wrap gap-1.5">
              {workspaces.map((ws) => (
                <button
                  key={ws.id}
                  type="button"
                  onClick={() => setWorkspaceId(ws.id)}
                  aria-pressed={effectiveWsId === ws.id}
                  className={`rounded-full border px-2.5 py-1 text-[11px] ${
                    effectiveWsId === ws.id
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {ws.name}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <span className="block font-medium text-foreground">Template</span>
            <div className="grid grid-cols-2 gap-1.5 max-h-40 overflow-y-auto pr-1">
              {templates.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => {
                    setTemplateId(tpl.id);
                    setColor(tpl.color);
                  }}
                  aria-pressed={templateId === tpl.id}
                  className={`rounded-xl border p-2 text-left transition-colors ${
                    templateId === tpl.id
                      ? "border-white/40 bg-white/12 text-foreground"
                      : "border-border bg-[#1b1b1b] text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <p className="font-medium text-[11px] text-foreground truncate">{tpl.name}</p>
                  <p className="text-[10px] line-clamp-1">{tpl.description}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <span className="block font-medium text-foreground">Color</span>
              <div className="flex items-center gap-1.5 pt-1">
                {COLOR_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Select color ${swatch}`}
                    onClick={() => setColor(swatch)}
                    className={`h-6 w-6 rounded-full border ${
                      color === swatch ? "border-white scale-110" : "border-transparent opacity-75"
                    }`}
                    style={{ backgroundColor: swatch }}
                  />
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label className="block font-medium text-foreground">Tags (comma-separated)</label>
              <input
                type="text"
                value={tagsRaw}
                onChange={(e) => setTagsRaw(e.target.value)}
                placeholder="rust, security, 2026"
                className="w-full rounded-xl border border-border bg-[#1b1b1b] px-3 py-1.5 text-xs text-foreground"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-medium text-foreground">Initial Instructions (optional)</label>
            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Prioritize primary documentation and include benchmark metrics..."
              className="w-full rounded-xl border border-border bg-[#1b1b1b] p-2 text-xs text-foreground"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-full border border-border px-4 py-1.5 text-xs text-muted-foreground"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !name.trim()}
              className="inline-flex items-center gap-1 rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Project</span>
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function WorkspaceManagerDialog({
  open,
  onOpenChange,
  workspaces,
  activeWorkspace,
  busy,
  error,
  onCreateWorkspace,
  onUpdateWorkspace,
  onDeleteWorkspace,
  onSelectWorkspace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaces: WorkspaceRecord[];
  activeWorkspace: WorkspaceRecord | null;
  busy: boolean;
  error: string | null;
  onCreateWorkspace: (input: {
    name: string;
    description?: string;
    workspaceType?: WorkspaceType;
  }) => Promise<WorkspaceRecord | null>;
  onUpdateWorkspace: (
    id: string,
    patch: Partial<{
      name: string;
      description: string;
      favorite: boolean;
      isDefault: boolean;
      archived: boolean;
      preferences: { defaultInstructions?: string };
    }>
  ) => Promise<WorkspaceRecord | null>;
  onDeleteWorkspace: (id: string) => Promise<boolean>;
  onSelectWorkspace: (id: string) => void;
}) {
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<WorkspaceType>("personal");
  const [editInstr, setEditInstr] = useState(
    activeWorkspace?.preferences.defaultInstructions ?? ""
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-xl rounded-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Manage Workspaces
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Create personal workspaces, configure default workspace instructions, and switch scopes cleanly.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="space-y-4 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newName.trim()) return;
              const created = await onCreateWorkspace({
                name: newName.trim(),
                workspaceType: newType,
              });
              if (created) setNewName("");
            }}
            className="space-y-2 rounded-xl border border-border bg-[#1b1b1b] p-3"
          >
            <p className="font-medium text-foreground">Create Workspace</p>
            <div className="flex gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="New workspace name..."
                className="flex-1 rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
              />
              <button
                type="submit"
                disabled={busy || !newName.trim()}
                className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
              >
                Create
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {WORKSPACE_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setNewType(t)}
                  aria-pressed={newType === t}
                  className={`rounded-md border px-2 py-0.5 text-[10px] capitalize ${
                    newType === t
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {t.replace(/_/g, " ")}
                </button>
              ))}
            </div>
          </form>

          {activeWorkspace && (
            <div className="space-y-2 rounded-xl border border-border bg-[#1b1b1b] p-3">
              <p className="font-medium text-foreground">
                Active Workspace Instructions ({activeWorkspace.name})
              </p>
              <textarea
                rows={2}
                value={editInstr}
                onChange={(e) => setEditInstr(e.target.value)}
                placeholder="Default instructions inherited by projects inside this workspace..."
                className="w-full rounded-lg border border-border bg-[#151515] p-2 text-xs text-foreground"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onUpdateWorkspace(activeWorkspace.id, {
                    preferences: { defaultInstructions: editInstr },
                  })
                }
                className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1 text-xs text-foreground hover:bg-white/10"
              >
                <Check className="h-3.5 w-3.5" />
                <span>Save Workspace Instructions</span>
              </button>
            </div>
          )}

          <div className="space-y-1.5">
            {workspaces.map((ws) => (
              <div
                key={ws.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border bg-[#1b1b1b] p-2.5"
              >
                <button
                  type="button"
                  onClick={() => onSelectWorkspace(ws.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="font-medium text-foreground truncate">
                    {ws.name} {ws.isDefault ? "(Default)" : ""}
                  </p>
                  <p className="text-[10px] text-muted-foreground capitalize">
                    {ws.workspaceType.replace(/_/g, " ")}
                  </p>
                </button>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateWorkspace(ws.id, { favorite: !ws.favorite })
                    }
                    title="Favorite workspace"
                    className="rounded p-1 text-muted-foreground hover:text-amber-400"
                  >
                    <Star className={`h-3.5 w-3.5 ${ws.favorite ? "fill-amber-400 text-amber-400" : ""}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateWorkspace(ws.id, { archived: !ws.archived })
                    }
                    title={ws.archived ? "Restore" : "Archive"}
                    className="rounded p-1 text-muted-foreground hover:text-foreground"
                  >
                    {ws.archived ? (
                      <ArchiveRestore className="h-3.5 w-3.5" />
                    ) : (
                      <Archive className="h-3.5 w-3.5" />
                    )}
                  </button>
                  {!ws.isDefault && (
                    <button
                      type="button"
                      onClick={() => void onDeleteWorkspace(ws.id)}
                      title="Delete workspace"
                      className="rounded p-1 text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ImportProjectDialog({
  open,
  onOpenChange,
  busy,
  error,
  onImport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
  error: string | null;
  onImport: (rawJson: string) => Promise<ProjectRecord | null>;
}) {
  const [rawJson, setRawJson] = useState("");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-lg rounded-2xl">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Import Project Bundle
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Paste a credential-free `resagent-project-v1` JSON export bundle. New IDs are generated cleanly under your ownership.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <textarea
          rows={8}
          value={rawJson}
          onChange={(e) => setRawJson(e.target.value)}
          placeholder='{"schemaVersion": "resagent-project-v1", ...}'
          className="w-full rounded-xl border border-border bg-[#171717] p-3 font-mono text-xs text-foreground"
        />
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-full border border-border px-4 py-1.5 text-xs text-muted-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !rawJson.trim()}
            onClick={async () => {
              const imported = await onImport(rawJson.trim());
              if (imported) {
                setRawJson("");
                onOpenChange(false);
              }
            }}
            className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
          >
            Validate & Import
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
