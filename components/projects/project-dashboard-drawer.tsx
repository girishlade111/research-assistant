"use client";

import { useState } from "react";
import {
  Archive,
  ArchiveRestore,
  CopyPlus,
  Download,
  ExternalLink,
  FileText,
  FolderPlus,
  Link2,
  Pin,
  Plus,
  Search,
  Star,
  StickyNote,
  Trash2,
  Upload,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ConversationSummary } from "@/lib/core/contracts";
import type {
  ProjectActivityRecord,
  ProjectCollectionItemRecord,
  ProjectCollectionRecord,
  ProjectFileRefRecord,
  ProjectFolderRecord,
  ProjectNoteRecord,
  ProjectRecord,
  ProjectSavedSourceRecord,
  ProjectSearchHit,
  ProjectSettings,
  ProjectStats,
  ResolvedProjectSettings,
} from "@/lib/core/projects";
import { RESEARCH_PRESET_IDS, type ResearchPresetId } from "@/lib/core/research";
import type { ProjectSelectionState } from "@/hooks/use-projects";

type DashboardTab =
  | "overview"
  | "conversations"
  | "files"
  | "notes"
  | "sources"
  | "collections"
  | "search"
  | "settings";

interface ProjectDashboardDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  project: ProjectRecord | null;
  stats: ProjectStats | null;
  effectiveSettings: ResolvedProjectSettings | null;
  folders: ProjectFolderRecord[];
  files: ProjectFileRefRecord[];
  notes: ProjectNoteRecord[];
  savedSources: ProjectSavedSourceRecord[];
  collections: ProjectCollectionRecord[];
  collectionItems: ProjectCollectionItemRecord[];
  activity: ProjectActivityRecord[];
  conversations: ConversationSummary[];
  selection: ProjectSelectionState;
  busy: boolean;
  error: string | null;
  onToggleSelection: (kind: keyof ProjectSelectionState, id: string) => void;
  onSelectConversation: (conv: ConversationSummary) => void;
  onStartNewProjectChat: () => void;
  onStartNewProjectResearch: () => void;
  onUpdateProject: (
    projectId: string,
    patch: Partial<{
      name: string;
      description: string;
      favorite: boolean;
      pinned: boolean;
      archived: boolean;
      settings: Partial<ProjectSettings>;
    }>
  ) => Promise<ProjectRecord | null>;
  onDuplicateProject: (projectId: string) => Promise<ProjectRecord | null>;
  onDeleteProject: (projectId: string) => Promise<boolean>;
  onMutateResource: (
    url: string,
    method: "POST" | "PATCH" | "DELETE",
    body?: unknown
  ) => Promise<unknown>;
  onLoadCollectionItems: (
    projectId: string,
    collectionId: string
  ) => Promise<ProjectCollectionItemRecord[]>;
  onSearchProject: (
    projectId: string,
    query: string,
    workspaceScope?: boolean
  ) => Promise<ProjectSearchHit[]>;
  onUploadProjectFile: (file: File) => Promise<void>;
}

export function ProjectDashboardDrawer({
  open,
  onOpenChange,
  project,
  stats,
  effectiveSettings,
  folders,
  files,
  notes,
  savedSources,
  collections,
  collectionItems,
  activity,
  conversations,
  selection,
  busy,
  error,
  onToggleSelection,
  onSelectConversation,
  onStartNewProjectChat,
  onStartNewProjectResearch,
  onUpdateProject,
  onDuplicateProject,
  onDeleteProject,
  onMutateResource,
  onLoadCollectionItems,
  onSearchProject,
  onUploadProjectFile,
}: ProjectDashboardDrawerProps) {
  const [tab, setTab] = useState<DashboardTab>("overview");
  const [activeFolderId, setActiveFolderId] = useState<string | null>(null);
  const [folderName, setFolderName] = useState("");
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceTitle, setSourceTitle] = useState("");
  const [sourceNote, setSourceNote] = useState("");
  const [colName, setColName] = useState("");
  const [selectedColId, setSelectedColId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchWorkspaceScope, setSearchWorkspaceScope] = useState(false);
  const [searchHits, setSearchHits] = useState<ProjectSearchHit[]>([]);
  const [customInstructions, setCustomInstructions] = useState("");
  const [objective, setObjective] = useState("");
  const [preferredDomains, setPreferredDomains] = useState("");

  if (!project) return null;

  const projectConversations = conversations.filter((c) => c.projectId === project.id);
  const visibleFiles = activeFolderId
    ? files.filter((f) => f.folderId === activeFolderId)
    : files;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-5xl rounded-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
            <span
              className="inline-block h-3 w-3 rounded-full shrink-0"
              style={{ backgroundColor: project.color || "#3b82f6" }}
            />
            <span className="truncate">{project.name}</span>
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            {project.description || "Project workspace dashboard for organized research, files, notes, sources, and instructions."}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
            {error}
          </p>
        )}

        <div className="space-y-4 text-xs">
          {/* Action Toolbar + Stats */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#1a1a1a] p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  onStartNewProjectChat();
                  onOpenChange(false);
                }}
                className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#171717]"
              >
                New Chat
              </button>
              <button
                type="button"
                onClick={() => {
                  onStartNewProjectResearch();
                  onOpenChange(false);
                }}
                className="rounded-full border border-border bg-[#252525] px-3 py-1 text-[11px] font-medium text-foreground hover:bg-[#2f2f2f]"
              >
                New Research
              </button>
              <a
                href={`/api/projects/${encodeURIComponent(project.id)}/export`}
                download
                className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <Download className="h-3 w-3" />
                <span>Export JSON</span>
              </a>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onUpdateProject(project.id, { favorite: !project.favorite })
                }
                title="Favorite project"
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-amber-400"
              >
                <Star className={`h-3.5 w-3.5 ${project.favorite ? "fill-amber-400 text-amber-400" : ""}`} />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onUpdateProject(project.id, { pinned: !project.pinned })
                }
                title="Pin project"
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground"
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onDuplicateProject(project.id)}
                title="Duplicate project"
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground"
              >
                <CopyPlus className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onUpdateProject(project.id, { archived: !project.archived })
                }
                title={project.archived ? "Restore project" : "Archive project"}
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-foreground"
              >
                {project.archived ? (
                  <ArchiveRestore className="h-3.5 w-3.5" />
                ) : (
                  <Archive className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const ok = await onDeleteProject(project.id);
                  if (ok) onOpenChange(false);
                }}
                title="Delete project safely"
                className="rounded-lg border border-border p-1.5 text-muted-foreground hover:text-destructive"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {stats && (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
              {[
                { label: "Chats", val: stats.conversationCount },
                { label: "Research", val: stats.researchRunCount },
                { label: "Completed", val: stats.completedResearchCount },
                { label: "Files", val: stats.fileCount },
                { label: "Sources", val: stats.savedSourceCount },
                { label: "Notes", val: stats.noteCount },
              ].map((st) => (
                <div
                  key={st.label}
                  className="rounded-xl border border-border bg-[#1b1b1b] px-2.5 py-2 text-center"
                >
                  <p className="text-sm font-semibold text-foreground">{st.val}</p>
                  <p className="text-[10px] text-muted-foreground">{st.label}</p>
                </div>
              ))}
            </div>
          )}

          {/* Navigation Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-border pb-2" role="tablist">
            {(
              [
                { id: "overview", label: "Overview" },
                { id: "conversations", label: `Conversations (${projectConversations.length})` },
                { id: "files", label: `Files (${files.length})` },
                { id: "notes", label: `Notes (${notes.length})` },
                { id: "sources", label: `Sources (${savedSources.length})` },
                { id: "collections", label: `Collections (${collections.length})` },
                { id: "search", label: "Search" },
                { id: "settings", label: "Settings & Instructions" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => {
                  setTab(t.id);
                  if (t.id === "settings") {
                    setCustomInstructions(project.settings.instructions.customInstructions ?? "");
                    setObjective(project.settings.instructions.objective ?? "");
                    setPreferredDomains(
                      (project.settings.research.preferredDomains ?? []).join(", ")
                    );
                  }
                }}
                className={`rounded-lg px-2.5 py-1 text-xs transition-colors ${
                  tab === t.id
                    ? "bg-white/15 font-medium text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === "overview" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-border bg-[#1b1b1b] p-3">
                <p className="font-medium text-foreground">Active Project Settings & Instructions</p>
                <p className="text-[11px] text-muted-foreground">
                  Effective preset: {effectiveSettings?.preset ?? "standard"} ({effectiveSettings?.sources.preset ?? "default"})
                </p>
                <p className="text-[11px] text-muted-foreground">
                  Effective model: {effectiveSettings?.model ?? "auto"} ({effectiveSettings?.sources.model ?? "default"})
                </p>
                {project.settings.instructions.customInstructions && (
                  <p className="rounded-lg bg-[#151515] p-2 text-[11px] text-foreground">
                    {project.settings.instructions.customInstructions}
                  </p>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-border bg-[#1b1b1b] p-3">
                <p className="font-medium text-foreground">Recent Activity</p>
                {activity.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">No recorded activity yet.</p>
                ) : (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {activity.slice(0, 8).map((act) => (
                      <div key={act.id} className="text-[11px]">
                        <p className="text-foreground">{act.summary}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {act.actionType} · {act.createdAt.slice(0, 19).replace("T", " ")}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "conversations" && (
            <div className="space-y-2">
              {projectConversations.length === 0 ? (
                <p className="rounded-xl border border-border bg-[#1b1b1b] p-3 text-muted-foreground">
                  No conversations belong to this project yet. Use New Chat to start one or move a chat from the API.
                </p>
              ) : (
                projectConversations.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-[#1b1b1b] p-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(c);
                        onOpenChange(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="font-medium text-foreground truncate">{c.title}</p>
                      <p className="text-[10px] text-muted-foreground">
                        {c.workflowMode} · {c.messageCount} messages
                      </p>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void onMutateResource(
                          `/api/projects/${encodeURIComponent(project.id)}/conversations`,
                          "POST",
                          { conversationId: c.id, detach: true }
                        )
                      }
                      className="rounded-lg border border-border px-2.5 py-1 text-[10px] text-muted-foreground hover:text-foreground"
                    >
                      Detach
                    </button>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === "files" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!folderName.trim()) return;
                    await onMutateResource(
                      `/api/projects/${encodeURIComponent(project.id)}/folders`,
                      "POST",
                      { name: folderName.trim(), parentFolderId: activeFolderId }
                    );
                    setFolderName("");
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={folderName}
                    onChange={(e) => setFolderName(e.target.value)}
                    placeholder="New folder name..."
                    className="rounded-lg border border-border bg-[#171717] px-2.5 py-1 text-xs text-foreground"
                  />
                  <button
                    type="submit"
                    disabled={busy || !folderName.trim()}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-[#262626] px-2.5 py-1 text-xs"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    <span>Add Folder</span>
                  </button>
                </form>

                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#171717]">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload File</span>
                  <input
                    type="file"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void onUploadProjectFile(f);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setActiveFolderId(null)}
                  className={`rounded-md border px-2 py-0.5 text-[10px] ${
                    activeFolderId === null
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  All Files ({files.length})
                </button>
                {folders.map((fld) => (
                  <button
                    key={fld.id}
                    type="button"
                    onClick={() => setActiveFolderId(fld.id)}
                    className={`rounded-md border px-2 py-0.5 text-[10px] ${
                      activeFolderId === fld.id
                        ? "border-white/40 bg-white/15 text-foreground"
                        : "border-border text-muted-foreground"
                    }`}
                  >
                    {fld.name}
                  </button>
                ))}
              </div>

              {visibleFiles.map((f) => {
                const inContext = selection.selectedAttachmentIds.includes(f.attachmentId);
                return (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border bg-[#1b1b1b] p-2.5"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground">{f.displayName}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {f.modality} · {(f.sizeBytes / 1024).toFixed(1)} KB · {f.processingState}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleSelection("selectedAttachmentIds", f.attachmentId)}
                        aria-pressed={inContext}
                        className={`rounded-md border px-2 py-0.5 text-[10px] ${
                          inContext
                            ? "border-white/40 bg-white/15 text-foreground"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {inContext ? "In Context" : "Use in Context"}
                      </button>
                      <a
                        href={`/api/attachments/${encodeURIComponent(f.attachmentId)}?download=1`}
                        className="rounded-md border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                      >
                        Download
                      </a>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void onMutateResource(
                            `/api/projects/${encodeURIComponent(project.id)}/files?fileId=${encodeURIComponent(f.id)}`,
                            "DELETE"
                          )
                        }
                        className="rounded-md border border-border p-1 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === "notes" && (
            <div className="space-y-3">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!noteTitle.trim()) return;
                  if (editingNoteId) {
                    await onMutateResource(
                      `/api/projects/${encodeURIComponent(project.id)}/notes`,
                      "PATCH",
                      { id: editingNoteId, title: noteTitle.trim(), contentMarkdown: noteBody }
                    );
                    setEditingNoteId(null);
                  } else {
                    await onMutateResource(
                      `/api/projects/${encodeURIComponent(project.id)}/notes`,
                      "POST",
                      { title: noteTitle.trim(), contentMarkdown: noteBody }
                    );
                  }
                  setNoteTitle("");
                  setNoteBody("");
                }}
                className="space-y-2 rounded-xl border border-border bg-[#1a1a1a] p-3"
              >
                <input
                  type="text"
                  value={noteTitle}
                  onChange={(e) => setNoteTitle(e.target.value)}
                  placeholder="Note title..."
                  className="w-full rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                />
                <textarea
                  rows={4}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Markdown note content..."
                  className="w-full rounded-lg border border-border bg-[#151515] p-2.5 font-mono text-xs text-foreground"
                />
                <div className="flex justify-end gap-2">
                  {editingNoteId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingNoteId(null);
                        setNoteTitle("");
                        setNoteBody("");
                      }}
                      className="rounded-full border border-border px-3 py-1 text-xs text-muted-foreground"
                    >
                      Cancel Edit
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={busy || !noteTitle.trim()}
                    className="rounded-full bg-white px-4 py-1 text-xs font-semibold text-[#171717] disabled:opacity-50"
                  >
                    {editingNoteId ? "Save Note" : "Create Note"}
                  </button>
                </div>
              </form>

              {notes.map((n) => {
                const inContext = selection.selectedNoteIds.includes(n.id);
                return (
                  <div
                    key={n.id}
                    className="space-y-1.5 rounded-xl border border-border bg-[#1b1b1b] p-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <StickyNote className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <p className="font-medium text-foreground truncate">{n.title}</p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onToggleSelection("selectedNoteIds", n.id)}
                          aria-pressed={inContext}
                          className={`rounded-md border px-2 py-0.5 text-[10px] ${
                            inContext
                              ? "border-white/40 bg-white/15 text-foreground"
                              : "border-border text-muted-foreground"
                          }`}
                        >
                          {inContext ? "In Context" : "Use in Context"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingNoteId(n.id);
                            setNoteTitle(n.title);
                            setNoteBody(n.contentMarkdown);
                          }}
                          className="rounded-md border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void onMutateResource(
                              `/api/projects/${encodeURIComponent(project.id)}/notes?noteId=${encodeURIComponent(n.id)}`,
                              "DELETE"
                            )
                          }
                          className="rounded-md border border-border p-1 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                    {n.contentMarkdown && (
                      <p className="whitespace-pre-wrap text-[11px] text-muted-foreground line-clamp-3">
                        {n.contentMarkdown}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {tab === "sources" && (
            <div className="space-y-3">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!sourceUrl.trim()) return;
                  await onMutateResource(
                    `/api/projects/${encodeURIComponent(project.id)}/sources`,
                    "POST",
                    {
                      url: sourceUrl.trim(),
                      title: sourceTitle.trim() || undefined,
                      annotation: sourceNote.trim() || undefined,
                    }
                  );
                  setSourceUrl("");
                  setSourceTitle("");
                  setSourceNote("");
                }}
                className="grid gap-2 rounded-xl border border-border bg-[#1a1a1a] p-3 sm:grid-cols-2"
              >
                <input
                  type="url"
                  required
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://example.org/spec"
                  className="rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                />
                <input
                  type="text"
                  value={sourceTitle}
                  onChange={(e) => setSourceTitle(e.target.value)}
                  placeholder="Source title (optional)"
                  className="rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                />
                <input
                  type="text"
                  value={sourceNote}
                  onChange={(e) => setSourceNote(e.target.value)}
                  placeholder="Annotation or context note (optional)"
                  className="rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground sm:col-span-2"
                />
                <button
                  type="submit"
                  disabled={busy || !sourceUrl.trim()}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] sm:w-fit"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Save Source Reference</span>
                </button>
              </form>

              {savedSources.map((s) => {
                const inContext = selection.selectedSourceIds.includes(s.id);
                return (
                  <div
                    key={s.id}
                    className="flex items-start justify-between gap-2 rounded-xl border border-border bg-[#1b1b1b] p-3"
                  >
                    <div className="min-w-0 flex-1">
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-foreground hover:underline"
                      >
                        <Link2 className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{s.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                      <p className="text-[10px] text-muted-foreground">
                        {s.domain} · {s.retrievalStatus}
                      </p>
                      {s.annotation && (
                        <p className="mt-1 text-[11px] text-muted-foreground">{s.annotation}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onToggleSelection("selectedSourceIds", s.id)}
                        aria-pressed={inContext}
                        className={`rounded-md border px-2 py-0.5 text-[10px] ${
                          inContext
                            ? "border-white/40 bg-white/15 text-foreground"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {inContext ? "In Context" : "Use in Context"}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void onMutateResource(
                            `/api/projects/${encodeURIComponent(project.id)}/sources?sourceId=${encodeURIComponent(s.id)}`,
                            "DELETE"
                          )
                        }
                        className="rounded-md border border-border p-1 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {tab === "collections" && (
            <div className="space-y-3">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!colName.trim()) return;
                  await onMutateResource(
                    `/api/projects/${encodeURIComponent(project.id)}/collections`,
                    "POST",
                    { name: colName.trim() }
                  );
                  setColName("");
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={colName}
                  onChange={(e) => setColName(e.target.value)}
                  placeholder="Create collection (e.g. Core Primary Evidence)..."
                  className="flex-1 rounded-lg border border-border bg-[#171717] px-3 py-1.5 text-xs text-foreground"
                />
                <button
                  type="submit"
                  disabled={busy || !colName.trim()}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717]"
                >
                  Create
                </button>
              </form>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  {collections.map((c) => (
                    <div
                      key={c.id}
                      className="flex items-center justify-between rounded-xl border border-border bg-[#1b1b1b] p-2.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedColId(c.id);
                          void onLoadCollectionItems(project.id, c.id);
                        }}
                        className="flex-1 text-left"
                      >
                        <p className="font-medium text-foreground">{c.name}</p>
                        <p className="text-[10px] text-muted-foreground">
                          {c.itemCount ?? 0} item(s)
                        </p>
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void onMutateResource(
                            `/api/projects/${encodeURIComponent(project.id)}/collections?collectionId=${encodeURIComponent(c.id)}`,
                            "DELETE"
                          )
                        }
                        className="rounded p-1 text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>

                {selectedColId && (
                  <div className="space-y-2 rounded-xl border border-border bg-[#1a1a1a] p-3">
                    <p className="font-medium text-foreground">Collection Items</p>
                    {collectionItems.length === 0 ? (
                      <p className="text-[11px] text-muted-foreground">No items in this collection yet.</p>
                    ) : (
                      collectionItems.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-center justify-between rounded-lg border border-border bg-[#151515] px-2.5 py-1.5"
                        >
                          <span className="truncate">
                            [{it.itemType}] {it.title}
                          </span>
                          <button
                            type="button"
                            onClick={async () => {
                              await onMutateResource(
                                `/api/projects/${encodeURIComponent(project.id)}/collections?collectionId=${encodeURIComponent(selectedColId)}&itemId=${encodeURIComponent(it.id)}`,
                                "DELETE"
                              );
                              await onLoadCollectionItems(project.id, selectedColId);
                            }}
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "search" && (
            <div className="space-y-3">
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const hits = await onSearchProject(
                    project.id,
                    searchQuery,
                    searchWorkspaceScope
                  );
                  setSearchHits(hits);
                }}
                className="flex flex-wrap gap-2"
              >
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search notes, sources, files, chats, research..."
                  className="flex-1 min-w-[200px] rounded-xl border border-border bg-[#171717] px-3 py-1.5 text-xs text-foreground"
                />
                <button
                  type="button"
                  onClick={() => setSearchWorkspaceScope((v) => !v)}
                  aria-pressed={searchWorkspaceScope}
                  className={`rounded-xl border px-3 py-1.5 text-xs ${
                    searchWorkspaceScope
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground"
                  }`}
                >
                  {searchWorkspaceScope ? "Workspace Scope" : "Project Only"}
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-xl bg-white px-4 py-1.5 text-xs font-semibold text-[#171717]"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Search</span>
                </button>
              </form>

              <div className="space-y-1.5">
                {searchHits.map((hit, idx) => (
                  <div
                    key={`${hit.resourceType}-${hit.resourceId}-${idx}`}
                    className="rounded-xl border border-border bg-[#1b1b1b] p-2.5"
                  >
                    <p className="font-medium text-foreground">
                      [{hit.resourceType}] {hit.title}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{hit.snippet}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "settings" && (
            <div className="space-y-3">
              <div className="space-y-1">
                <label className="block font-medium text-foreground">Project Objective</label>
                <input
                  type="text"
                  value={objective}
                  onChange={(e) => setObjective(e.target.value)}
                  className="w-full rounded-xl border border-border bg-[#171717] px-3 py-1.5 text-xs text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium text-foreground">
                  Custom Project Instructions
                </label>
                <textarea
                  rows={3}
                  value={customInstructions}
                  onChange={(e) => setCustomInstructions(e.target.value)}
                  className="w-full rounded-xl border border-border bg-[#171717] p-2.5 text-xs text-foreground"
                />
              </div>
              <div className="space-y-1">
                <label className="block font-medium text-foreground">
                  Default Research Preset Override
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {RESEARCH_PRESET_IDS.map((pid) => (
                    <button
                      key={pid}
                      type="button"
                      onClick={() =>
                        void onUpdateProject(project.id, {
                          settings: { research: { defaultPreset: pid as ResearchPresetId } },
                        })
                      }
                      className={`rounded-full border px-2.5 py-0.5 text-[10px] capitalize ${
                        project.settings.research.defaultPreset === pid
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {pid}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <label className="block font-medium text-foreground">
                  Preferred Domains (comma-separated)
                </label>
                <input
                  type="text"
                  value={preferredDomains}
                  onChange={(e) => setPreferredDomains(e.target.value)}
                  className="w-full rounded-xl border border-border bg-[#171717] px-3 py-1.5 text-xs text-foreground"
                />
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void onUpdateProject(project.id, {
                    settings: {
                      instructions: {
                        objective: objective.trim() || undefined,
                        customInstructions: customInstructions.trim() || undefined,
                      },
                      research: {
                        preferredDomains: preferredDomains
                          .split(",")
                          .map((d) => d.trim())
                          .filter(Boolean),
                      },
                    },
                  })
                }
                className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
              >
                Save Project Settings
              </button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
