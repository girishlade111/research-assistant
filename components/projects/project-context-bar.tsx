"use client";

import { Folder, LayoutDashboard, X, FileText, StickyNote, Link2 } from "lucide-react";
import type {
  ProjectFileRefRecord,
  ProjectNoteRecord,
  ProjectRecord,
  ProjectSavedSourceRecord,
  ResolvedProjectSettings,
  WorkspaceRecord,
} from "@/lib/core/projects";
import type { ProjectSelectionState } from "@/hooks/use-projects";

interface ProjectContextBarProps {
  workspace: WorkspaceRecord | null;
  project: ProjectRecord;
  effectiveSettings: ResolvedProjectSettings | null;
  files: ProjectFileRefRecord[];
  notes: ProjectNoteRecord[];
  savedSources: ProjectSavedSourceRecord[];
  selection: ProjectSelectionState;
  onToggleSelection: (kind: keyof ProjectSelectionState, id: string) => void;
  onOpenDashboard: () => void;
  onExitProject: () => void;
}

export function ProjectContextBar({
  workspace,
  project,
  effectiveSettings,
  files,
  notes,
  savedSources,
  selection,
  onToggleSelection,
  onOpenDashboard,
  onExitProject,
}: ProjectContextBarProps) {
  const totalSelected =
    selection.selectedAttachmentIds.length +
    selection.selectedNoteIds.length +
    selection.selectedSourceIds.length +
    selection.selectedResearchIds.length;

  return (
    <div className="mb-2.5 rounded-2xl border border-border bg-[#212121] p-2.5 text-xs text-foreground">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Folder
            className="h-4 w-4 shrink-0"
            style={{ color: project.color || "#3b82f6" }}
          />
          <span className="font-medium truncate">{project.name}</span>
          {workspace && (
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-muted-foreground">
              {workspace.name}
            </span>
          )}
          {effectiveSettings && (
            <span className="hidden sm:inline text-[10px] text-muted-foreground">
              Preset: {effectiveSettings.preset} · Selected context items: {totalSelected}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenDashboard}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-[#181818] px-2.5 py-1 text-[11px] hover:bg-[#2a2a2a]"
          >
            <LayoutDashboard className="h-3 w-3" />
            <span>Dashboard</span>
          </button>
          <button
            type="button"
            onClick={onExitProject}
            title="Switch to standalone mode"
            aria-label="Exit active project scope"
            className="inline-flex h-6 w-6 items-center justify-center rounded-full text-muted-foreground hover:bg-white/10 hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {(files.length > 0 || notes.length > 0 || savedSources.length > 0) && (
        <div className="mt-2 flex flex-wrap gap-1 border-t border-border/60 pt-2">
          {files.slice(0, 4).map((f) => {
            const active = selection.selectedAttachmentIds.includes(f.attachmentId);
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onToggleSelection("selectedAttachmentIds", f.attachmentId)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
                  active
                    ? "border-white/40 bg-white/15 text-foreground"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                <FileText className="h-2.5 w-2.5" />
                <span className="max-w-[120px] truncate">{f.displayName}</span>
              </button>
            );
          })}
          {notes.slice(0, 4).map((n) => {
            const active = selection.selectedNoteIds.includes(n.id);
            return (
              <button
                key={n.id}
                type="button"
                onClick={() => onToggleSelection("selectedNoteIds", n.id)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
                  active
                    ? "border-white/40 bg-white/15 text-foreground"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                <StickyNote className="h-2.5 w-2.5" />
                <span className="max-w-[120px] truncate">{n.title}</span>
              </button>
            );
          })}
          {savedSources.slice(0, 4).map((s) => {
            const active = selection.selectedSourceIds.includes(s.id);
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onToggleSelection("selectedSourceIds", s.id)}
                aria-pressed={active}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] ${
                  active
                    ? "border-white/40 bg-white/15 text-foreground"
                    : "border-border text-muted-foreground hover:text-foreground"
                }`}
              >
                <Link2 className="h-2.5 w-2.5" />
                <span className="max-w-[120px] truncate">{s.title}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
