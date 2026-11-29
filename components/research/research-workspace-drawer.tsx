"use client";

import { useState } from "react";
import {
  Bookmark,
  Download,
  ExternalLink,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  History,
  Send,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  CITATION_FORMAT_STYLES,
  type CitationFormatStyle,
} from "@/lib/core/research";
import type { ResearchWorkspaceSnapshot } from "@/lib/engine/research/workspace-repository";
import type { ResearchExportFormat } from "@/lib/engine/report/exports";

interface ResearchWorkspaceDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  snapshot: ResearchWorkspaceSnapshot | null;
  busy: boolean;
  error: string | null;
  onPauseRun: (researchId: string) => Promise<void>;
  onRetryOrResumeRun: (researchId: string) => Promise<void>;
  onSaveAnnotation: (
    researchId: string,
    payload: {
      targetType: "run" | "source" | "evidence" | "claim";
      targetId: string;
      bookmarked?: boolean;
      inclusionState?: "included" | "excluded";
      note?: string;
    }
  ) => Promise<void>;
  onAddManualSource: (
    researchId: string,
    payload: { url: string; title?: string; note?: string }
  ) => Promise<boolean>;
  onSaveReportVersion: (
    researchId: string,
    payload: {
      title?: string;
      markdown?: string;
      citationStyle?: CitationFormatStyle;
      changeNote?: string;
      restoreVersionId?: string;
      regenerateSection?: string;
      sectionInstruction?: string;
    }
  ) => Promise<boolean>;
  onRunFollowUp: (
    researchId: string,
    payload: { question: string; mode: "evidence_only" | "new_research" }
  ) => Promise<{
    mode: string;
    answer?: string;
    childResearchId?: string;
  } | null>;
  getExportUrl: (
    researchId: string,
    format: ResearchExportFormat,
    citationStyle: CitationFormatStyle
  ) => string;
}

type WorkspaceTab = "tasks" | "sources" | "evidence" | "report" | "followup";

export function ResearchWorkspaceDrawer({
  open,
  onOpenChange,
  snapshot,
  busy,
  error,
  onPauseRun,
  onRetryOrResumeRun,
  onSaveAnnotation,
  onAddManualSource,
  onSaveReportVersion,
  onRunFollowUp,
  getExportUrl,
}: ResearchWorkspaceDrawerProps) {
  const [tab, setTab] = useState<WorkspaceTab>("tasks");
  const [claimFilter, setClaimFilter] = useState<"all" | "supported" | "contested" | "needsReview">("all");
  const [manualUrl, setManualUrl] = useState("");
  const [manualTitle, setManualTitle] = useState("");
  const [citationStyle, setCitationStyle] = useState<CitationFormatStyle>("numbered");
  const [draftMarkdown, setDraftMarkdown] = useState<string | null>(null);
  const [changeNote, setChangeNote] = useState("");
  const [sectionHeading, setSectionHeading] = useState("Executive Summary");
  const [sectionInstruction, setSectionInstruction] = useState("");
  const [followUpQuery, setFollowUpQuery] = useState("");
  const [followUpMode, setFollowUpMode] = useState<"evidence_only" | "new_research">("evidence_only");
  const [followUpAnswer, setFollowUpAnswer] = useState<string | null>(null);

  const run = snapshot?.run;
  const latestVersion = snapshot?.reportVersions[0];
  const editorValue = draftMarkdown ?? latestVersion?.markdown ?? snapshot?.report?.overview ?? "";

  const filteredClaims = (snapshot?.claims ?? []).filter((c) => {
    if (claimFilter === "supported") return c.verificationStatus === "supported";
    if (claimFilter === "contested") return c.contested || c.verificationStatus === "contradicted";
    if (claimFilter === "needsReview") return Boolean(c.needsReview);
    return true;
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-4xl rounded-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Research Workspace Inspector
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Inspect execution tasks, manage sources, audit verified quotes and claims, edit report versions, and export citations.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-2.5 text-xs text-destructive">
            {error}
          </p>
        )}

        {!snapshot || !run ? (
          <div className="py-10 text-center text-xs text-muted-foreground">
            {busy ? "Loading research workspace..." : "No research workspace loaded."}
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#1a1a1a] p-3">
              <div className="space-y-0.5 min-w-0">
                <p className="truncate font-medium text-foreground">
                  {run.title || run.query}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  State: {run.state} · Preset: {run.preset || "deep"} · Sources: {snapshot.sources.length} · Claims: {snapshot.claims.length}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void onSaveAnnotation(run.id, {
                      targetType: "run",
                      targetId: run.id,
                      bookmarked: !run.bookmarked,
                    })
                  }
                  aria-pressed={Boolean(run.bookmarked)}
                  className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] ${
                    run.bookmarked
                      ? "border-white/40 bg-white/15 text-foreground"
                      : "border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Bookmark className="h-3 w-3" />
                  <span>{run.bookmarked ? "Bookmarked" : "Bookmark"}</span>
                </button>

                {run.state !== "COMPLETED" &&
                  run.state !== "PARTIAL" &&
                  run.state !== "CANCELLED" &&
                  run.state !== "PAUSED" && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onPauseRun(run.id)}
                      className="inline-flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-[11px] text-foreground hover:bg-white/10"
                    >
                      <Pause className="h-3 w-3" />
                      <span>Pause</span>
                    </button>
                  )}

                {(run.state === "PAUSED" || run.state === "FAILED") && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onRetryOrResumeRun(run.id)}
                    className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#171717]"
                  >
                    <Play className="h-3 w-3" />
                    <span>{run.state === "PAUSED" ? "Resume" : "Retry Failed"}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1 border-b border-border pb-2" role="tablist">
              {(
                [
                  { id: "tasks", label: `Tasks (${snapshot.tasks.length})` },
                  { id: "sources", label: `Sources (${snapshot.sources.length})` },
                  { id: "evidence", label: `Evidence & Claims (${snapshot.claims.length})` },
                  { id: "report", label: `Report & Versions (${snapshot.reportVersions.length})` },
                  { id: "followup", label: "Follow-up & Export" },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  onClick={() => setTab(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs transition-colors ${
                    tab === item.id
                      ? "bg-white/15 font-medium text-foreground"
                      : "text-muted-foreground hover:bg-white/5 hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {tab === "tasks" && (
              <div className="space-y-2">
                {snapshot.tasks.length === 0 ? (
                  <p className="rounded-xl border border-border bg-[#1b1b1b] p-3 text-muted-foreground">
                    This run executed without a custom approved task graph (standard orchestrator mode).
                  </p>
                ) : (
                  snapshot.tasks.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-[#1b1b1b] p-2.5"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">{t.title}</p>
                        <p className="text-[11px] text-muted-foreground">
                          {t.taskType} · attempts: {t.attemptCount}
                          {t.dependsOn.length > 0 ? ` · deps: ${t.dependsOn.join(", ")}` : ""}
                        </p>
                        {t.errorMessage && (
                          <p className="text-[11px] text-destructive">{t.errorMessage}</p>
                        )}
                      </div>
                      <span className="rounded-full border border-border px-2 py-0.5 text-[10px] font-medium text-foreground shrink-0">
                        {t.status}
                      </span>
                    </div>
                  ))
                )}

                {snapshot.knowledgeGaps.length > 0 && (
                  <div className="space-y-1.5 pt-2">
                    <p className="font-medium text-foreground">Detected Knowledge Gaps</p>
                    {snapshot.knowledgeGaps.map((g) => (
                      <div
                        key={g.id}
                        className="rounded-xl border border-border bg-[#171717] p-2.5"
                      >
                        <p className="font-medium text-foreground">
                          [{g.severity.toUpperCase()}] {g.description}
                        </p>
                        <p className="text-[11px] text-muted-foreground">{g.reason}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === "sources" && (
              <div className="space-y-3">
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!manualUrl.trim()) return;
                    const ok = await onAddManualSource(run.id, {
                      url: manualUrl.trim(),
                      title: manualTitle.trim() || undefined,
                    });
                    if (ok) {
                      setManualUrl("");
                      setManualTitle("");
                    }
                  }}
                  className="grid gap-2 rounded-xl border border-border bg-[#1a1a1a] p-3 sm:grid-cols-[1fr_200px_auto]"
                >
                  <input
                    type="url"
                    required
                    value={manualUrl}
                    onChange={(e) => setManualUrl(e.target.value)}
                    placeholder="Add verified HTTPS source URL..."
                    className="rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                  />
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder="Optional source title"
                    className="rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add URL</span>
                  </button>
                </form>

                {snapshot.sources.map((src, idx) => (
                  <div
                    key={src.id}
                    className="space-y-1.5 rounded-xl border border-border bg-[#1b1b1b] p-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono text-[10px] text-muted-foreground">
                            [{idx + 1}]
                          </span>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-foreground hover:underline truncate"
                          >
                            <span className="truncate">{src.title}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          {src.domain} · {src.sourceType || "web"} ·{" "}
                          {src.credibilityLabel?.replace(/_/g, " ") || "unverified"}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void onSaveAnnotation(run.id, {
                              targetType: "source",
                              targetId: src.id,
                              bookmarked: !src.bookmarked,
                            })
                          }
                          aria-pressed={src.bookmarked}
                          className={`rounded-md border px-2 py-0.5 text-[10px] ${
                            src.bookmarked
                              ? "border-white/40 bg-white/15 text-foreground"
                              : "border-border text-muted-foreground"
                          }`}
                        >
                          {src.bookmarked ? "Saved" : "Save"}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void onSaveAnnotation(run.id, {
                              targetType: "source",
                              targetId: src.id,
                              inclusionState:
                                src.inclusionState === "excluded" ? "included" : "excluded",
                            })
                          }
                          className={`rounded-md border px-2 py-0.5 text-[10px] ${
                            src.inclusionState === "excluded"
                              ? "border-destructive/50 bg-destructive/15 text-destructive"
                              : "border-border text-muted-foreground hover:text-foreground"
                          }`}
                        >
                          {src.inclusionState === "excluded" ? "Excluded (Restore)" : "Exclude"}
                        </button>
                      </div>
                    </div>
                    {src.snippet && (
                      <p className="text-[11px] text-muted-foreground line-clamp-2">{src.snippet}</p>
                    )}
                  </div>
                ))}
              </div>
            )}

            {tab === "evidence" && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      { id: "all", label: "All Claims" },
                      { id: "supported", label: "Supported" },
                      { id: "contested", label: "Contested / Contradicted" },
                      { id: "needsReview", label: "Needs Review" },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setClaimFilter(f.id)}
                      aria-pressed={claimFilter === f.id}
                      className={`rounded-full border px-2.5 py-1 text-[11px] ${
                        claimFilter === f.id
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                {filteredClaims.map((claim) => {
                  const supporting = snapshot.evidence.filter((ev) =>
                    claim.supportingEvidenceIds.includes(ev.id)
                  );
                  return (
                    <div
                      key={claim.id}
                      className="space-y-1.5 rounded-xl border border-border bg-[#1b1b1b] p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-foreground">{claim.text}</p>
                        <div className="flex items-center gap-1 shrink-0">
                          {claim.needsReview && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                              NEEDS REVIEW
                            </span>
                          )}
                          <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-foreground">
                            {claim.verificationStatus}
                          </span>
                        </div>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Independent sources: {claim.independentSourceCount}
                        {claim.verificationReason ? ` · ${claim.verificationReason}` : ""}
                      </p>
                      {supporting.slice(0, 2).map((ev) => (
                        <blockquote
                          key={ev.id}
                          className="rounded-lg border border-border/70 bg-[#151515] p-2 text-[11px] text-muted-foreground"
                        >
                          &ldquo;{ev.exactQuote}&rdquo;{" "}
                          <span className="font-mono text-[10px]">
                            ({ev.quoteVerified ? "quote verified" : "unverified quote"})
                          </span>
                        </blockquote>
                      ))}
                    </div>
                  );
                })}
              </div>
            )}

            {tab === "report" && (
              <div className="space-y-3">
                {latestVersion?.needsReview && (
                  <div className="flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    <span>
                      Current report version is marked Needs Review (user edit, source exclusion, or unverified citations).
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-muted-foreground mr-1">Citation Style:</span>
                    {CITATION_FORMAT_STYLES.map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => setCitationStyle(st)}
                        aria-pressed={citationStyle === st}
                        className={`rounded-md border px-2 py-0.5 text-[10px] uppercase ${
                          citationStyle === st
                            ? "border-white/40 bg-white/15 text-foreground"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                <textarea
                  rows={10}
                  value={editorValue}
                  onChange={(e) => setDraftMarkdown(e.target.value)}
                  className="w-full rounded-xl border border-border bg-[#171717] p-3 font-mono text-xs text-foreground"
                />

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={changeNote}
                    onChange={(e) => setChangeNote(e.target.value)}
                    placeholder="Change note for this version..."
                    className="flex-1 min-w-[200px] rounded-xl border border-border bg-[#1b1b1b] px-3 py-1.5 text-xs text-foreground"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      const ok = await onSaveReportVersion(run.id, {
                        markdown: editorValue,
                        citationStyle,
                        changeNote: changeNote.trim() || "Manual report edit",
                      });
                      if (ok) {
                        setDraftMarkdown(null);
                        setChangeNote("");
                      }
                    }}
                    className="rounded-full bg-white px-4 py-1.5 text-xs font-semibold text-[#171717] disabled:opacity-50"
                  >
                    Save Report Version
                  </button>
                </div>

                <div className="grid gap-2 rounded-xl border border-border bg-[#1a1a1a] p-3 sm:grid-cols-[200px_1fr_auto]">
                  <input
                    type="text"
                    value={sectionHeading}
                    onChange={(e) => setSectionHeading(e.target.value)}
                    placeholder="Section heading"
                    className="rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                  />
                  <input
                    type="text"
                    value={sectionInstruction}
                    onChange={(e) => setSectionInstruction(e.target.value)}
                    placeholder="Optional instruction for section regeneration..."
                    className="rounded-lg border border-border bg-[#151515] px-2.5 py-1.5 text-xs text-foreground"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      await onSaveReportVersion(run.id, {
                        markdown: editorValue,
                        citationStyle,
                        regenerateSection: sectionHeading.trim(),
                        sectionInstruction: sectionInstruction.trim() || undefined,
                      });
                      setDraftMarkdown(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-[#262626] px-3 py-1.5 text-xs text-foreground hover:bg-[#303030]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Regenerate Section</span>
                  </button>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center gap-1.5 font-medium text-foreground">
                    <History className="h-3.5 w-3.5" />
                    <span>Version History</span>
                  </div>
                  {snapshot.reportVersions.map((ver) => (
                    <div
                      key={ver.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-border bg-[#1b1b1b] px-3 py-2"
                    >
                      <div>
                        <p className="font-medium text-foreground">
                          v{ver.versionNumber} ({ver.authorKind})
                          {ver.needsReview ? " · Needs Review" : ""}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {ver.changeNote || ver.createdAt}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setDraftMarkdown(null);
                          void onSaveReportVersion(run.id, { restoreVersionId: ver.id });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] text-foreground hover:bg-white/10"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Restore</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "followup" && (
              <div className="space-y-4">
                <div className="space-y-2 rounded-xl border border-border bg-[#1a1a1a] p-3">
                  <p className="font-medium text-foreground">Follow-up Investigation</p>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => setFollowUpMode("evidence_only")}
                      aria-pressed={followUpMode === "evidence_only"}
                      className={`rounded-full border px-3 py-1 text-[11px] ${
                        followUpMode === "evidence_only"
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      Answer from Existing Evidence
                    </button>
                    <button
                      type="button"
                      onClick={() => setFollowUpMode("new_research")}
                      aria-pressed={followUpMode === "new_research"}
                      className={`rounded-full border px-3 py-1 text-[11px] ${
                        followUpMode === "new_research"
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      Start Linked Deep Research Run
                    </button>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={followUpQuery}
                      onChange={(e) => setFollowUpQuery(e.target.value)}
                      placeholder="Ask a follow-up question over these sources or branch deeper..."
                      className="flex-1 rounded-xl border border-border bg-[#151515] px-3 py-2 text-xs text-foreground"
                    />
                    <button
                      type="button"
                      disabled={busy || !followUpQuery.trim()}
                      onClick={async () => {
                        const res = await onRunFollowUp(run.id, {
                          question: followUpQuery.trim(),
                          mode: followUpMode,
                        });
                        if (res?.answer) setFollowUpAnswer(res.answer);
                        else if (res?.childResearchId) {
                          setFollowUpAnswer(
                            `Started linked follow-up research run ${res.childResearchId}.`
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-xl bg-white px-4 py-2 text-xs font-semibold text-[#171717] disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Run</span>
                    </button>
                  </div>
                  {followUpAnswer && (
                    <div className="rounded-xl border border-border bg-[#151515] p-3 text-xs text-foreground whitespace-pre-wrap">
                      {followUpAnswer}
                    </div>
                  )}
                </div>

                <div className="space-y-2 rounded-xl border border-border bg-[#1a1a1a] p-3">
                  <p className="font-medium text-foreground">
                    Export Research Bundle ({citationStyle.toUpperCase()})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {(
                      [
                        { id: "markdown", label: "Markdown (.md)" },
                        { id: "html", label: "HTML / Print PDF" },
                        { id: "json", label: "Full Bundle (.json)" },
                        { id: "csv_sources", label: "Sources CSV" },
                        { id: "csv_evidence", label: "Evidence CSV" },
                        { id: "csv_claims", label: "Claims CSV" },
                        { id: "bibtex", label: "BibTeX (.bib)" },
                        { id: "ris", label: "RIS (.ris)" },
                      ] as const
                    ).map((exp) => (
                      <a
                        key={exp.id}
                        href={getExportUrl(run.id, exp.id, citationStyle)}
                        download
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-[#212121] px-3 py-1.5 text-xs text-foreground hover:bg-[#2b2b2b]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>{exp.label}</span>
                      </a>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
