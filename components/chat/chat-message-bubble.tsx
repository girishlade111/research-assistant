"use client";

import { memo, useState } from "react";
import { Check, Copy, FileText, Layers, Pencil, RotateCcw } from "lucide-react";
import { BrandMark } from "@/components/brand-mark";
import { ThinkingPanel } from "@/components/agents/thinking-panel";
import { ResponseArea, renderContent } from "@/components/response/response-area";
import { SourcesSection } from "@/components/response/sources-section";
import { ExportButtons } from "@/components/export/export-buttons";
import type { ChatMessage, ResearchResult } from "@/lib/engine/types";

export const ChatMessageBubble = memo(
  function ChatMessageBubble({
    message,
    canRegenerate,
    compactDensity = false,
    onExport,
    onToggleSteps,
    onRegenerate,
    onEditUserMessage,
    onResumeRun,
    onInspectWorkspace,
  }: {
    message: ChatMessage;
    canRegenerate: boolean;
    compactDensity?: boolean;
    onExport: (result: ResearchResult, format: "md" | "pdf" | "txt") => void;
    onToggleSteps: (id: string) => void;
    onRegenerate: (assistantMessageId?: string) => void;
    onEditUserMessage?: (messageId: string, newContent: string) => Promise<void>;
    onResumeRun?: (researchId: string) => void;
    onInspectWorkspace?: (researchId: string) => void;
  }) {
    const [copied, setCopied] = useState(false);
    const [isEditing, setIsEditing] = useState(false);
    const [editText, setEditText] = useState(message.query ?? "");

    if (message.role === "user") {
      return (
        <div className={`${compactDensity ? "mt-3.5" : "mt-6"} group flex justify-end`}>
          <div className="max-w-[85%] sm:max-w-[75%] space-y-1.5">
            {isEditing ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!editText.trim() || !onEditUserMessage) return;
                  setIsEditing(false);
                  void onEditUserMessage(message.id, editText.trim());
                }}
                className="rounded-2xl border border-border bg-[#262626] p-3 space-y-2"
              >
                <textarea
                  value={editText}
                  onChange={(e) => setEditText(e.target.value)}
                  rows={3}
                  className="w-full min-w-[240px] rounded-lg bg-[#1c1c1c] p-2 text-sm text-foreground focus:outline-none"
                />
                <div className="flex justify-end gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setIsEditing(false);
                      setEditText(message.query ?? "");
                    }}
                    className="rounded-full border border-border px-3 py-1 text-muted-foreground"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="rounded-full bg-white px-3 py-1 font-semibold text-[#171717]"
                  >
                    Save & Branch
                  </button>
                </div>
              </form>
            ) : (
              <div className="rounded-3xl bg-[#2f2f2f] px-5 py-3 text-[15px] leading-relaxed text-foreground">
                <p className="whitespace-pre-wrap break-words">{message.query}</p>
                {message.files && message.files.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {message.files.map((f, i) => (
                      <span
                        key={`${f.fileName}-${i}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-[#212121] px-2 py-1 text-xs text-muted-foreground"
                      >
                        {f.inlineDataUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={f.inlineDataUrl}
                            alt={f.fileName}
                            className="h-5 w-5 rounded object-cover"
                          />
                        ) : (
                          <FileText className="h-3.5 w-3.5" />
                        )}
                        <span>{f.fileName}</span>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {!isEditing && onEditUserMessage && (
              <div className="flex justify-end opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                <button
                  type="button"
                  onClick={() => {
                    setEditText(message.query ?? "");
                    setIsEditing(true);
                  }}
                  title="Edit message and create branch"
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <Pencil className="h-3 w-3" />
                  <span>Edit</span>
                </button>
              </div>
            )}
          </div>
        </div>
      );
    }

    const isFinalized = !message.isLoading && !message.isStreaming;
    const rawCopyText =
      message.fullResult?.overview ??
      message.streamingText ??
      message.sections.map((s) => s.content).join("\n\n") ??
      "";

    const handleCopyResponse = () => {
      if (!rawCopyText) return;
      navigator.clipboard
        .writeText(rawCopyText)
        .then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        })
        .catch(() => {});
    };

    const meta = message.fullResult?.metadata;
    const costLabel =
      meta?.actualCostUsd !== null && meta?.actualCostUsd !== undefined
        ? `$${meta.actualCostUsd.toFixed(5)}`
        : meta?.estimatedCostUsd !== null && meta?.estimatedCostUsd !== undefined
          ? `~$${meta.estimatedCostUsd.toFixed(5)}`
          : null;

    return (
      <div className={`${compactDensity ? "mt-3.5" : "mt-6"} flex items-start gap-3.5`}>
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-[#171717]">
          <BrandMark className="h-4 w-4 text-foreground" />
        </div>

        <div className="min-w-0 flex-1">
          {message.steps.length > 0 && (
            <ThinkingPanel
              steps={message.steps}
              isExpanded={message.showSteps}
              onToggle={() => onToggleSteps(message.id)}
              isActive={message.isLoading || message.isStreaming}
              durationMs={message.fullResult?.metadata.durationMs}
            />
          )}

          {message.statusMessage &&
            message.steps.length === 0 &&
            !message.streamingText &&
            message.sections.length === 0 && (
              <div
                role="status"
                aria-live="polite"
                className="flex flex-wrap items-center gap-2 py-1 text-sm text-muted-foreground"
              >
                <span className="h-2 w-2 rounded-full bg-foreground/70 animate-pulse" />
                <span>{message.statusMessage}</span>
                {message.resumable && message.researchId && onResumeRun && (
                  <button
                    type="button"
                    onClick={() => onResumeRun(message.researchId!)}
                    className="ml-2 inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-[#262626] px-2.5 text-xs font-medium text-foreground hover:bg-[#323232]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>Resume research</span>
                  </button>
                )}
              </div>
            )}

          {message.streamingText && message.sections.length === 0 && (
            <div
              aria-live="polite"
              className="markdown-content text-[15px] leading-[1.7] text-foreground"
            >
              {renderContent(message.streamingText)}
              {message.isStreaming && (
                <span className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-foreground align-middle" />
              )}
            </div>
          )}

          {message.error && (
            <div
              role="alert"
              className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              <span>{message.error}</span>
              {isFinalized && (
                <button
                  type="button"
                  onClick={() => onRegenerate(message.id)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-destructive/40 px-2.5 text-xs font-medium text-destructive hover:bg-destructive/15"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          )}

          {message.fullResult?.metadata.contextBudget?.truncated && (
            <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
              <p className="font-medium">Context budget notice: some input was omitted or truncated.</p>
              <ul className="mt-1 list-disc pl-4 space-y-0.5 text-amber-200/90">
                {message.fullResult.metadata.contextBudget.truncationReasons.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {message.sections.length > 0 && (
            <ResponseArea
              sections={message.sections}
              isStreaming={message.isStreaming}
            />
          )}

          {message.sources.length > 0 && (
            <SourcesSection sources={message.sources} />
          )}

          {meta?.knowledgeRetrieval && meta.knowledgeRetrieval.citations.length > 0 && (
            <div className="mt-2.5 rounded-xl border border-border bg-[#1d1d1d] p-2.5 text-xs space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span className="font-medium text-foreground">
                  Knowledge Citations ({meta.knowledgeRetrieval.citations.length})
                </span>
                <span>strategy: {meta.knowledgeRetrieval.actualStrategy}</span>
              </div>
              <div className="space-y-1">
                {meta.knowledgeRetrieval.citations.map((cit) => (
                  <div
                    key={cit.citationId}
                    className="rounded-lg border border-border/70 bg-[#252525] px-2.5 py-1.5 text-[11px]"
                  >
                    <div className="font-medium text-foreground">
                      [{cit.label}] {cit.sourceTitle}
                      {cit.pageNumber !== undefined ? ` (p.${cit.pageNumber})` : ""}
                      {cit.sectionPath ? ` - ${cit.sectionPath}` : ""}
                    </div>
                    <p className="mt-0.5 text-muted-foreground line-clamp-2">{cit.quote}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {isFinalized && !message.error && (rawCopyText || message.fullResult) && (
            <div className="mt-3 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {rawCopyText && (
                <button
                  type="button"
                  onClick={handleCopyResponse}
                  title="Copy response"
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 transition-colors hover:bg-accent hover:text-foreground"
                >
                  {copied ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              )}

              {canRegenerate && (
                <button
                  type="button"
                  onClick={() => onRegenerate(message.id)}
                  title="Regenerate alternative response (preserves history)"
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 transition-colors hover:bg-accent hover:text-foreground"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Regenerate</span>
                </button>
              )}

              {message.fullResult && (
                <ExportButtons
                  onExport={(format) => onExport(message.fullResult!, format)}
                />
              )}

              {onInspectWorkspace &&
                (message.researchId || message.fullResult?.metadata?.researchId) && (
                  <button
                    type="button"
                    onClick={() =>
                      onInspectWorkspace(
                        message.researchId || message.fullResult!.metadata.researchId!
                      )
                    }
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2 transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>Inspect Workspace</span>
                  </button>
                )}

              {meta?.model && (
                <span className="ml-auto font-mono text-[11px] text-muted-foreground/70">
                  {meta.agentName ? `${meta.agentName} v${meta.agentVersion ?? 1} · ` : ""}
                  {meta.isFallback && meta.requestedModel && meta.requestedModel !== "auto"
                    ? `${meta.requestedModel.split("/").pop()} -> ${meta.model.split("/").pop()}`
                    : meta.model.split("/").pop()}
                  {meta.tokensUsed > 0 && ` · ${meta.tokensUsed.toLocaleString()} tok`}
                  {costLabel && ` · ${costLabel}`}
                  {meta.durationMs > 0 && ` · ${(meta.durationMs / 1000).toFixed(1)}s`}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    );
  },
  (prevProps, nextProps) => {
    const prev = prevProps.message;
    const next = nextProps.message;
    if (
      !prev.isLoading &&
      !prev.isStreaming &&
      !next.isLoading &&
      !next.isStreaming
    ) {
      return (
        prev.id === next.id &&
        prev.query === next.query &&
        prev.showSteps === next.showSteps &&
        prev.statusMessage === next.statusMessage &&
        prev.resumable === next.resumable &&
        prev.error === next.error &&
        prev.sections.length === next.sections.length &&
        prevProps.canRegenerate === nextProps.canRegenerate &&
        prevProps.compactDensity === nextProps.compactDensity
      );
    }
    return false;
  }
);
