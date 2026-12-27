"use client";

import { useState } from "react";
import {
  Archive,
  ArchiveRestore,
  CopyPlus,
  Database,
  FileText,
  Layers,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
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
import type {
  KnowledgeActivityRecord,
  KnowledgeAnalysisOperation,
  KnowledgeBaseRecord,
  KnowledgeBaseStats,
  KnowledgeChunkRecord,
  KnowledgeCitationRecord,
  KnowledgeDocumentRecord,
  KnowledgeRetrievalTrace,
  KnowledgeScope,
  KnowledgeSearchHit,
  KnowledgeSourceType,
  RetrievalStrategy,
} from "@/lib/core/knowledge";
import type { EmbeddingModelDescriptor } from "@/lib/engine/knowledge/embeddings";
import type { ProjectNoteRecord, ProjectSavedSourceRecord } from "@/lib/core/projects";
import type { KnowledgeContextSelection } from "@/hooks/use-knowledge";

type DrawerTab = "overview" | "documents" | "chunks" | "search" | "analyze" | "settings";

interface KnowledgeDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  knowledgeBases: KnowledgeBaseRecord[];
  embeddingModels: EmbeddingModelDescriptor[];
  activeKb: KnowledgeBaseRecord | null;
  stats: KnowledgeBaseStats | null;
  documents: KnowledgeDocumentRecord[];
  activity: KnowledgeActivityRecord[];
  searchHits: KnowledgeSearchHit[];
  lastTrace: KnowledgeRetrievalTrace | null;
  contextSelection: KnowledgeContextSelection;
  projectId?: string | null;
  workspaceId?: string | null;
  projectNotes?: ProjectNoteRecord[];
  projectSources?: ProjectSavedSourceRecord[];
  busy: boolean;
  error: string | null;
  onSelectKb: (kbId: string) => void;
  onToggleKbInContext: (kbId: string) => void;
  onCreateKb: (input: {
    name: string;
    description?: string;
    scope: KnowledgeScope;
    workspaceId?: string;
    projectId?: string;
  }) => Promise<KnowledgeBaseRecord | null>;
  onUpdateKb: (kbId: string, patch: Record<string, unknown>) => Promise<KnowledgeBaseRecord | null>;
  onDeleteKb: (kbId: string) => Promise<boolean>;
  onUploadFile: (kbId: string, file: File) => Promise<KnowledgeDocumentRecord | null>;
  onIngestSource: (
    kbId: string,
    payload: {
      sourceType: KnowledgeSourceType;
      title?: string;
      contentText?: string;
      noteId?: string;
      savedSourceId?: string;
      sourceUrl?: string;
    }
  ) => Promise<KnowledgeDocumentRecord | null>;
  onMutateDocument: (
    kbId: string,
    method: "PATCH" | "DELETE",
    payload: { documentId: string; action?: string; title?: string; allowPaidEmbedding?: boolean }
  ) => Promise<boolean>;
  onFetchChunks: (
    kbId: string,
    docId: string
  ) => Promise<{ previewText: string; chunks: KnowledgeChunkRecord[] } | null>;
  onSearch: (
    query: string,
    kbIds?: string[],
    strategy?: RetrievalStrategy
  ) => Promise<{ hits: KnowledgeSearchHit[]; trace: KnowledgeRetrievalTrace } | null>;
  embedded?: boolean;
  onAnalyze: (params: {
    operation: KnowledgeAnalysisOperation;
    kbIds: string[];
    documentIds?: string[];
    focusPrompt?: string;
  }) => Promise<{ markdown: string; citations: KnowledgeCitationRecord[] } | null>;
}

const ANALYSIS_OPS: Array<{ id: KnowledgeAnalysisOperation; label: string }> = [
  { id: "summarize_multi", label: "Summarize Docs" },
  { id: "compare_docs", label: "Compare Docs" },
  { id: "extract_concepts", label: "Key Concepts" },
  { id: "study_notes", label: "Study Notes" },
  { id: "identify_disagreements", label: "Disagreements" },
  { id: "literature_overview", label: "Literature Overview" },
];

export function KnowledgeDrawer({
  open,
  onOpenChange,
  knowledgeBases,
  embeddingModels,
  activeKb,
  stats,
  documents,
  activity,
  searchHits,
  lastTrace,
  contextSelection,
  projectId,
  workspaceId,
  projectNotes = [],
  projectSources = [],
  busy,
  error,
  onSelectKb,
  onToggleKbInContext,
  onCreateKb,
  onUpdateKb,
  onDeleteKb,
  onUploadFile,
  onIngestSource,
  onMutateDocument,
  onFetchChunks,
  onSearch,
  onAnalyze,
  embedded = false,
}: KnowledgeDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>("overview");
  const [scopeFilter, setScopeFilter] = useState<"all" | KnowledgeScope>("all");

  // Create KB form state
  const [newKbName, setNewKbName] = useState("");
  const [newKbDesc, setNewKbDesc] = useState("");
  const [newKbScope, setNewKbScope] = useState<KnowledgeScope>(
    projectId ? "project" : workspaceId ? "workspace" : "personal"
  );

  // Document ingestion forms
  const [pasteTitle, setPasteTitle] = useState("");
  const [pasteText, setPasteText] = useState("");
  const [manualUrl, setManualUrl] = useState("");
  const [manualUrlTitle, setManualUrlTitle] = useState("");

  // Chunks inspector
  const [inspectedDoc, setInspectedDoc] = useState<KnowledgeDocumentRecord | null>(null);
  const [inspectedPreview, setInspectedPreview] = useState("");
  const [inspectedChunks, setInspectedChunks] = useState<KnowledgeChunkRecord[]>([]);

  // Search & Analyze state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchStrategy, setSearchStrategy] = useState<RetrievalStrategy>("auto");
  const [analysisOp, setAnalysisOp] = useState<KnowledgeAnalysisOperation>("summarize_multi");
  const [analysisPrompt, setAnalysisPrompt] = useState("");
  const [analysisOutput, setAnalysisOutput] = useState<{
    markdown: string;
    citations: KnowledgeCitationRecord[];
  } | null>(null);

  const visibleKbs = knowledgeBases.filter((kb) =>
    scopeFilter === "all" ? true : kb.scope === scopeFilter
  );

  const handleInspectChunks = async (doc: KnowledgeDocumentRecord) => {
    if (!activeKb) return;
    setInspectedDoc(doc);
    setTab("chunks");
    const res = await onFetchChunks(activeKb.id, doc.id);
    if (res) {
      setInspectedPreview(res.previewText);
      setInspectedChunks(res.chunks);
    }
  };

  const header = embedded ? (
    <div className="mb-4">
      <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
        <Database className="h-4 w-4 text-indigo-400" />
        <span>Knowledge Bases & RAG Library</span>
      </h2>
      <p className="text-xs text-muted-foreground">
        Manage personal, workspace, and project knowledge bases, chunked documents, hybrid search, and citations.
      </p>
    </div>
  ) : (
    <DialogHeader>
      <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
        <Database className="h-4 w-4 text-indigo-400" />
        <span>Knowledge Bases & RAG Library</span>
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        Manage personal, workspace, and project knowledge bases, chunked documents, hybrid search, and citations.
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

        <div className="flex flex-wrap items-center gap-1.5 border-b border-border pb-2">
          {(["overview", "documents", "chunks", "search", "analyze", "settings"] as DrawerTab[]).map(
            (t) => (
              <button
                key={t}
                type="button"
                onClick={() => setTab(t)}
                className={`rounded-lg px-2.5 py-1 text-xs capitalize transition-colors ${
                  tab === t
                    ? "bg-white text-[#171717] font-semibold"
                    : "text-muted-foreground hover:bg-white/10 hover:text-foreground"
                }`}
              >
                {t}
              </button>
            )
          )}
        </div>

        <div className="flex-1 overflow-y-auto space-y-4 pr-1 py-1 text-xs">
          {tab === "overview" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-foreground">Knowledge Bases ({visibleKbs.length})</span>
                  <div className="flex items-center gap-1">
                    {(["all", "personal", "workspace", "project"] as const).map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setScopeFilter(s)}
                        className={`rounded px-2 py-0.5 text-[10px] capitalize ${
                          scopeFilter === s
                            ? "bg-white/15 text-foreground font-medium"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 max-h-64 overflow-y-auto">
                  {visibleKbs.length === 0 ? (
                    <p className="rounded-xl border border-border bg-[#171717] p-3 text-muted-foreground">
                      No knowledge bases in this view yet. Create one on the right.
                    </p>
                  ) : (
                    visibleKbs.map((kb) => {
                      const inCtx = contextSelection.selectedKbIds.includes(kb.id);
                      const isSel = activeKb?.id === kb.id;
                      return (
                        <div
                          key={kb.id}
                          className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 ${
                            isSel
                              ? "border-indigo-400/60 bg-indigo-500/10"
                              : "border-border bg-[#171717]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectKb(kb.id)}
                            className="flex-1 text-left min-w-0"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="font-medium text-foreground truncate">{kb.name}</span>
                              <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] text-muted-foreground capitalize">
                                {kb.scope}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground truncate">
                              {kb.documentCount} docs, {kb.chunkCount} chunks, {kb.vectorCount} vectors
                            </p>
                          </button>
                          <button
                            type="button"
                            onClick={() => onToggleKbInContext(kb.id)}
                            className={`rounded-full border px-2 py-0.5 text-[10px] ${
                              inCtx
                                ? "border-indigo-400 bg-indigo-500/20 text-indigo-200"
                                : "border-border text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            {inCtx ? "In Chat" : "Attach"}
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!newKbName.trim()) return;
                    const created = await onCreateKb({
                      name: newKbName.trim(),
                      description: newKbDesc.trim(),
                      scope: newKbScope,
                      workspaceId:
                        newKbScope === "workspace" || newKbScope === "project"
                          ? workspaceId ?? undefined
                          : undefined,
                      projectId: newKbScope === "project" ? projectId ?? undefined : undefined,
                    });
                    if (created) {
                      setNewKbName("");
                      setNewKbDesc("");
                    }
                  }}
                  className="rounded-xl border border-border bg-[#171717] p-3 space-y-2.5"
                >
                  <div className="font-medium text-foreground">Create Knowledge Base</div>
                  <input
                    type="text"
                    value={newKbName}
                    onChange={(e) => setNewKbName(e.target.value)}
                    placeholder="Knowledge base name"
                    className="w-full rounded-lg border border-border bg-[#212121] px-2.5 py-1.5 text-xs text-foreground"
                  />
                  <input
                    type="text"
                    value={newKbDesc}
                    onChange={(e) => setNewKbDesc(e.target.value)}
                    placeholder="Description (optional)"
                    className="w-full rounded-lg border border-border bg-[#212121] px-2.5 py-1.5 text-xs text-foreground"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {(["personal", "workspace", "project"] as KnowledgeScope[]).map((s) => {
                      const disabled =
                        (s === "workspace" && !workspaceId) || (s === "project" && !projectId);
                      return (
                        <button
                          key={s}
                          type="button"
                          disabled={disabled}
                          onClick={() => setNewKbScope(s)}
                          className={`rounded-md border px-2 py-1 text-[11px] capitalize disabled:opacity-40 ${
                            newKbScope === s
                              ? "border-indigo-400 bg-indigo-500/20 text-foreground"
                              : "border-border text-muted-foreground"
                          }`}
                        >
                          {s}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="submit"
                    disabled={busy || !newKbName.trim()}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Create Knowledge Base</span>
                  </button>
                </form>

                {activeKb && stats && (
                  <div className="rounded-xl border border-border bg-[#171717] p-3 space-y-1.5">
                    <div className="font-medium text-foreground">
                      Active KB Statistics: {activeKb.name}
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] text-muted-foreground">
                      <div>Docs: {stats.documentCount}</div>
                      <div>Keyword Ready: {stats.keywordReadyCount}</div>
                      <div>Semantic Ready: {stats.semanticReadyCount}</div>
                      <div>Chunks: {stats.chunkCount}</div>
                      <div>Vectors: {stats.vectorCount}</div>
                      <div>Tokens: ~{stats.totalEstimatedTokens}</div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "documents" && (
            <div className="space-y-3">
              {!activeKb ? (
                <p className="rounded-xl border border-border bg-[#171717] p-3 text-muted-foreground">
                  Select a knowledge base on the Overview tab first.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#171717] p-3">
                    <div>
                      <div className="font-medium text-foreground">{activeKb.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        Upload files (PDF, DOCX, TXT, MD, CSV, JSON, HTML, XLSX, PPTX) or ingest notes & URLs.
                      </div>
                    </div>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#171717]">
                      <Upload className="h-3.5 w-3.5" />
                      <span>Upload Document</span>
                      <input
                        type="file"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void onUploadFile(activeKb.id, file);
                          e.currentTarget.value = "";
                        }}
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-xl border border-border bg-[#171717] p-3 space-y-2">
                      <div className="font-medium text-foreground">Paste Text / Markdown</div>
                      <input
                        type="text"
                        value={pasteTitle}
                        onChange={(e) => setPasteTitle(e.target.value)}
                        placeholder="Title"
                        className="w-full rounded-lg border border-border bg-[#212121] px-2.5 py-1 text-xs"
                      />
                      <textarea
                        rows={3}
                        value={pasteText}
                        onChange={(e) => setPasteText(e.target.value)}
                        placeholder="Paste reference notes or excerpt..."
                        className="w-full rounded-lg border border-border bg-[#212121] p-2 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy || !pasteText.trim()}
                        onClick={async () => {
                          const ok = await onIngestSource(activeKb.id, {
                            sourceType: "pasted_text",
                            title: pasteTitle.trim() || "Pasted Note",
                            contentText: pasteText,
                          });
                          if (ok) {
                            setPasteTitle("");
                            setPasteText("");
                          }
                        }}
                        className="rounded-full border border-border bg-white/10 px-3 py-1 text-[11px] text-foreground hover:bg-white/20 disabled:opacity-50"
                      >
                        Ingest Text
                      </button>
                    </div>

                    <div className="rounded-xl border border-border bg-[#171717] p-3 space-y-2">
                      <div className="font-medium text-foreground">Add URL or Project Material</div>
                      <div className="flex gap-1.5">
                        <input
                          type="url"
                          value={manualUrl}
                          onChange={(e) => setManualUrl(e.target.value)}
                          placeholder="https://..."
                          className="flex-1 rounded-lg border border-border bg-[#212121] px-2.5 py-1 text-xs"
                        />
                        <input
                          type="text"
                          value={manualUrlTitle}
                          onChange={(e) => setManualUrlTitle(e.target.value)}
                          placeholder="Title"
                          className="w-28 rounded-lg border border-border bg-[#212121] px-2 py-1 text-xs"
                        />
                        <button
                          type="button"
                          disabled={busy || !manualUrl.trim()}
                          onClick={async () => {
                            await onIngestSource(activeKb.id, {
                              sourceType: "manual_url",
                              sourceUrl: manualUrl.trim(),
                              title: manualUrlTitle.trim() || undefined,
                            });
                            setManualUrl("");
                            setManualUrlTitle("");
                          }}
                          className="rounded-lg border border-border px-2.5 py-1 text-[11px] hover:bg-white/10 disabled:opacity-50"
                        >
                          Add URL
                        </button>
                      </div>
                      {projectNotes.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {projectNotes.slice(0, 4).map((note) => (
                            <button
                              key={note.id}
                              type="button"
                              onClick={() =>
                                void onIngestSource(activeKb.id, {
                                  sourceType: "project_note",
                                  noteId: note.id,
                                  title: note.title,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                            >
                              <Plus className="h-2.5 w-2.5" />
                              <span>Note: {note.title.slice(0, 20)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {projectSources.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {projectSources.slice(0, 3).map((src) => (
                            <button
                              key={src.id}
                              type="button"
                              onClick={() =>
                                void onIngestSource(activeKb.id, {
                                  sourceType: "saved_source",
                                  savedSourceId: src.id,
                                  title: src.title,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:text-foreground"
                            >
                              <Link2 className="h-2.5 w-2.5" />
                              <span>Source: {src.title.slice(0, 20)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {documents.map((doc) => (
                      <div
                        key={doc.id}
                        className="rounded-xl border border-border bg-[#171717] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <FileText className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                            <span className="font-medium text-foreground truncate">{doc.title}</span>
                            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
                              v{doc.activeRevision}
                            </span>
                            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
                              {doc.extractionStatus}
                            </span>
                            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
                              emb: {doc.embeddingStatus}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            {doc.sourceType} | {doc.chunkCount} chunks | {doc.vectorCount} vectors
                            {doc.truncated ? " | truncated" : ""}
                            {doc.errorMessage ? ` | ${doc.errorMessage}` : ""}
                          </p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleInspectChunks(doc)}
                            className="rounded-lg border border-border px-2 py-1 text-[11px] hover:bg-white/10"
                          >
                            Chunks
                          </button>
                          <button
                            type="button"
                            title="Re-index document"
                            onClick={() =>
                              void onMutateDocument(activeKb.id, "PATCH", {
                                documentId: doc.id,
                                action: "reindex",
                              })
                            }
                            className="rounded-lg border border-border p-1 text-muted-foreground hover:text-foreground"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Remove document"
                            onClick={() =>
                              void onMutateDocument(activeKb.id, "DELETE", {
                                documentId: doc.id,
                              })
                            }
                            className="rounded-lg border border-border p-1 text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === "chunks" && (
            <div className="space-y-3">
              {!inspectedDoc ? (
                <p className="rounded-xl border border-border bg-[#171717] p-3 text-muted-foreground">
                  Select a document and click Chunks in the Documents tab to inspect parsed chunks and character offsets.
                </p>
              ) : (
                <>
                  <div className="rounded-xl border border-border bg-[#171717] p-3">
                    <div className="font-medium text-foreground">
                      {inspectedDoc.title} (rev {inspectedDoc.activeRevision}, {inspectedChunks.length} chunks)
                    </div>
                    {inspectedPreview && (
                      <pre className="mt-2 max-h-28 overflow-y-auto whitespace-pre-wrap rounded bg-[#212121] p-2 text-[11px] text-muted-foreground">
                        {inspectedPreview.slice(0, 1200)}
                      </pre>
                    )}
                  </div>
                  <div className="space-y-2 max-h-72 overflow-y-auto">
                    {inspectedChunks.map((ch) => (
                      <div key={ch.id} className="rounded-xl border border-border bg-[#171717] p-2.5">
                        <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground mb-1">
                          <span className="font-semibold text-foreground">Chunk #{ch.chunkIndex}</span>
                          <span>offsets {ch.offsetStart}..{ch.offsetEnd}</span>
                          <span>~{ch.estimatedTokens} tokens</span>
                          {ch.pageNumber !== undefined && <span>Page {ch.pageNumber}</span>}
                          {ch.sectionPath && <span>Section: {ch.sectionPath}</span>}
                        </div>
                        <p className="whitespace-pre-wrap text-[11px] text-foreground">
                          {ch.originalText}
                        </p>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === "search" && (
            <div className="space-y-3">
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!searchQuery.trim()) return;
                  void onSearch(
                    searchQuery.trim(),
                    activeKb ? [activeKb.id] : undefined,
                    searchStrategy
                  );
                }}
                className="flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search indexed knowledge chunks..."
                  className="flex-1 min-w-48 rounded-xl border border-border bg-[#171717] px-3 py-1.5 text-xs"
                />
                {(["auto", "hybrid", "keyword", "semantic"] as RetrievalStrategy[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setSearchStrategy(s)}
                    className={`rounded-lg border px-2 py-1 text-[11px] capitalize ${
                      searchStrategy === s
                        ? "border-indigo-400 bg-indigo-500/20 text-foreground"
                        : "border-border text-muted-foreground"
                    }`}
                  >
                    {s}
                  </button>
                ))}
                <button
                  type="submit"
                  disabled={busy || !searchQuery.trim()}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#171717]"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Search</span>
                </button>
              </form>

              {lastTrace && (
                <div className="rounded-xl border border-border bg-[#171717] px-3 py-2 text-[11px] text-muted-foreground flex flex-wrap gap-3">
                  <span>Strategy: {lastTrace.actualStrategy} (req: {lastTrace.requestedStrategy})</span>
                  <span>Docs searched: {lastTrace.documentsSearched}</span>
                  <span>Matched chunks: {lastTrace.selectedChunkCount}/{lastTrace.retrievedChunkCount}</span>
                  <span>Embeddings: {lastTrace.embeddingAvailable ? "Active" : "Keyword fallback"}</span>
                  <span>{lastTrace.durationMs}ms</span>
                </div>
              )}

              <div className="space-y-2 max-h-72 overflow-y-auto">
                {searchHits.map((h) => (
                  <div key={h.chunk.id} className="rounded-xl border border-border bg-[#171717] p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-foreground">{h.document.title}</span>
                      <span className="text-muted-foreground">
                        {h.matchedBy} | score {(h.rerankScore ?? h.score).toFixed(3)}
                        {h.chunk.pageNumber !== undefined ? ` | p.${h.chunk.pageNumber}` : ""}
                      </span>
                    </div>
                    <p className="mt-1 text-muted-foreground">{h.snippet}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "analyze" && (
            <div className="space-y-3">
              {!activeKb ? (
                <p className="rounded-xl border border-border bg-[#171717] p-3 text-muted-foreground">
                  Select a knowledge base first to run grounded analysis operations.
                </p>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {ANALYSIS_OPS.map((op) => (
                      <button
                        key={op.id}
                        type="button"
                        onClick={() => setAnalysisOp(op.id)}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] ${
                          analysisOp === op.id
                            ? "border-indigo-400 bg-indigo-500/20 text-foreground"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {op.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={analysisPrompt}
                      onChange={(e) => setAnalysisPrompt(e.target.value)}
                      placeholder="Optional focus question..."
                      className="flex-1 rounded-xl border border-border bg-[#171717] px-3 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const out = await onAnalyze({
                          operation: analysisOp,
                          kbIds: [activeKb.id],
                          focusPrompt: analysisPrompt.trim() || undefined,
                        });
                        if (out) setAnalysisOutput(out);
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      <span>Run Analysis</span>
                    </button>
                  </div>

                  {analysisOutput && (
                    <div className="rounded-xl border border-border bg-[#171717] p-3 space-y-2">
                      <div className="whitespace-pre-wrap text-xs text-foreground">
                        {analysisOutput.markdown}
                      </div>
                      {analysisOutput.citations.length > 0 && (
                        <div className="border-t border-border pt-2 flex flex-wrap gap-1.5">
                          {analysisOutput.citations.map((c) => (
                            <span
                              key={c.citationId}
                              className="rounded border border-border bg-[#212121] px-2 py-0.5 text-[10px] text-muted-foreground"
                            >
                              [{c.label}] {c.sourceTitle}
                              {c.pageNumber !== undefined ? ` p.${c.pageNumber}` : ""}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "settings" && activeKb && (
            <div className="space-y-3">
              <div className="rounded-xl border border-border bg-[#171717] p-3 space-y-2">
                <div className="font-medium text-foreground">Embedding Model Configuration</div>
                <p className="text-[11px] text-muted-foreground">
                  Active fingerprint: {activeKb.embeddingConfig.fingerprint ?? "Keyword-only (none selected)"}
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {embeddingModels.map((m) => {
                    const selected =
                      activeKb.embeddingConfig.providerId === m.providerId &&
                      activeKb.embeddingConfig.modelId === m.modelId;
                    return (
                      <button
                        key={`${m.providerId}:${m.modelId}`}
                        type="button"
                        onClick={() =>
                          void onUpdateKb(activeKb.id, {
                            embeddingConfig: {
                              providerId: m.providerId,
                              modelId: m.modelId,
                              dimensions: m.defaultDimensions,
                            },
                          })
                        }
                        className={`rounded-lg border px-2 py-1 text-[11px] ${
                          selected
                            ? "border-indigo-400 bg-indigo-500/20 text-foreground"
                            : "border-border text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {m.displayName} ({m.defaultDimensions}d)
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="rounded-xl border border-border bg-[#171717] p-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void onUpdateKb(activeKb.id, { action: "duplicate" })}
                    className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-[11px] hover:bg-white/10"
                  >
                    <CopyPlus className="h-3.5 w-3.5" />
                    <span>Duplicate KB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onUpdateKb(activeKb.id, { archived: !activeKb.archived })}
                    className="inline-flex items-center gap-1 rounded-full border border-border px-3 py-1 text-[11px] hover:bg-white/10"
                  >
                    {activeKb.archived ? (
                      <>
                        <ArchiveRestore className="h-3.5 w-3.5" />
                        <span>Restore</span>
                      </>
                    ) : (
                      <>
                        <Archive className="h-3.5 w-3.5" />
                        <span>Archive</span>
                      </>
                    )}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void onDeleteKb(activeKb.id)}
                  className="inline-flex items-center gap-1 rounded-full border border-destructive/50 px-3 py-1 text-[11px] text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete KB</span>
                </button>
              </div>

              {activity.length > 0 && (
                <div className="rounded-xl border border-border bg-[#171717] p-3 space-y-1">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <Layers className="h-3.5 w-3.5" />
                    <span>Recent Activity</span>
                  </div>
                  {activity.slice(0, 8).map((a) => (
                    <div key={a.id} className="text-[11px] text-muted-foreground">
                      {a.summary}
                    </div>
                  ))}
                </div>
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
      <DialogContent className="border border-border bg-popover sm:max-w-4xl max-h-[88vh] flex flex-col rounded-2xl overflow-hidden">
        {body}
      </DialogContent>
    </Dialog>
  );
}

