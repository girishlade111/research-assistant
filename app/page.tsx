"use client";

import { useState, useCallback, useRef, useEffect, memo } from "react";
import { Check, Copy, FileText, RotateCcw, SquarePen } from "lucide-react";
import { Sidebar, MobileMenuButton } from "@/components/layout/sidebar";
import { BrandMark } from "@/components/brand-mark";
import { ModelSelector } from "@/components/search/model-selector";
import { SearchInput } from "@/components/search/search-input";
import { ResponseArea, renderContent } from "@/components/response/response-area";
import { SourcesSection } from "@/components/response/sources-section";
import { ExportButtons } from "@/components/export/export-buttons";
import { ThinkingPanel } from "@/components/agents/thinking-panel";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMobile } from "@/hooks/use-mobile";
import { useResearchCache, type HistoryEntry } from "@/hooks/use-cache";
import { toResponseSections, toExportMarkdown } from "@/lib/engine/response-normalizer";
import { readSSEStream } from "@/lib/engine/sse-client";
import type {
  ChatMessage,
  LLMMessage,
  ResearchApiResponse,
  ResearchResult,
  SearchMode,
  WorkflowMode,
} from "@/lib/engine/types";
import type { ParsedFile } from "@/lib/engine/file-parser";

// ── Helpers ───────────────────────────────────────────────────

let msgCounter = 0;
function generateId(): string {
  return `${Date.now().toString(36)}-${(++msgCounter).toString(36)}`;
}

function createAssistantMessage(overrides?: Partial<ChatMessage>): ChatMessage {
  return {
    id: generateId(),
    role: "assistant",
    timestamp: Date.now(),
    sections: [],
    sources: [],
    fullResult: null,
    streamingText: "",
    steps: [],
    showSteps: false,
    statusMessage: "Thinking...",
    isStreaming: false,
    isLoading: true,
    error: null,
    ...overrides,
  };
}

function toConversationHistory(messages: ChatMessage[]): LLMMessage[] {
  return messages
    .filter((m) => m.role === "user" || (m.role === "assistant" && m.fullResult))
    .map((m) => {
      if (m.role === "user") {
        return { role: "user" as const, content: m.query ?? "" };
      }
      const result = m.fullResult!;
      return {
        role: "assistant" as const,
        content: [result.overview, result.details].filter(Boolean).join("\n\n"),
      };
    });
}

// ── Chat Message Row ───────────────────────────────────────────

const ChatMessageBubble = memo(
  function ChatMessageBubble({
    message,
    canRegenerate,
    onExport,
    onToggleSteps,
    onRegenerate,
    onResumeRun,
  }: {
    message: ChatMessage;
    canRegenerate: boolean;
    onExport: (result: ResearchResult, format: "md" | "pdf" | "txt") => void;
    onToggleSteps: (id: string) => void;
    onRegenerate: () => void;
    onResumeRun?: (researchId: string) => void;
  }) {
    const [copied, setCopied] = useState(false);

    if (message.role === "user") {
      return (
        <div className="mt-6 flex justify-end">
          <div className="max-w-[85%] sm:max-w-[75%] rounded-3xl bg-[#2f2f2f] px-5 py-3 text-[15px] leading-relaxed text-foreground">
            <p className="whitespace-pre-wrap break-words">{message.query}</p>
            {message.files && message.files.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {message.files.map((f, i) => (
                  <span
                    key={`${f.fileName}-${i}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-[#212121] px-2.5 py-1 text-xs text-muted-foreground"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    {f.fileName}
                  </span>
                ))}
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

    return (
      <div className="mt-6 flex items-start gap-3.5">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border bg-[#171717]">
          <BrandMark className="h-4 w-4 text-foreground" />
        </div>

        <div className="min-w-0 flex-1">
          {/* Step-by-step Thinking Panel */}
          {message.steps.length > 0 && (
            <ThinkingPanel
              steps={message.steps}
              isExpanded={message.showSteps}
              onToggle={() => onToggleSteps(message.id)}
              isActive={message.isLoading || message.isStreaming}
              durationMs={message.fullResult?.metadata.durationMs}
            />
          )}

          {/* Initial status before steps arrive */}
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

          {/* Live Streaming Output */}
          {message.streamingText && message.sections.length === 0 && (
            <div className="markdown-content text-[15px] leading-[1.7] text-foreground">
              {renderContent(message.streamingText)}
              {message.isStreaming && (
                <span className="ml-0.5 inline-block h-4 w-0.5 animate-pulse bg-foreground align-middle" />
              )}
            </div>
          )}

          {/* Error */}
          {message.error && (
            <div
              role="alert"
              className="mt-2 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
            >
              {message.error}
            </div>
          )}

          {/* Context/Attachment Truncation Disclosure */}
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

          {/* Finalized Sections */}
          {message.sections.length > 0 && (
            <ResponseArea
              sections={message.sections}
              isStreaming={message.isStreaming}
            />
          )}

          {/* Sources */}
          {message.sources.length > 0 && (
            <SourcesSection sources={message.sources} />
          )}

          {/* ChatGPT-style Action Bar */}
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
                  onClick={onRegenerate}
                  title="Regenerate response"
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

              {message.fullResult?.metadata.model && (
                <span className="ml-auto font-mono text-[11px] text-muted-foreground/70">
                  {message.fullResult.metadata.model.split("/").pop()}
                  {message.fullResult.metadata.durationMs > 0 &&
                    ` · ${(message.fullResult.metadata.durationMs / 1000).toFixed(1)}s`}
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
        prev.showSteps === next.showSteps &&
        prev.statusMessage === next.statusMessage &&
        prev.resumable === next.resumable &&
        prev.error === next.error &&
        prev.sections.length === next.sections.length &&
        prevProps.canRegenerate === nextProps.canRegenerate
      );
    }
    return false;
  }
);

// ── Starter Prompts ────────────────────────────────────────────

const STARTER_PROMPTS: { label: string; prompt: string; mode: WorkflowMode }[] = [
  {
    label: "Research AI agent patterns",
    prompt: "Compare single-agent step-by-step execution vs multi-agent orchestration for reliability and latency",
    mode: "research",
  },
  {
    label: "Explain technical architecture",
    prompt: "Explain how Server-Sent Events (SSE) streaming works in Next.js App Router",
    mode: "chat",
  },
  {
    label: "Draft a research plan",
    prompt: "Help me plan a research report on edge computing trends in 2026",
    mode: "planning",
  },
];

// ── Main Page ──────────────────────────────────────────────────

export default function HomePage() {
  const isMobile = useMobile();
  const {
    getCached,
    getCachedByKey,
    setCached,
    getHistory,
    deleteHistoryItem,
    clearHistory,
    saveActiveRun,
    getActiveRun,
    clearActiveRun,
  } = useResearchCache();

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [capabilities, setCapabilities] = useState<{
    chat: boolean;
    search: boolean;
    deepResearch: boolean;
  } | null>(null);

  useEffect(() => {
    if (isMobile) setSidebarOpen(false);
  }, [isMobile]);

  useEffect(() => {
    setHistory(getHistory());
    // Also hydrate persisted server history for current session
    fetch("/api/research/history")
      .then(async (res) => {
        if (res.status === 401) {
          setAuthOpen(true);
          return null;
        }
        return res.ok ? res.json() : null;
      })
      .then((data) => {
        if (!data?.runs || !Array.isArray(data.runs)) return;
        const local = getHistory();
        const existingQueries = new Set(local.map((h) => h.query.toLowerCase()));
        const merged = [...local];
        for (const r of data.runs) {
          if (!existingQueries.has(String(r.query).toLowerCase())) {
            merged.push({
              id: r.id,
              researchId: r.id,
              query: r.query,
              workflowMode: r.workflowMode,
              mode: r.mode,
              timestamp: Date.parse(r.createdAt) || Date.now(),
              model: r.selectedModel,
              cacheKey: "",
              status: r.state,
            });
          }
        }
        merged.sort((a, b) => b.timestamp - a.timestamp);
        setHistory(merged);
      })
      .catch(() => {});

    fetch("/api/health")
      .then((res) => (res.ok || res.status === 503 ? res.json() : null))
      .then((data) => {
        if (data?.capabilities) {
          setCapabilities({
            chat: Boolean(data.capabilities.chat),
            search: Boolean(data.capabilities.search),
            deepResearch: Boolean(data.capabilities.deepResearch),
          });
        }
      })
      .catch(() => {});
  }, [getHistory]);

  // ── Composer & Agent State ───────────────────────────────────
  const [query, setQuery] = useState("");
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>("chat");
  const [mode] = useState<SearchMode>("pro");
  const [selectedModel, setSelectedModel] = useState("auto");
  const [webSearchEnabled, setWebSearchEnabled] = useState(true);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [authOpen, setAuthOpen] = useState(false);
  const [operatorSecret, setOperatorSecret] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSubmitting, setAuthSubmitting] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeResearchIdRef = useRef<string | null>(null);
  const submittingRef = useRef(false);
  const scrollAnchorRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);

  const hasMessages = messages.length > 0;
  const lastMessage = messages[messages.length - 1];
  const isAnyLoading = Boolean(
    lastMessage?.role === "assistant" &&
      (lastMessage.isLoading || lastMessage.isStreaming)
  );
  const showHero = !hasMessages && !isAnyLoading;

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const handleScroll = () => {
      isNearBottomRef.current =
        container.scrollHeight - container.scrollTop - container.clientHeight < 140;
    };
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => container.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    if (isNearBottomRef.current && scrollAnchorRef.current) {
      scrollAnchorRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages]);

  const updateLastAssistant = useCallback(
    (updater: (msg: ChatMessage) => Partial<ChatMessage>) => {
      setMessages((prev) => {
        const copy = [...prev];
        const lastIdx = copy.length - 1;
        if (lastIdx >= 0 && copy[lastIdx].role === "assistant") {
          copy[lastIdx] = { ...copy[lastIdx], ...updater(copy[lastIdx]) };
        }
        return copy;
      });
    },
    []
  );

  const handleStop = useCallback(() => {
    submittingRef.current = false;
    const activeId = activeResearchIdRef.current;
    if (activeId) {
      fetch(`/api/research/${encodeURIComponent(activeId)}/cancel`, {
        method: "POST",
      }).catch(() => {});
      activeResearchIdRef.current = null;
    }
    clearActiveRun();
    abortRef.current?.abort();
    abortRef.current = null;
    updateLastAssistant((msg) => ({
      isLoading: false,
      isStreaming: false,
      statusMessage: null,
      sections:
        msg.sections.length === 0 && msg.streamingText
          ? [{ type: "paragraph", content: msg.streamingText }]
          : msg.sections,
      streamingText: "",
    }));
  }, [updateLastAssistant, clearActiveRun]);

  const handleNewThread = useCallback(() => {
    submittingRef.current = false;
    activeResearchIdRef.current = null;
    clearActiveRun();
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([]);
    setQuery("");
  }, [clearActiveRun]);

  const handleSelectHistory = useCallback(
    async (entry: HistoryEntry) => {
      abortRef.current?.abort();
      abortRef.current = null;
      submittingRef.current = false;

      setWorkflowMode(entry.workflowMode);
      let cached =
        (entry.cacheKey ? getCachedByKey(entry.cacheKey) : null) ??
        getCached(entry.query, entry.workflowMode, entry.mode, entry.model);

      let runMeta: { state?: string; errorMessage?: string; partialReason?: string } | null = null;
      if (!cached && entry.researchId) {
        try {
          const res = await fetch(`/api/research/${encodeURIComponent(entry.researchId)}/report`);
          if (res.ok) {
            const data = await res.json();
            if (data?.report) cached = data.report as ResearchResult;
          } else {
            const metaRes = await fetch(`/api/research/${encodeURIComponent(entry.researchId)}`);
            if (metaRes.ok) {
              const metaData = await metaRes.json();
              if (metaData?.run) runMeta = metaData.run;
            }
          }
        } catch {
          // ignore network error
        }
      }

      if (cached) {
        const userMsg: ChatMessage = {
          id: generateId(),
          role: "user",
          timestamp: entry.timestamp,
          query: entry.query,
          sections: [],
          sources: [],
          fullResult: null,
          streamingText: "",
          steps: [],
          showSteps: false,
          statusMessage: null,
          isStreaming: false,
          isLoading: false,
          error: null,
        };
        const assistantMsg = createAssistantMessage({
          researchId: entry.researchId,
          fullResult: cached,
          sections: toResponseSections(cached),
          sources: cached.sources,
          steps: cached.metadata.steps ?? [],
          showSteps: false,
          isLoading: false,
          isStreaming: false,
          statusMessage: null,
        });
        setMessages([userMsg, assistantMsg]);
        setQuery("");
      } else if (runMeta && entry.researchId) {
        const userMsg: ChatMessage = {
          id: generateId(),
          role: "user",
          timestamp: entry.timestamp,
          query: entry.query,
          sections: [],
          sources: [],
          fullResult: null,
          streamingText: "",
          steps: [],
          showSteps: false,
          statusMessage: null,
          isStreaming: false,
          isLoading: false,
          error: null,
        };
        const isTerminal =
          runMeta.state === "COMPLETED" ||
          runMeta.state === "PARTIAL" ||
          runMeta.state === "FAILED" ||
          runMeta.state === "CANCELLED";
        const assistantMsg = createAssistantMessage({
          researchId: entry.researchId,
          isLoading: false,
          isStreaming: false,
          showSteps: !isTerminal,
          resumable: !isTerminal,
          statusMessage: isTerminal ? null : `Interrupted in ${runMeta.state ?? "IN_PROGRESS"} stage`,
          error:
            runMeta.state === "FAILED" || runMeta.state === "CANCELLED"
              ? runMeta.errorMessage || runMeta.partialReason || `Research ${runMeta.state.toLowerCase()}`
              : null,
        });
        setMessages([userMsg, assistantMsg]);
        setQuery("");
      } else {
        setMessages([]);
        setQuery(entry.query);
      }
    },
    [getCached, getCachedByKey]
  );

  // Reconnect to any in-flight research run after a page reload
  useEffect(() => {
    const pending = getActiveRun();
    if (!pending) return;

    const userMsg: ChatMessage = {
      id: generateId(),
      role: "user",
      timestamp: pending.startedAt,
      query: pending.query,
      sections: [],
      sources: [],
      fullResult: null,
      streamingText: "",
      steps: [],
      showSteps: false,
      statusMessage: null,
      isStreaming: false,
      isLoading: false,
      error: null,
    };
    const assistantMsg = createAssistantMessage({
      researchId: pending.researchId,
      showSteps: true,
      statusMessage: "Reconnecting to active research...",
    });
    setMessages([userMsg, assistantMsg]);
    activeResearchIdRef.current = pending.researchId;

    const abort = new AbortController();
    abortRef.current = abort;

    fetch(`/api/research/${encodeURIComponent(pending.researchId)}/stream`, {
      signal: abort.signal,
    })
      .then(async (res) => {
        if (!res.ok) {
          clearActiveRun();
          return;
        }
        await readSSEStream(res, {
          onStatus: (message) => {
            if (message) updateLastAssistant(() => ({ statusMessage: message }));
          },
          onStep: (step) => {
            updateLastAssistant((msg) => {
              const existingIdx = msg.steps.findIndex((s) => s.id === step.id);
              const nextSteps = [...msg.steps];
              if (existingIdx >= 0) nextSteps[existingIdx] = step;
              else nextSteps.push(step);
              return { steps: nextSteps };
            });
          },
          onWorkflowMode: ({ mode: nextMode }) => setWorkflowMode(nextMode),
          onToken: (text) => {
            updateLastAssistant((msg) => ({
              streamingText: msg.streamingText + text,
              statusMessage: null,
            }));
          },
          onResult: (result) => {
            clearActiveRun();
            activeResearchIdRef.current = null;
            setCached(
              pending.query,
              result.metadata.workflowMode ?? pending.workflowMode,
              pending.mode,
              pending.model,
              result
            );
            updateLastAssistant(() => ({
              streamingText: "",
              fullResult: result,
              sections: toResponseSections(result),
              sources: result.sources,
              steps: result.metadata.steps ?? [],
              statusMessage: null,
            }));
            setHistory(getHistory());
          },
          onError: (message) => {
            clearActiveRun();
            updateLastAssistant(() => ({
              error: message,
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
            }));
          },
          onDone: () => {
            clearActiveRun();
            activeResearchIdRef.current = null;
            updateLastAssistant((msg) => ({
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
              showSteps: false,
              sections:
                msg.sections.length === 0 && msg.streamingText
                  ? [{ type: "paragraph", content: msg.streamingText }]
                  : msg.sections,
            }));
          },
        });
      })
      .catch(() => {
        // ignore abort on unmount
      });
  }, [getActiveRun, clearActiveRun, setCached, getHistory, updateLastAssistant]);

  const toggleSteps = useCallback((messageId: string) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, showSteps: !m.showSteps } : m
      )
    );
  }, []);

  const handleResumeRun = useCallback(
    async (researchId: string) => {
      abortRef.current?.abort();
      const abort = new AbortController();
      abortRef.current = abort;
      activeResearchIdRef.current = researchId;
      updateLastAssistant(() => ({
        isLoading: true,
        resumable: false,
        showSteps: true,
        error: null,
        statusMessage: "Resuming interrupted research...",
      }));
      try {
        const resumeRes = await fetch(`/api/research/${encodeURIComponent(researchId)}/resume`, {
          method: "POST",
          signal: abort.signal,
        });
        if (!resumeRes.ok) {
          const data = await resumeRes.json().catch(() => ({}));
          throw new Error(data?.error || `Failed to resume (${resumeRes.status})`);
        }
        const streamRes = await fetch(`/api/research/${encodeURIComponent(researchId)}/stream`, {
          signal: abort.signal,
        });
        if (!streamRes.ok) {
          throw new Error(`Failed to reconnect stream (${streamRes.status})`);
        }
        await readSSEStream(streamRes, {
          onStatus: (message) => {
            if (message) updateLastAssistant(() => ({ statusMessage: message }));
          },
          onStep: (step) => {
            updateLastAssistant((msg) => {
              const existingIdx = msg.steps.findIndex((s) => s.id === step.id);
              const nextSteps = [...msg.steps];
              if (existingIdx >= 0) nextSteps[existingIdx] = step;
              else nextSteps.push(step);
              return { steps: nextSteps };
            });
          },
          onWorkflowMode: ({ mode: nextMode }) => setWorkflowMode(nextMode),
          onToken: (text) => {
            updateLastAssistant((msg) => ({
              streamingText: msg.streamingText + text,
              statusMessage: null,
            }));
          },
          onResult: (result) => {
            clearActiveRun();
            activeResearchIdRef.current = null;
            updateLastAssistant(() => ({
              streamingText: "",
              fullResult: result,
              sections: toResponseSections(result),
              sources: result.sources,
              steps: result.metadata.steps ?? [],
              statusMessage: null,
            }));
            setHistory(getHistory());
          },
          onError: (message) => {
            clearActiveRun();
            activeResearchIdRef.current = null;
            updateLastAssistant(() => ({
              error: message,
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
            }));
          },
          onDone: () => {
            clearActiveRun();
            activeResearchIdRef.current = null;
            updateLastAssistant(() => ({
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
              showSteps: false,
            }));
          },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        updateLastAssistant(() => ({
          isLoading: false,
          isStreaming: false,
          statusMessage: null,
          error: err instanceof Error ? err.message : "Failed to resume research",
        }));
      }
    },
    [clearActiveRun, getHistory, updateLastAssistant]
  );

  const handleClearHistory = useCallback(() => {
    clearHistory();
    setHistory([]);
  }, [clearHistory]);

  const submitQuery = useCallback(
    async (
      rawQuery: string,
      files: ParsedFile[] = [],
      overrideWorkflowMode?: WorkflowMode,
      baseMessages?: ChatMessage[]
    ) => {
      const currentQuery = rawQuery.trim();
      if (!currentQuery || submittingRef.current) return;
      submittingRef.current = true;

      const activeWorkflow = overrideWorkflowMode ?? workflowMode;
      const sourceMessages = baseMessages ?? messages;

      const userMsg: ChatMessage = {
        id: generateId(),
        role: "user",
        timestamp: Date.now(),
        query: currentQuery,
        files: files.length > 0 ? files : undefined,
        sections: [],
        sources: [],
        fullResult: null,
        streamingText: "",
        steps: [],
        showSteps: false,
        statusMessage: null,
        isStreaming: false,
        isLoading: false,
        error: null,
      };

      const conversationHistory = toConversationHistory(sourceMessages);

      // Check cache only for fresh non-file queries
      if (files.length === 0 && !baseMessages) {
        const cached = getCached(currentQuery, activeWorkflow, mode, selectedModel);
        if (cached) {
          const assistantMsg = createAssistantMessage({
            fullResult: cached,
            sections: toResponseSections(cached),
            sources: cached.sources,
            steps: cached.metadata.steps ?? [],
            showSteps: false,
            isLoading: false,
            isStreaming: false,
            statusMessage: null,
          });
          setMessages([...sourceMessages, userMsg, assistantMsg]);
          setQuery("");
          setHistory(getHistory());
          submittingRef.current = false;
          return;
        }
      }

      const assistantMsg = createAssistantMessage({
        showSteps: activeWorkflow === "research",
      });
      setMessages([...sourceMessages, userMsg, assistantMsg]);
      setQuery("");

      abortRef.current?.abort();
      const abort = new AbortController();
      abortRef.current = abort;

      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `req_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

      let receivedAnyToken = false;
      let receivedResult = false;
      let receivedError = false;

      try {
        const res = await fetch("/api/research", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query: currentQuery,
            workflowMode: activeWorkflow,
            mode,
            model: selectedModel,
            webSearchEnabled,
            idempotencyKey,
            files,
            conversationHistory,
          }),
          signal: abort.signal,
        });

        const contentType = res.headers.get("content-type") ?? "";
        if (!res.ok || contentType.includes("application/json")) {
          const data: ResearchApiResponse = await res.json().catch(() => ({
            success: false,
            error: `Request failed (${res.status})`,
          }));
          if (res.status === 401) {
            setAuthOpen(true);
          }
          throw new Error(data.error ?? `Request failed (${res.status})`);
        }

        updateLastAssistant(() => ({
          isLoading: false,
          isStreaming: true,
        }));

        await readSSEStream(res, {
          onResearchCreated: ({ researchId }) => {
            activeResearchIdRef.current = researchId;
            saveActiveRun({
              researchId,
              query: currentQuery,
              workflowMode: activeWorkflow,
              mode,
              model: selectedModel,
              startedAt: Date.now(),
            });
            updateLastAssistant(() => ({ researchId }));
          },
          onStatus: (message) => {
            if (message) {
              updateLastAssistant(() => ({ statusMessage: message }));
            }
          },
          onStep: (step) => {
            updateLastAssistant((msg) => {
              const existingIdx = msg.steps.findIndex((s) => s.id === step.id);
              const nextSteps = [...msg.steps];
              if (existingIdx >= 0) {
                nextSteps[existingIdx] = step;
              } else {
                nextSteps.push(step);
              }
              return { steps: nextSteps };
            });
          },
          onWorkflowMode: ({ mode: nextMode }) => {
            setWorkflowMode(nextMode);
          },
          onToken: (text) => {
            if (text) receivedAnyToken = true;
            updateLastAssistant((msg) => ({
              streamingText: msg.streamingText + text,
              statusMessage: null,
            }));
          },
          onResult: (result) => {
            receivedResult = true;
            clearActiveRun();
            activeResearchIdRef.current = null;
            const sections = toResponseSections(result);
            setCached(
              currentQuery,
              result.metadata.workflowMode ?? activeWorkflow,
              mode,
              selectedModel,
              result
            );
            updateLastAssistant(() => ({
              streamingText: "",
              fullResult: result,
              sections,
              sources: result.sources,
              steps: result.metadata.steps ?? [],
              statusMessage: null,
            }));
            setHistory(getHistory());
          },
          onError: (message) => {
            receivedError = true;
            clearActiveRun();
            activeResearchIdRef.current = null;
            if (!receivedAnyToken && !receivedResult) {
              setQuery((prev) => prev || currentQuery);
            }
            updateLastAssistant(() => ({
              error: message,
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
            }));
          },
          onDone: () => {
            clearActiveRun();
            activeResearchIdRef.current = null;
            updateLastAssistant((msg) => ({
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
              showSteps: false,
              sections:
                !receivedError && msg.sections.length === 0 && msg.streamingText
                  ? [{ type: "paragraph", content: msg.streamingText }]
                  : msg.sections,
            }));
          },
        });

        // Guarantee finalized state even if server closed without explicit done
        updateLastAssistant((msg) => ({
          isLoading: false,
          isStreaming: false,
          statusMessage: null,
          sections:
            !receivedError && msg.sections.length === 0 && msg.streamingText
              ? [{ type: "paragraph", content: msg.streamingText }]
              : msg.sections,
        }));
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (!receivedAnyToken && !receivedResult) {
          setQuery((prev) => prev || currentQuery);
        }
        updateLastAssistant(() => ({
          isLoading: false,
          isStreaming: false,
          statusMessage: null,
          error: err instanceof Error ? err.message : "Something went wrong",
        }));
      } finally {
        submittingRef.current = false;
      }
    },
    [
      workflowMode,
      mode,
      selectedModel,
      webSearchEnabled,
      messages,
      getCached,
      setCached,
      getHistory,
      saveActiveRun,
      clearActiveRun,
      updateLastAssistant,
    ]
  );

  const handleSubmit = useCallback(
    (files: ParsedFile[] = []) => {
      if (isAnyLoading) return;
      void submitQuery(query, files);
    },
    [isAnyLoading, query, submitQuery]
  );

  const handleRegenerate = useCallback(() => {
    if (isAnyLoading || messages.length < 2) return;
    const lastUserIdx = messages.length - 2;
    const lastUser = messages[lastUserIdx];
    if (lastUser?.role !== "user" || !lastUser.query) return;
    const priorMessages = messages.slice(0, lastUserIdx);
    void submitQuery(lastUser.query, lastUser.files ?? [], undefined, priorMessages);
  }, [isAnyLoading, messages, submitQuery]);

  const handleExport = useCallback(
    async (result: ResearchResult, format: "md" | "pdf" | "txt") => {
      if (format === "pdf") {
        const { exportToPdf } = await import("@/lib/export-pdf");
        await exportToPdf(result);
        return;
      }

      const markdown = toExportMarkdown(result);
      const text =
        format === "txt"
          ? markdown
              .replace(/^#+\s+/gm, "")
              .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
              .replace(/^---$/gm, "")
          : markdown;

      const blob = new Blob([text], {
        type:
          format === "txt"
            ? "text/plain;charset=utf-8"
            : "text/markdown;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `resagent-report.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    },
    []
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        isMobile={isMobile}
        onNewThread={handleNewThread}
        history={history}
        onSelectHistory={handleSelectHistory}
        onClearHistory={handleClearHistory}
        onDeleteHistoryItem={(id) => setHistory(deleteHistoryItem(id))}
        activeQuery={
          messages.findLast?.((m) => m.role === "user")?.query ?? null
        }
      />

      <main className="relative flex flex-1 flex-col min-w-0 h-full">
        {/* Top Bar (ChatGPT Desktop Header) */}
        <header className="flex h-14 shrink-0 items-center justify-between px-3 sm:px-4">
          <div className="flex items-center gap-1.5">
            {!sidebarOpen && (
              <>
                <MobileMenuButton onClick={() => setSidebarOpen(true)} />
                <button
                  type="button"
                  onClick={handleNewThread}
                  title="New chat"
                  aria-label="New chat"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <SquarePen className="h-5 w-5" />
                </button>
              </>
            )}
            <ModelSelector
              selected={selectedModel}
              onSelect={setSelectedModel}
            />
          </div>
        </header>

        {/* Conversation Area */}
        {showHero ? (
          <div className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
            <div className="w-full max-w-2xl">
              <h1 className="mb-7 text-center text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
                What can I help with?
              </h1>

              <SearchInput
                value={query}
                onChange={setQuery}
                onSubmit={handleSubmit}
                onStop={handleStop}
                isLoading={isAnyLoading}
                workflowMode={workflowMode}
                onWorkflowModeChange={setWorkflowMode}
                webSearchEnabled={webSearchEnabled}
                onToggleWebSearch={() => setWebSearchEnabled((v) => !v)}
              />

              {/* Subtle starter chips */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      setWorkflowMode(item.mode);
                      void submitQuery(item.prompt, [], item.mode);
                    }}
                    className="rounded-full border border-border bg-[#262626] px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-[#2f2f2f] hover:text-foreground"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div
              ref={scrollContainerRef}
              className="flex-1 overflow-y-auto px-4 pb-6"
            >
              <div className="mx-auto w-full max-w-3xl pb-6">
                {messages.map((msg, index) => (
                  <ChatMessageBubble
                    key={msg.id}
                    message={msg}
                    canRegenerate={index === messages.length - 1}
                    onExport={handleExport}
                    onToggleSteps={toggleSteps}
                    onRegenerate={handleRegenerate}
                    onResumeRun={handleResumeRun}
                  />
                ))}
                <div ref={scrollAnchorRef} />
              </div>
            </div>

            {/* Bottom Composer */}
            <div className="shrink-0 px-4 pb-4 pt-2 bg-background">
              <div className="mx-auto w-full max-w-3xl">
                {capabilities &&
                  ((workflowMode === "research" && !capabilities.deepResearch) ||
                    (workflowMode !== "research" && webSearchEnabled && !capabilities.search) ||
                    !capabilities.chat) && (
                    <div
                      role="status"
                      className="mb-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200"
                    >
                      {!capabilities.chat
                        ? "AI provider unavailable. Configure an API key to send messages."
                        : workflowMode === "research" && !capabilities.deepResearch
                          ? "Deep research infrastructure offline (SearXNG/Crawl4AI unreachable). Normal chat works."
                          : "Web search service offline (SearXNG unreachable); chat answers will not cite live web results."}
                    </div>
                  )}
                <SearchInput
                  value={query}
                  onChange={setQuery}
                  onSubmit={handleSubmit}
                  onStop={handleStop}
                  isLoading={isAnyLoading}
                  workflowMode={workflowMode}
                  onWorkflowModeChange={setWorkflowMode}
                  webSearchEnabled={webSearchEnabled}
                  onToggleWebSearch={() => setWebSearchEnabled((v) => !v)}
                />
                <p className="mt-2 text-center text-[11px] text-muted-foreground/70">
                  Prompts and attached file excerpts are sent to external AI providers. Do not upload secrets or sensitive personal data.
                </p>
              </div>
            </div>
          </>
        )}
      </main>

      <Dialog open={authOpen} onOpenChange={setAuthOpen}>
        <DialogContent className="border border-border bg-popover sm:max-w-md rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-foreground">
              Operator Authentication
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Enter your operator access secret to start an authenticated session.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!operatorSecret.trim() || authSubmitting) return;
              setAuthSubmitting(true);
              setAuthError(null);
              try {
                const res = await fetch("/api/auth/session", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ secret: operatorSecret.trim() }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok || !data?.success) {
                  setAuthError(data?.error || "Invalid credentials");
                  return;
                }
                setOperatorSecret("");
                setAuthOpen(false);
              } catch {
                setAuthError("Failed to verify credentials");
              } finally {
                setAuthSubmitting(false);
              }
            }}
            className="space-y-3"
          >
            <input
              type="password"
              value={operatorSecret}
              onChange={(e) => setOperatorSecret(e.target.value)}
              placeholder="Operator access secret"
              aria-label="Operator access secret"
              className="w-full rounded-xl border border-border bg-[#212121] px-3.5 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-white/30"
            />
            {authError && (
              <p className="text-xs text-destructive">{authError}</p>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={authSubmitting || !operatorSecret.trim()}
                className="inline-flex h-9 items-center rounded-full bg-white px-4 text-xs font-semibold text-[#171717] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {authSubmitting ? "Verifying..." : "Unlock session"}
              </button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
