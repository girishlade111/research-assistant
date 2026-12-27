"use client";

import { useEffect, useState } from "react";
import {
  BarChart3,
  Check,
  Code2,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Layers,
  Plus,
  Presentation,
  Search,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import type {
  ArtifactRecord,
  ArtifactTemplateRecord,
  ArtifactType,
  ArtifactVersionRecord,
  ChartSpecModel,
  PresentationContentModel,
  SpreadsheetWorkbookModel,
} from "@/lib/core/artifacts";
import { ARTIFACT_TYPES, CHART_TYPES } from "@/lib/core/artifacts";

interface ArtifactStudioDrawerProps {
  open: boolean;
  onClose: () => void;
  embedded?: boolean;
  artifacts: ArtifactRecord[];
  templates: ArtifactTemplateRecord[];
  activeArtifact: ArtifactRecord | null;
  activeVersions: ArtifactVersionRecord[];
  htmlPreviewDoc: string | null;
  loading: boolean;
  error: string | null;
  onRefresh: (filters?: { artifactType?: ArtifactType; search?: string }) => Promise<void>;
  onOpenArtifact: (artifactId: string) => Promise<ArtifactRecord | null>;
  onCreateArtifact: (payload: {
    name: string;
    artifactType: ArtifactType;
    description?: string;
    templateId?: string;
    contentText?: string;
  }) => Promise<ArtifactRecord | null>;
  onGenerateArtifact: (payload: {
    name?: string;
    artifactType: ArtifactType;
    prompt: string;
    templateId?: string;
    mockMode?: boolean;
  }) => Promise<ArtifactRecord | null>;
  onUpdateArtifact: (
    artifactId: string,
    patch: {
      name?: string;
      contentText?: string;
      structuredData?: unknown;
      changeSummary?: string;
      favorite?: boolean;
      action?: "restore_version" | "duplicate" | "ai_edit";
      version?: number;
      aiEditInstruction?: string;
    }
  ) => Promise<ArtifactRecord | null>;
  onDeleteArtifact: (artifactId: string) => Promise<void>;
  onAnalyzeData: (payload: {
    artifactId?: string;
    csvText?: string;
    operation?: "profile" | "transform" | "pivot" | "correlate" | "quality";
    groupByColumn?: string;
    valueColumn?: string;
    compareColumn?: string;
    aggregation?: "sum" | "avg" | "count" | "min" | "max";
    filterColumn?: string;
    filterOp?: "eq" | "neq" | "contains" | "gt" | "lt";
    filterValue?: string;
    deduplicate?: boolean;
    persistAsArtifact?: boolean;
    artifactName?: string;
  }) => Promise<Record<string, unknown> | null>;
  onGenerateChart: (
    spec: ChartSpecModel,
    persistAsArtifact?: boolean
  ) => Promise<{ svg?: string; artifact?: ArtifactRecord } | null>;
}

const STUDIO_TABS = ["library", "editor", "data", "templates"] as const;

export function ArtifactStudioDrawer({
  open,
  onClose,
  embedded = false,
  artifacts,
  templates,
  activeArtifact,
  activeVersions,
  htmlPreviewDoc,
  loading,
  error,
  onRefresh,
  onOpenArtifact,
  onCreateArtifact,
  onGenerateArtifact,
  onUpdateArtifact,
  onDeleteArtifact,
  onAnalyzeData,
  onGenerateChart,
}: ArtifactStudioDrawerProps) {
  const [tab, setTab] = useState<(typeof STUDIO_TABS)[number]>("library");
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<ArtifactType | "ALL">("ALL");

  // Create / Generate form state
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<ArtifactType>("DOCUMENT");
  const [newPrompt, setNewPrompt] = useState("");
  const [selectedTemplateId, setSelectedTemplateId] = useState<string>("");

  // Active editor buffer state
  const [draftText, setDraftText] = useState<string | null>(null);
  const [aiEditPrompt, setAiEditPrompt] = useState("");
  const [copiedId, setCopiedId] = useState(false);

  // Data analysis & chart studio state
  const [csvInput, setCsvInput] = useState(
    "Quarter,Region,Revenue,Cost\nQ1,North,120,75\nQ2,North,148,82\nQ3,North,175,90\nQ4,North,210,98\nQ1,South,90,55\nQ2,South,110,62\nQ3,South,130,70\nQ4,South,160,80"
  );
  const [analysisOutput, setAnalysisOutput] = useState<Record<string, unknown> | null>(null);
  const [analysisBusy, setAnalysisBusy] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisOp, setAnalysisOp] = useState<
    "profile" | "transform" | "pivot" | "correlate" | "quality"
  >("profile");
  const [groupByColumn, setGroupByColumn] = useState("Region");
  const [valueColumn, setValueColumn] = useState("Revenue");
  const [compareColumn, setCompareColumn] = useState("Cost");
  const [aggregation, setAggregation] = useState<"sum" | "avg" | "count" | "min" | "max">("sum");
  const [filterColumn, setFilterColumn] = useState("Region");
  const [filterOp, setFilterOp] = useState<"eq" | "neq" | "contains" | "gt" | "lt">("eq");
  const [filterValue, setFilterValue] = useState("North");
  const [deduplicate, setDeduplicate] = useState(false);
  const [chartType, setChartType] = useState<ChartSpecModel["chartType"]>("bar");
  const [chartTitle, setChartTitle] = useState("Quarterly Revenue Performance");
  const [chartLabels, setChartLabels] = useState("Q1, Q2, Q3, Q4");
  const [chartValues, setChartValues] = useState("120, 148, 175, 210");
  const [chartSvg, setChartSvg] = useState<string | null>(null);
  const [chartBusy, setChartBusy] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);

  // Editable spreadsheet / deck buffers. Seeded from the active artifact
  // when it changes; local edits are saved as a new version.
  const [spreadsheetDraft, setSpreadsheetDraft] = useState<SpreadsheetWorkbookModel | null>(null);
  const [deckDraft, setDeckDraft] = useState<PresentationContentModel | null>(null);
  const [spreadsheetDirty, setSpreadsheetDirty] = useState(false);
  const [deckDirty, setDeckDirty] = useState(false);
  const [sheetSaving, setSheetSaving] = useState(false);
  const [deckSaving, setDeckSaving] = useState(false);

  // Refresh the spreadsheet / deck draft whenever a different artifact is opened.
  // Must run unconditionally: it was previously below `if (!open) return null`,
  // so closing the drawer skipped a hook and crashed with
  // "Rendered fewer hooks than expected".
  useEffect(() => {
    if (activeArtifact?.artifactType === "SPREADSHEET" && activeArtifact.structuredData) {
      setSpreadsheetDraft(
        JSON.parse(JSON.stringify(activeArtifact.structuredData)) as SpreadsheetWorkbookModel
      );
      setSpreadsheetDirty(false);
    } else {
      setSpreadsheetDraft(null);
    }
    if (activeArtifact?.artifactType === "PRESENTATION" && activeArtifact.structuredData) {
      setDeckDraft(
        JSON.parse(JSON.stringify(activeArtifact.structuredData)) as PresentationContentModel
      );
      setDeckDirty(false);
    } else {
      setDeckDraft(null);
    }
  }, [activeArtifact?.id]);

  const editorContent = draftText ?? activeArtifact?.contentText ?? "";

  const handleSelectArtifact = async (id: string) => {
    setDraftText(null);
    const loaded = await onOpenArtifact(id);
    if (loaded) setTab("editor");
  };

  const editableSpreadsheetGrid = (wb: SpreadsheetWorkbookModel) => {
    const sheet = wb.sheets.find((s) => s.id === wb.activeSheetId) ?? wb.sheets[0];
    if (!sheet) return <p className="text-xs text-muted-foreground">Empty workbook.</p>;

    const editCell = (rowIdx: number, colKey: string, rawValue: string) => {
      setSpreadsheetDraft((prev) => {
        if (!prev) return prev;
        const next = JSON.parse(JSON.stringify(prev)) as SpreadsheetWorkbookModel;
        const target = next.sheets.find((s) => s.id === next.activeSheetId) ?? next.sheets[0];
        if (!target) return prev;
        const existing = target.rows[rowIdx]?.[colKey];
        const isFormula = rawValue.startsWith("=");
        target.rows[rowIdx] = {
          ...target.rows[rowIdx],
          [colKey]: {
            raw: isFormula ? rawValue : /^-?\d+(\.\d+)?$/.test(rawValue) ? Number(rawValue) : rawValue,
            formula: isFormula ? rawValue : undefined,
            valueType: isFormula ? "formula" : /^-?\d+(\.\d+)?$/.test(rawValue) ? "number" : "string",
          } as typeof existing,
        };
        return next;
      });
      setSpreadsheetDirty(true);
    };

    const addRow = () => {
      setSpreadsheetDraft((prev) => {
        if (!prev) return prev;
        const next = JSON.parse(JSON.stringify(prev)) as SpreadsheetWorkbookModel;
        const target = next.sheets.find((s) => s.id === next.activeSheetId) ?? next.sheets[0];
        if (!target) return prev;
        const emptyRow: Record<string, SpreadsheetWorkbookModel["sheets"][number]["rows"][number][string]> = {};
        for (const c of target.columns) {
          emptyRow[c.key] = { raw: "", valueType: "string" };
        }
        target.rows.push(emptyRow);
        return next;
      });
      setSpreadsheetDirty(true);
    };

    return (
      <div className="space-y-2 rounded-xl border border-border bg-[#171717] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            Sheet: {sheet.name} ({sheet.rows.length} rows x {sheet.columns.length} cols) — edit cells, formulas re-evaluate on save.
          </span>
          <span className="flex items-center gap-2">
            {spreadsheetDirty && <span className="text-amber-400">Unsaved changes</span>}
            <button
              type="button"
              onClick={addRow}
              className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-accent"
            >
              + Row
            </button>
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th className="p-1.5 font-medium">#</th>
                {sheet.columns.map((c) => (
                  <th key={c.key} className="p-1.5 font-medium">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.slice(0, 50).map((row, idx) => (
                <tr key={idx} className="border-b border-border/50">
                  <td className="p-1 text-muted-foreground">{idx + 2}</td>
                  {sheet.columns.map((c) => {
                    const cell = row[c.key];
                    return (
                      <td key={c.key} className="p-1">
                        <input
                          type="text"
                          defaultValue={String(cell?.raw ?? "")}
                          onBlur={(e) => {
                            if (e.target.value !== String(cell?.raw ?? "")) {
                              editCell(idx, c.key, e.target.value);
                            }
                          }}
                          className="w-24 rounded border border-border/50 bg-transparent px-1.5 py-1 font-mono text-foreground focus:border-sky-400 focus:outline-none"
                          aria-label={`${c.label} row ${idx + 2}`}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button
          type="button"
          disabled={!spreadsheetDirty || sheetSaving || !activeArtifact}
          onClick={async () => {
            if (!activeArtifact || !spreadsheetDraft) return;
            setSheetSaving(true);
            await onUpdateArtifact(activeArtifact.id, {
              structuredData: spreadsheetDraft,
              changeSummary: "Spreadsheet edit",
            });
            setSheetSaving(false);
            setSpreadsheetDirty(false);
          }}
          className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
        >
          {sheetSaving ? "Saving..." : "Save Workbook Version"}
        </button>
      </div>
    );
  };

  const editableDeck = (pres: PresentationContentModel) => {
    const updateSlide = (slideIdx: number, patch: Partial<PresentationContentModel["slides"][number]>) => {
      setDeckDraft((prev) => {
        if (!prev) return prev;
        const next = JSON.parse(JSON.stringify(prev)) as PresentationContentModel;
        next.slides[slideIdx] = { ...next.slides[slideIdx], ...patch };
        return next;
      });
      setDeckDirty(true);
    };
    const addSlide = () => {
      setDeckDraft((prev) => {
        if (!prev) return prev;
        const next = JSON.parse(JSON.stringify(prev)) as PresentationContentModel;
        next.slides.push({ id: `s${next.slides.length + 1}_${Date.now()}`, layout: "text", title: "New Slide", bullets: [] });
        return next;
      });
      setDeckDirty(true);
    };
    return (
      <div className="space-y-3 rounded-xl border border-border bg-[#171717] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>
            {pres.slides.length} slides · theme: {pres.theme} · {pres.slideSize}
          </span>
          <span className="flex items-center gap-2">
            {deckDirty && <span className="text-amber-400">Unsaved changes</span>}
            <button type="button" onClick={addSlide} className="rounded-md border border-border px-2 py-1 text-[11px] hover:bg-accent">
              + Slide
            </button>
          </span>
        </div>
        {(pres.slides ?? []).map((slide, idx) => (
          <div key={slide.id} className="rounded-lg border border-border/60 bg-[#212121] p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>
                Slide {idx + 1} · {slide.layout}
              </span>
              <button
                type="button"
                onClick={() => {
                  setDeckDraft((prev) => {
                    if (!prev) return prev;
                    const next = JSON.parse(JSON.stringify(prev)) as PresentationContentModel;
                    next.slides.splice(idx, 1);
                    return next;
                  });
                  setDeckDirty(true);
                }}
                className="text-red-400 hover:text-red-300"
                aria-label={`Remove slide ${idx + 1}`}
              >
                Remove
              </button>
            </div>
            <input
              type="text"
              value={slide.title}
              onChange={(e) => updateSlide(idx, { title: e.target.value })}
              className="w-full rounded-md border border-border bg-transparent px-2 py-1 text-xs font-semibold text-foreground focus:border-sky-400 focus:outline-none"
              aria-label={`Slide ${idx + 1} title`}
            />
            <input
              type="text"
              value={slide.subtitle ?? ""}
              onChange={(e) => updateSlide(idx, { subtitle: e.target.value || undefined })}
              placeholder="Subtitle (optional)"
              className="w-full rounded-md border border-border bg-transparent px-2 py-1 text-xs text-muted-foreground focus:border-sky-400 focus:outline-none"
              aria-label={`Slide ${idx + 1} subtitle`}
            />
            <textarea
              rows={3}
              value={(slide.bullets ?? []).join("\n")}
              onChange={(e) =>
                updateSlide(idx, { bullets: e.target.value.split("\n").filter((b) => b.trim()) })
              }
              placeholder="One bullet per line"
              className="w-full rounded-md border border-border bg-transparent px-2 py-1 text-xs text-foreground focus:border-sky-400 focus:outline-none"
              aria-label={`Slide ${idx + 1} bullets`}
            />
            <input
              type="text"
              value={slide.notes ?? ""}
              onChange={(e) => updateSlide(idx, { notes: e.target.value || undefined })}
              placeholder="Speaker notes (optional)"
              className="w-full rounded-md border border-border bg-transparent px-2 py-1 text-[11px] text-muted-foreground focus:border-sky-400 focus:outline-none"
              aria-label={`Slide ${idx + 1} notes`}
            />
          </div>
        ))}
        <button
          type="button"
          disabled={!deckDirty || deckSaving || !activeArtifact}
          onClick={async () => {
            if (!activeArtifact || !deckDraft) return;
            setDeckSaving(true);
            await onUpdateArtifact(activeArtifact.id, {
              structuredData: deckDraft,
              changeSummary: "Presentation edit",
            });
            setDeckSaving(false);
            setDeckDirty(false);
          }}
          className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
        >
          {deckSaving ? "Saving..." : "Save Deck Version"}
        </button>
      </div>
    );
  };

  const body = (
    <>
        <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold sm:text-base">
                Productivity &amp; Artifact Studio
              </h2>
              <p className="text-xs text-muted-foreground">
                Documents, spreadsheets, presentations, data analysis, charts, and exports
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b border-border px-4 py-2 sm:px-6">
          {STUDIO_TABS.map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                tab === t
                  ? "bg-white text-[#171717]"
                  : "border border-border text-muted-foreground hover:text-foreground"
              }`}
            >
              {t === "library"
                ? `Library (${artifacts.length})`
                : t === "editor"
                  ? "Editor & Export"
                  : t === "data"
                    ? "Data & Charts"
                    : `Templates (${templates.length})`}
            </button>
          ))}
        </div>

        {error && (
          <div className="mx-4 mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {tab === "library" && (
            <div className="space-y-5">
              <div className="rounded-xl border border-border bg-[#212121] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium">Create or Generate Artifact</h3>
                  <span className="text-[11px] text-muted-foreground">
                    12 Document templates, 8 Deck templates, 1 Workbook template
                  </span>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Artifact title (e.g. Q4 Research Brief)"
                    className="rounded-lg border border-border bg-[#171717] px-3 py-2 text-xs text-foreground"
                  />
                  <div className="flex flex-wrap gap-1">
                    {(["DOCUMENT", "MARKDOWN", "SPREADSHEET", "PRESENTATION", "CODE", "HTML", "DIAGRAM"] as ArtifactType[]).map(
                      (at) => (
                        <button
                          key={at}
                          type="button"
                          onClick={() => setNewType(at)}
                          className={`rounded-md px-2 py-1 text-[11px] ${
                            newType === at
                              ? "bg-sky-500 text-white"
                              : "border border-border text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {at}
                        </button>
                      )
                    )}
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={newPrompt}
                  onChange={(e) => setNewPrompt(e.target.value)}
                  placeholder="Describe what to generate (or leave empty to create blank / from template)..."
                  className="w-full rounded-lg border border-border bg-[#171717] px-3 py-2 text-xs text-foreground"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      void (async () => {
                        const created = await onCreateArtifact({
                          name: newName.trim() || `Untitled ${newType}`,
                          artifactType: newType,
                          templateId: selectedTemplateId || undefined,
                          contentText: newPrompt.trim() || undefined,
                        });
                        if (created) setTab("editor");
                        setNewName("");
                        setNewPrompt("");
                        setSelectedTemplateId("");
                      })();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-[#171717] px-3 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    <Plus className="h-3.5 w-3.5" /> Create Blank
                  </button>
                  <button
                    type="button"
                    disabled={loading || !newPrompt.trim()}
                    onClick={() => {
                      void (async () => {
                        const generated = await onGenerateArtifact({
                          name: newName.trim() || undefined,
                          artifactType: newType,
                          prompt: newPrompt.trim(),
                          templateId: selectedTemplateId || undefined,
                          mockMode: false,
                        });
                        if (generated) setTab("editor");
                        setNewName("");
                        setNewPrompt("");
                        setSelectedTemplateId("");
                      })();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> AI Generate
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 rounded-lg border border-border bg-[#171717] px-3 py-1.5">
                  <Search className="h-3.5 w-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search artifacts..."
                    className="bg-transparent text-xs text-foreground focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      void onRefresh({
                        artifactType: typeFilter === "ALL" ? undefined : typeFilter,
                        search: searchQuery.trim() || undefined,
                      })
                    }
                    className="text-[11px] text-sky-400 hover:underline"
                  >
                    Filter
                  </button>
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTypeFilter("ALL");
                      void onRefresh({});
                    }}
                    className={`rounded-md px-2 py-1 text-[11px] ${
                      typeFilter === "ALL"
                        ? "bg-white text-[#171717]"
                        : "border border-border text-muted-foreground"
                    }`}
                  >
                    All
                  </button>
                  {ARTIFACT_TYPES.slice(0, 6).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        setTypeFilter(t);
                        void onRefresh({ artifactType: t });
                      }}
                      className={`rounded-md px-2 py-1 text-[11px] ${
                        typeFilter === t
                          ? "bg-white text-[#171717]"
                          : "border border-border text-muted-foreground"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                {artifacts.map((art) => (
                  <div
                    key={art.id}
                    className="flex flex-col justify-between rounded-xl border border-border bg-[#212121] p-4 space-y-3"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400">
                          {art.artifactType === "SPREADSHEET" ? (
                            <FileSpreadsheet className="h-3.5 w-3.5" />
                          ) : art.artifactType === "PRESENTATION" ? (
                            <Presentation className="h-3.5 w-3.5" />
                          ) : art.artifactType === "CHART" ? (
                            <BarChart3 className="h-3.5 w-3.5" />
                          ) : art.artifactType === "CODE" ? (
                            <Code2 className="h-3.5 w-3.5" />
                          ) : (
                            <FileText className="h-3.5 w-3.5" />
                          )}
                          {art.artifactType} v{art.currentVersion}
                        </span>
                        <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                          {art.verificationStatus}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleSelectArtifact(art.id)}
                        className="text-left text-sm font-semibold text-foreground hover:text-sky-400"
                      >
                        {art.name}
                      </button>
                      {art.description ? (
                        <p className="line-clamp-2 text-xs text-muted-foreground">{art.description}</p>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{new Date(art.updatedAt).toLocaleString()}</span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void onUpdateArtifact(art.id, { favorite: !art.favorite })
                          }
                          aria-label="Toggle favorite"
                          className="p-1 hover:text-amber-400"
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${
                              art.favorite ? "fill-amber-400 text-amber-400" : ""
                            }`}
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSelectArtifact(art.id)}
                          className="rounded-md border border-border px-2 py-0.5 hover:bg-accent"
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteArtifact(art.id)}
                          aria-label="Delete artifact"
                          className="p-1 text-red-400 hover:text-red-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
                {artifacts.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No artifacts created yet. Create a blank document or generate one from research.
                  </p>
                )}
              </div>
            </div>
          )}

          {tab === "editor" && (
            <div className="space-y-4">
              {!activeArtifact ? (
                <div className="rounded-xl border border-border bg-[#212121] p-6 text-center text-xs text-muted-foreground">
                  Select an artifact from the Library tab to edit, preview, inspect version history, or export.
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#212121] p-3">
                    <div>
                      <h3 className="text-sm font-semibold">{activeArtifact.name}</h3>
                      <p className="text-[11px] text-muted-foreground">
                        {activeArtifact.artifactType} | v{activeArtifact.currentVersion} |{" "}
                        {activeArtifact.verificationStatus}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(["markdown", "docx", "pdf", "html", "json"] as const).map((fmt) => (
                        <a
                          key={fmt}
                          href={`/api/artifacts/${encodeURIComponent(activeArtifact.id)}/export?format=${fmt}`}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-[#171717] px-2.5 py-1 text-[11px] uppercase hover:bg-accent"
                        >
                          <Download className="h-3 w-3" /> {fmt}
                        </a>
                      ))}
                      {activeArtifact.artifactType === "SPREADSHEET" && (
                        <>
                          <a
                            href={`/api/artifacts/${encodeURIComponent(activeArtifact.id)}/export?format=xlsx`}
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-[#171717] px-2.5 py-1 text-[11px] uppercase hover:bg-accent"
                          >
                            <Download className="h-3 w-3" /> XLSX
                          </a>
                          <a
                            href={`/api/artifacts/${encodeURIComponent(activeArtifact.id)}/export?format=csv`}
                            className="inline-flex items-center gap-1 rounded-md border border-border bg-[#171717] px-2.5 py-1 text-[11px] uppercase hover:bg-accent"
                          >
                            <Download className="h-3 w-3" /> CSV
                          </a>
                        </>
                      )}
                      {activeArtifact.artifactType === "PRESENTATION" && (
                        <a
                          href={`/api/artifacts/${encodeURIComponent(activeArtifact.id)}/export?format=pptx`}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-[#171717] px-2.5 py-1 text-[11px] uppercase hover:bg-accent"
                        >
                          <Download className="h-3 w-3" /> PPTX
                        </a>
                      )}
                      {activeArtifact.artifactType === "CHART" && (
                        <a
                          href={`/api/artifacts/${encodeURIComponent(activeArtifact.id)}/export?format=svg`}
                          className="inline-flex items-center gap-1 rounded-md border border-border bg-[#171717] px-2.5 py-1 text-[11px] uppercase hover:bg-accent"
                        >
                          <Download className="h-3 w-3" /> SVG
                        </a>
                      )}
                    </div>
                  </div>

                  {activeArtifact.artifactType === "SPREADSHEET" &&
                    (spreadsheetDraft ?? activeArtifact.structuredData) &&
                    editableSpreadsheetGrid(
                      (spreadsheetDraft ?? activeArtifact.structuredData) as SpreadsheetWorkbookModel
                    )}

                  {activeArtifact.artifactType === "PRESENTATION" &&
                    (deckDraft ?? activeArtifact.structuredData) &&
                    editableDeck((deckDraft ?? activeArtifact.structuredData) as PresentationContentModel)}

                  {activeArtifact.artifactType === "CHART" && activeArtifact.contentText ? (
                    <div
                      className="rounded-xl border border-border bg-[#171717] p-3"
                      dangerouslySetInnerHTML={{ __html: activeArtifact.contentText }}
                    />
                  ) : null}

                  {activeArtifact.artifactType === "HTML" && htmlPreviewDoc ? (
                    <div className="space-y-1.5">
                      <p className="text-[11px] text-muted-foreground">
                        Sandboxed Preview (scripts stripped, sandbox=&quot;&quot;)
                      </p>
                      <iframe
                        title={`Preview ${activeArtifact.name}`}
                        sandbox=""
                        srcDoc={htmlPreviewDoc}
                        className="h-64 w-full rounded-xl border border-border bg-white"
                      />
                    </div>
                  ) : null}

                  {activeArtifact.artifactType === "CODE" && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      Code execution sandbox is unavailable locally. Edit and export code safely, or use Data &amp; Charts deterministic analysis.
                    </div>
                  )}

                  {(activeArtifact.artifactType === "DOCUMENT" ||
                    activeArtifact.artifactType === "MARKDOWN" ||
                    activeArtifact.artifactType === "RESEARCH_REPORT" ||
                    activeArtifact.artifactType === "CODE" ||
                    activeArtifact.artifactType === "HTML" ||
                    activeArtifact.artifactType === "DIAGRAM") && (
                    <div className="space-y-3">
                      <textarea
                        rows={12}
                        value={editorContent}
                        onChange={(e) => setDraftText(e.target.value)}
                        className="w-full rounded-xl border border-border bg-[#171717] p-3 font-mono text-xs text-foreground"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateArtifact(activeArtifact.id, {
                                contentText: editorContent,
                                changeSummary: "Manual editor save",
                              })
                            }
                            className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717]"
                          >
                            Save Version
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void onUpdateArtifact(activeArtifact.id, { action: "duplicate" })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-accent"
                          >
                            <Layers className="h-3.5 w-3.5" /> Duplicate
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(editorContent);
                              setCopiedId(true);
                              setTimeout(() => setCopiedId(false), 1500);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-accent"
                          >
                            {copiedId ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                            {copiedId ? "Copied" : "Copy"}
                          </button>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={aiEditPrompt}
                            onChange={(e) => setAiEditPrompt(e.target.value)}
                            placeholder="AI edit instruction..."
                            className="rounded-lg border border-border bg-[#171717] px-2.5 py-1 text-xs"
                          />
                          <button
                            type="button"
                            disabled={!aiEditPrompt.trim()}
                            onClick={() =>
                              void onUpdateArtifact(activeArtifact.id, {
                                action: "ai_edit",
                                aiEditInstruction: aiEditPrompt.trim(),
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-sky-500 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                          >
                            <Sparkles className="h-3 w-3" /> Revise
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {activeVersions.length > 0 && (
                    <div className="rounded-xl border border-border bg-[#212121] p-3 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-medium">
                        <History className="h-3.5 w-3.5" /> Immutable Version History
                      </div>
                      <div className="space-y-1">
                        {activeVersions.map((v) => (
                          <div
                            key={v.id}
                            className="flex items-center justify-between rounded-lg border border-border/50 bg-[#171717] px-3 py-1.5 text-xs"
                          >
                            <span>
                              v{v.version} ({v.authorKind}) - {v.changeSummary} [{v.verificationStatus}]
                            </span>
                            {v.version !== activeArtifact.currentVersion && (
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateArtifact(activeArtifact.id, {
                                    action: "restore_version",
                                    version: v.version,
                                  })
                                }
                                className="text-sky-400 hover:underline"
                              >
                                Restore
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === "data" && (
            <div className="space-y-5">
              <div className="rounded-xl border border-border bg-[#212121] p-4 space-y-3">
                <h3 className="text-sm font-semibold">
                  Deterministic CSV / Tabular Data Analysis (No Code Sandbox)
                </h3>
                <textarea
                  rows={5}
                  value={csvInput}
                  onChange={(e) => setCsvInput(e.target.value)}
                  className="w-full rounded-lg border border-border bg-[#171717] p-2.5 font-mono text-xs text-foreground"
                />
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["profile", "Profile"],
                      ["quality", "Quality"],
                      ["pivot", "Pivot"],
                      ["correlate", "Correlate"],
                      ["transform", "Transform"],
                    ] as const
                  ).map(([op, label]) => (
                    <button
                      key={op}
                      type="button"
                      onClick={() => setAnalysisOp(op)}
                      className={`rounded-md px-2 py-1 text-[11px] ${
                        analysisOp === op
                          ? "bg-sky-500 text-white"
                          : "border border-border text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {(analysisOp === "pivot" || analysisOp === "correlate" || analysisOp === "transform") && (
                  <div className="grid gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={groupByColumn}
                      onChange={(e) => setGroupByColumn(e.target.value)}
                      placeholder="Group / filter column (e.g. Region)"
                      className="rounded-lg border border-border bg-[#171717] px-2.5 py-1.5 text-xs text-foreground"
                    />
                    <input
                      type="text"
                      value={valueColumn}
                      onChange={(e) => setValueColumn(e.target.value)}
                      placeholder="Value column (e.g. Revenue)"
                      className="rounded-lg border border-border bg-[#171717] px-2.5 py-1.5 text-xs text-foreground"
                    />
                    {analysisOp === "correlate" ? (
                      <input
                        type="text"
                        value={compareColumn}
                        onChange={(e) => setCompareColumn(e.target.value)}
                        placeholder="Compare column (e.g. Cost)"
                        className="rounded-lg border border-border bg-[#171717] px-2.5 py-1.5 text-xs text-foreground"
                      />
                    ) : (
                      <select
                        value={aggregation}
                        onChange={(e) => setAggregation(e.target.value as typeof aggregation)}
                        className="rounded-lg border border-border bg-[#171717] px-2.5 py-1.5 text-xs text-foreground"
                        aria-label="Aggregation"
                      >
                        <option value="sum">sum</option>
                        <option value="avg">avg</option>
                        <option value="count">count</option>
                        <option value="min">min</option>
                        <option value="max">max</option>
                      </select>
                    )}
                  </div>
                )}
                {analysisOp === "transform" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      Filter:
                      <input
                        type="text"
                        value={filterColumn}
                        onChange={(e) => setFilterColumn(e.target.value)}
                        className="w-24 rounded border border-border bg-[#171717] px-2 py-1 text-xs text-foreground"
                      />
                    </label>
                    <select
                      value={filterOp}
                      onChange={(e) => setFilterOp(e.target.value as typeof filterOp)}
                      className="rounded-lg border border-border bg-[#171717] px-2 py-1 text-xs text-foreground"
                      aria-label="Filter operator"
                    >
                      <option value="eq">equals</option>
                      <option value="neq">not equals</option>
                      <option value="contains">contains</option>
                      <option value="gt">greater than</option>
                      <option value="lt">less than</option>
                    </select>
                    <input
                      type="text"
                      value={filterValue}
                      onChange={(e) => setFilterValue(e.target.value)}
                      className="rounded-lg border border-border bg-[#171717] px-2 py-1 text-xs text-foreground"
                    />
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={deduplicate}
                        onChange={(e) => setDeduplicate(e.target.checked)}
                      />
                      Deduplicate
                    </label>
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={analysisBusy || !csvInput.trim()}
                    onClick={async () => {
                      setAnalysisBusy(true);
                      setAnalysisError(null);
                      const out = await onAnalyzeData({
                        csvText: csvInput,
                        operation: analysisOp,
                        ...(analysisOp === "pivot" || analysisOp === "transform"
                          ? { groupByColumn: groupByColumn.trim() || undefined, valueColumn: valueColumn.trim() || undefined, aggregation }
                          : {}),
                        ...(analysisOp === "correlate"
                          ? { valueColumn: valueColumn.trim() || undefined, compareColumn: compareColumn.trim() || undefined }
                          : {}),
                        ...(analysisOp === "transform"
                          ? {
                              filterColumn: filterColumn.trim() || undefined,
                              filterOp,
                              filterValue: filterValue.trim() || undefined,
                              deduplicate,
                            }
                          : {}),
                        persistAsArtifact: false,
                      });
                      setAnalysisBusy(false);
                      if (!out) {
                        setAnalysisError("Analysis failed. Check the CSV header and column names above.");
                      }
                      setAnalysisOutput(out);
                    }}
                    className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                  >
                    {analysisBusy ? "Running..." : `Run ${analysisOp}`}
                  </button>
                  <button
                    type="button"
                    disabled={analysisBusy || !csvInput.trim()}
                    onClick={async () => {
                      setAnalysisBusy(true);
                      setAnalysisError(null);
                      const out = await onAnalyzeData({
                        csvText: csvInput,
                        operation: analysisOp,
                        ...(analysisOp === "pivot" || analysisOp === "transform"
                          ? { groupByColumn: groupByColumn.trim() || undefined, valueColumn: valueColumn.trim() || undefined, aggregation }
                          : {}),
                        ...(analysisOp === "correlate"
                          ? { valueColumn: valueColumn.trim() || undefined, compareColumn: compareColumn.trim() || undefined }
                          : {}),
                        ...(analysisOp === "transform"
                          ? {
                              filterColumn: filterColumn.trim() || undefined,
                              filterOp,
                              filterValue: filterValue.trim() || undefined,
                              deduplicate,
                            }
                          : {}),
                        persistAsArtifact: true,
                        artifactName: `${analysisOp} Result`,
                      });
                      setAnalysisBusy(false);
                      if (!out) {
                        setAnalysisError("Analysis failed. Check the CSV header and column names above.");
                      }
                      setAnalysisOutput(out);
                    }}
                    className="rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-accent disabled:opacity-50"
                  >
                    Run &amp; Save Dataset Artifact
                  </button>
                </div>
                {analysisError && <p className="text-xs text-red-400">{analysisError}</p>}
                {analysisOutput && (
                  <pre className="max-h-56 overflow-auto rounded-lg border border-border bg-[#171717] p-3 text-[11px] text-foreground">
                    {JSON.stringify(analysisOutput, null, 2)}
                  </pre>
                )}
              </div>

              <div className="rounded-xl border border-border bg-[#212121] p-4 space-y-3">
                <h3 className="text-sm font-semibold">Chart Builder (SVG + CHART Artifact)</h3>
                <div className="flex flex-wrap gap-1.5">
                  {CHART_TYPES.map((ct) => (
                    <button
                      key={ct}
                      type="button"
                      onClick={() => setChartType(ct)}
                      className={`rounded-md px-2 py-1 text-[11px] ${
                        chartType === ct
                          ? "bg-sky-500 text-white"
                          : "border border-border text-muted-foreground"
                      }`}
                    >
                      {ct}
                    </button>
                  ))}
                </div>
                <div className="grid gap-2 sm:grid-cols-3">
                  <input
                    type="text"
                    value={chartTitle}
                    onChange={(e) => setChartTitle(e.target.value)}
                    placeholder="Chart title"
                    className="rounded-lg border border-border bg-[#171717] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={chartLabels}
                    onChange={(e) => setChartLabels(e.target.value)}
                    placeholder="Comma-separated labels"
                    className="rounded-lg border border-border bg-[#171717] px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={chartValues}
                    onChange={(e) => setChartValues(e.target.value)}
                    placeholder="Comma-separated numbers"
                    className="rounded-lg border border-border bg-[#171717] px-2.5 py-1.5 text-xs"
                  />
                </div>
                <button
                  type="button"
                  disabled={chartBusy}
                  onClick={async () => {
                    const labels = chartLabels.split(",").map((s) => s.trim()).filter(Boolean);
                    const rawValues = chartValues.split(",").map((v) => v.trim()).filter(Boolean);
                    const values = rawValues.map((v) => Number(v));
                    if (labels.length === 0 || rawValues.length === 0 || values.some((v) => !Number.isFinite(v))) {
                      setChartError("Enter at least one label and numeric values only.");
                      return;
                    }
                    if (labels.length !== values.length) {
                      setChartError(`Label count (${labels.length}) must match value count (${values.length}).`);
                      return;
                    }
                    setChartBusy(true);
                    setChartError(null);
                    const res = await onGenerateChart(
                      {
                        chartType,
                        title: chartTitle.trim() || "Chart",
                        labels,
                        series: [{ name: "Series 1", values }],
                      },
                      true
                    );
                    setChartBusy(false);
                    if (!res?.svg) {
                      setChartError("Chart generation failed. Check the values and try again.");
                    } else {
                      setChartSvg(res.svg);
                    }
                  }}
                  className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                >
                  {chartBusy ? "Generating..." : "Generate Chart & Save Artifact"}
                </button>
                {chartError && <p className="text-xs text-red-400">{chartError}</p>}
                {chartSvg && (
                  <div
                    className="rounded-xl border border-border bg-[#171717] p-3"
                    dangerouslySetInnerHTML={{ __html: chartSvg }}
                  />
                )}
              </div>
            </div>
          )}

          {tab === "templates" && (
            <div className="grid gap-3 sm:grid-cols-2">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="flex flex-col justify-between rounded-xl border border-border bg-[#212121] p-4 space-y-2"
                >
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-sky-400">
                      <span>{tpl.artifactType}</span>
                      <span>{tpl.category}</span>
                    </div>
                    <h4 className="text-sm font-semibold">{tpl.name}</h4>
                    <p className="text-xs text-muted-foreground">{tpl.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTemplateId(tpl.id);
                      setNewType(tpl.artifactType);
                      setNewName(tpl.name);
                      setTab("library");
                    }}
                    className="w-fit rounded-lg border border-border px-2.5 py-1 text-xs hover:bg-accent"
                  >
                    Use Template
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
    </>
  );

  if (embedded) {
    return <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">{body}</div>;
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="flex h-[90vh] max-h-[90vh] flex-col overflow-hidden border border-border bg-[#1b1b1b] p-0 text-foreground shadow-2xl sm:max-w-5xl"
        showCloseButton={false}
        aria-label="Productivity & Artifact Studio"
      >
        {body}
      </DialogContent>
    </Dialog>
  );
}

