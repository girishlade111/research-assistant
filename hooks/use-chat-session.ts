"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import type {
  AppSettings,
  ConversationMessageRecord,
  ConversationSummary,
  RoutingStrategy,
} from "@/lib/core/contracts";
import type { ResearchPresetId, ResearchRunConfig } from "@/lib/core/research";
import type { ParsedFile } from "@/lib/engine/file-parser";
import { toExportMarkdown, toResponseSections } from "@/lib/engine/response-normalizer";
import { readSSEStream } from "@/lib/engine/sse-client";
import type {
  ChatMessage,
  LLMMessage,
  ResearchApiResponse,
  ResearchResult,
  SearchMode,
  WorkflowMode,
} from "@/lib/engine/types";
import type { HistoryEntry } from "./use-cache";
import { useConversations } from "./use-conversations";

let msgCounter = 0;
function generateId(prefix = "msg"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${(++msgCounter).toString(36)}`;
}

function createAssistantMessage(overrides?: Partial<ChatMessage>): ChatMessage {
  return {
    id: generateId("msg"),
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
    .filter(
      (m) =>
        m.role === "user" ||
        (m.role === "assistant" && (m.fullResult || m.sections.length > 0))
    )
    .map((m) => {
      if (m.role === "user") {
        return { role: "user" as const, content: m.query ?? "" };
      }
      if (m.fullResult) {
        return {
          role: "assistant" as const,
          content: [m.fullResult.overview, m.fullResult.details]
            .filter(Boolean)
            .join("\n\n"),
        };
      }
      return {
        role: "assistant" as const,
        content: m.sections.map((s) => s.content).join("\n\n"),
      };
    });
}

function mapPersistedMessagesToUi(records: ConversationMessageRecord[]): ChatMessage[] {
  return records.map((rec) => {
    const ts = Date.parse(rec.createdAt) || Date.now();
    if (rec.role === "user") {
      return {
        id: rec.id,
        role: "user",
        timestamp: ts,
        query: rec.content,
        files: rec.attachments?.map((a) => ({
          fileName: a.fileName,
          fileType: a.fileType,
          content: "",
          truncated: a.truncated,
          pageCount: a.pageCount,
          processedPages: a.processedPages,
        })),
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
    }

    const fullResult = rec.metadata?.fullResult ?? null;
    const sections = fullResult
      ? toResponseSections(fullResult)
      : rec.content
        ? [{ type: "paragraph" as const, content: rec.content }]
        : [];
    const isPendingOrStreaming = rec.status === "PENDING" || rec.status === "STREAMING";

    return {
      id: rec.id,
      researchId: rec.researchId,
      parentMessageId: rec.parentMessageId,
      branchId: rec.branchId,
      isActiveBranch: rec.isActiveBranch,
      editedAt: rec.editedAt,
      role: "assistant",
      timestamp: ts,
      sections,
      sources: fullResult?.sources ?? [],
      fullResult,
      streamingText: "",
      workflowMode: rec.workflowMode,
      steps: rec.metadata?.steps ?? fullResult?.metadata.steps ?? [],
      showSteps: false,
      statusMessage: isPendingOrStreaming ? "Interrupted before completion" : null,
      isStreaming: false,
      isLoading: false,
      resumable: isPendingOrStreaming && Boolean(rec.researchId),
      error:
        rec.status === "FAILED"
          ? rec.errorMessage || "Response failed"
          : rec.status === "CANCELLED"
            ? rec.errorMessage || "Generation stopped"
            : null,
    };
  });
}

export function useChatSession(options: {
  settings: AppSettings;
  onAuthRequired: () => void;
}) {
  const { settings, onAuthRequired } = options;
  const convApi = useConversations();
  const {
    cache,
    conversations,
    archivedConversations,
    activeConversationId,
    activeConversation,
    branches,
    setActiveConversationId,
    readStoredActiveConversationId,
    legacyHistory,
    setLegacyHistory,
    refreshConversations,
    createConversation,
    loadConversationDetail,
    updateConversationSettings,
    renameConversation,
    archiveConversation,
    restoreConversation,
    duplicateConversation,
    exportConversation,
    editMessageAndBranch,
    switchBranch,
    deleteConversation,
  } = convApi;

  const [query, setQuery] = useState("");
  const [workflowMode, setWorkflowMode] = useState<WorkflowMode>(settings.defaultWorkflowMode);
  const [mode, setMode] = useState<SearchMode>(settings.research.defaultSearchMode);
  const [selectedModel, setSelectedModel] = useState<string>(settings.defaultModel);
  const [routingStrategy, setRoutingStrategy] = useState<RoutingStrategy>(
    settings.generation?.routingStrategy ?? "auto"
  );
  const [webSearchEnabled, setWebSearchEnabled] = useState<boolean>(
    settings.defaultWebSearchEnabled
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);

  const userTouchedControlsRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const activeResearchIdRef = useRef<string | null>(null);
  const submittingRef = useRef(false);

  // Apply server-persisted defaults once unless user already interacted
  useEffect(() => {
    if (userTouchedControlsRef.current) return;
    setWorkflowMode(settings.defaultWorkflowMode);
    setMode(settings.research.defaultSearchMode);
    setSelectedModel(settings.defaultModel);
    setRoutingStrategy(settings.generation?.routingStrategy ?? "auto");
    setWebSearchEnabled(settings.defaultWebSearchEnabled);
  }, [settings]);

  // Initial load: server conversations + restore stored active conversation if no active run
  useEffect(() => {
    void refreshConversations({ onUnauthorized: onAuthRequired }).then(async () => {
      const pending = cache.getActiveRun();
      if (pending) return;
      const storedId = readStoredActiveConversationId();
      if (!storedId) return;
      const detail = await loadConversationDetail(storedId);
      if (detail) {
        setWorkflowMode(detail.conversation.workflowMode);
        setSelectedModel(detail.conversation.selectedModel);
        setMessages(mapPersistedMessagesToUi(detail.messages));
      }
    });
  }, [
    cache,
    loadConversationDetail,
    onAuthRequired,
    readStoredActiveConversationId,
    refreshConversations,
  ]);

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

  // Reconnect to any in-flight research run after page reload
  useEffect(() => {
    const pending = cache.getActiveRun();
    if (!pending) return;

    const userMsg: ChatMessage = {
      id: generateId("msg"),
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
          cache.clearActiveRun();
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
            cache.clearActiveRun();
            activeResearchIdRef.current = null;
            cache.setCached(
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
            setLegacyHistory(cache.getHistory());
            void refreshConversations();
          },
          onError: (message) => {
            cache.clearActiveRun();
            updateLastAssistant(() => ({
              error: message,
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
            }));
          },
          onDone: () => {
            cache.clearActiveRun();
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
      .catch(() => {});
  }, [cache, refreshConversations, setLegacyHistory, updateLastAssistant]);

  const handleStop = useCallback(() => {
    submittingRef.current = false;
    const activeId = activeResearchIdRef.current;
    if (activeId) {
      fetch(`/api/research/${encodeURIComponent(activeId)}/cancel`, {
        method: "POST",
      }).catch(() => {});
      activeResearchIdRef.current = null;
    }
    cache.clearActiveRun();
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
  }, [cache, updateLastAssistant]);

  const handleNewThread = useCallback(() => {
    submittingRef.current = false;
    activeResearchIdRef.current = null;
    cache.clearActiveRun();
    abortRef.current?.abort();
    abortRef.current = null;
    setActiveConversationId(null);
    setMessages([]);
    setQuery("");
  }, [cache, setActiveConversationId]);

  const handleSelectConversation = useCallback(
    async (conv: ConversationSummary) => {
      abortRef.current?.abort();
      abortRef.current = null;
      submittingRef.current = false;
      const detail = await loadConversationDetail(conv.id);
      if (!detail) return;
      setWorkflowMode(detail.conversation.workflowMode);
      setSelectedModel(detail.conversation.selectedModel);
      setMessages(mapPersistedMessagesToUi(detail.messages));
      setQuery("");
    },
    [loadConversationDetail]
  );

  const handleSelectLegacyHistory = useCallback(
    async (entry: HistoryEntry) => {
      abortRef.current?.abort();
      abortRef.current = null;
      submittingRef.current = false;
      setActiveConversationId(null);
      setWorkflowMode(entry.workflowMode);

      let cached =
        (entry.cacheKey ? cache.getCachedByKey(entry.cacheKey) : null) ??
        cache.getCached(entry.query, entry.workflowMode, entry.mode, entry.model);

      if (!cached && entry.researchId) {
        try {
          const res = await fetch(`/api/research/${encodeURIComponent(entry.researchId)}/report`);
          if (res.ok) {
            const data = await res.json();
            if (data?.report) cached = data.report as ResearchResult;
          }
        } catch {
          // ignore
        }
      }

      if (cached) {
        setMessages([
          {
            id: generateId("msg"),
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
          },
          createAssistantMessage({
            researchId: entry.researchId,
            fullResult: cached,
            sections: toResponseSections(cached),
            sources: cached.sources,
            steps: cached.metadata.steps ?? [],
            showSteps: false,
            isLoading: false,
            isStreaming: false,
            statusMessage: null,
          }),
        ]);
        setQuery("");
      } else {
        setMessages([]);
        setQuery(entry.query);
      }
    },
    [cache, setActiveConversationId]
  );

  const toggleSteps = useCallback((messageId: string) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, showSteps: !m.showSteps } : m))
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
            cache.clearActiveRun();
            activeResearchIdRef.current = null;
            updateLastAssistant(() => ({
              streamingText: "",
              fullResult: result,
              sections: toResponseSections(result),
              sources: result.sources,
              steps: result.metadata.steps ?? [],
              statusMessage: null,
            }));
            setLegacyHistory(cache.getHistory());
            void refreshConversations();
          },
          onError: (message) => {
            cache.clearActiveRun();
            activeResearchIdRef.current = null;
            updateLastAssistant(() => ({
              error: message,
              isLoading: false,
              isStreaming: false,
              statusMessage: null,
            }));
          },
          onDone: () => {
            cache.clearActiveRun();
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
    [cache, refreshConversations, setLegacyHistory, updateLastAssistant]
  );

  const submitQuery = useCallback(
    async (
      rawQuery: string,
      files: ParsedFile[] = [],
      overrideWorkflowMode?: WorkflowMode,
      baseMessages?: ChatMessage[],
      extraOptions?: {
        regenerateFromMessageId?: string;
        branchId?: string;
        skipUserMessageAppend?: boolean;
        workspaceId?: string;
        projectId?: string;
        selectedAttachmentIds?: string[];
        selectedNoteIds?: string[];
        selectedSourceIds?: string[];
        selectedResearchIds?: string[];
        knowledgeBaseIds?: string[];
        selectedDocumentIds?: string[];
        retrievalStrategy?: "keyword" | "semantic" | "hybrid" | "auto";
        ragMode?: "knowledge_only" | "hybrid_chat" | "project_knowledge" | "document_compare" | "multi_document_synthesis";
        useMemory?: boolean;
        memoryScopeMode?: "all" | "personal" | "project" | "off";
        agentId?: string;
        skillIds?: string[];
        skillInputs?: Record<string, unknown>;
        useAgentRuntime?: boolean;
        externalResources?: Array<{
          connectorInstanceId: string;
          externalResourceId: string;
          title?: string;
          url?: string;
        }>;
        mcpToolIds?: string[];
        externalPrivacyAcknowledged?: boolean;
        preset?: ResearchPresetId;
        planDraftId?: string;
        configOverrides?: Partial<ResearchRunConfig>;
      }
    ) => {
      const currentQuery = rawQuery.trim();
      if (!currentQuery || submittingRef.current) return;
      submittingRef.current = true;
      setFallbackNotice(null);

      const activeWorkflow = overrideWorkflowMode ?? workflowMode;
      const sourceMessages = baseMessages ?? messages;
      const userMessageId = generateId("msg");
      const assistantMessageId = generateId("msg");

      const userMsg: ChatMessage = {
        id: userMessageId,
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

      // Ensure a server-backed conversation exists for new threads
      let targetConversationId = activeConversationId;
      if (!targetConversationId) {
        const created = await createConversation({
          title: currentQuery,
          workflowMode: activeWorkflow,
          searchMode: mode,
          selectedModel,
          ...(extraOptions?.workspaceId ? { workspaceId: extraOptions.workspaceId } : {}),
          ...(extraOptions?.projectId ? { projectId: extraOptions.projectId } : {}),
        });
        targetConversationId = created?.id ?? null;
      }

      const assistantMsg = createAssistantMessage({
        id: assistantMessageId,
        showSteps: activeWorkflow === "research" || settings.ui.showStepsByDefault,
      });
      setMessages(
        extraOptions?.skipUserMessageAppend
          ? [...sourceMessages, assistantMsg]
          : [...sourceMessages, userMsg, assistantMsg]
      );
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
            routingStrategy,
            webSearchEnabled,
            idempotencyKey,
            ...(targetConversationId ? { conversationId: targetConversationId } : {}),
            ...(extraOptions?.regenerateFromMessageId
              ? { regenerateFromMessageId: extraOptions.regenerateFromMessageId }
              : { userMessageId }),
            assistantMessageId,
            ...(extraOptions?.branchId ? { branchId: extraOptions.branchId } : {}),
            ...(extraOptions?.workspaceId ? { workspaceId: extraOptions.workspaceId } : {}),
            ...(extraOptions?.projectId ? { projectId: extraOptions.projectId } : {}),
            ...(extraOptions?.selectedAttachmentIds?.length
              ? { selectedAttachmentIds: extraOptions.selectedAttachmentIds }
              : {}),
            ...(extraOptions?.selectedNoteIds?.length
              ? { selectedNoteIds: extraOptions.selectedNoteIds }
              : {}),
            ...(extraOptions?.selectedSourceIds?.length
              ? { selectedSourceIds: extraOptions.selectedSourceIds }
              : {}),
            ...(extraOptions?.selectedResearchIds?.length
              ? { selectedResearchIds: extraOptions.selectedResearchIds }
              : {}),
            ...(extraOptions?.knowledgeBaseIds?.length
              ? { knowledgeBaseIds: extraOptions.knowledgeBaseIds }
              : {}),
            ...(extraOptions?.selectedDocumentIds?.length
              ? { selectedDocumentIds: extraOptions.selectedDocumentIds }
              : {}),
            ...(extraOptions?.retrievalStrategy
              ? { retrievalStrategy: extraOptions.retrievalStrategy }
              : {}),
            ...(extraOptions?.ragMode ? { ragMode: extraOptions.ragMode } : {}),
            ...(extraOptions?.useMemory !== undefined
              ? { useMemory: extraOptions.useMemory }
              : {}),
            ...(extraOptions?.memoryScopeMode
              ? { memoryScopeMode: extraOptions.memoryScopeMode }
              : {}),
            ...(extraOptions?.agentId ? { agentId: extraOptions.agentId } : {}),
            ...(extraOptions?.skillIds?.length ? { skillIds: extraOptions.skillIds } : {}),
            ...(extraOptions?.skillInputs ? { skillInputs: extraOptions.skillInputs } : {}),
            ...(extraOptions?.useAgentRuntime ? { useAgentRuntime: true } : {}),
            ...(extraOptions?.externalResources?.length
              ? { externalResources: extraOptions.externalResources }
              : {}),
            ...(extraOptions?.mcpToolIds?.length ? { mcpToolIds: extraOptions.mcpToolIds } : {}),
            ...(extraOptions?.externalPrivacyAcknowledged
              ? { externalPrivacyAcknowledged: true }
              : {}),
            ...(extraOptions?.preset ? { preset: extraOptions.preset } : {}),
            ...(extraOptions?.planDraftId ? { planDraftId: extraOptions.planDraftId } : {}),
            ...(extraOptions?.configOverrides ? { configOverrides: extraOptions.configOverrides } : {}),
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
            onAuthRequired();
          }
          throw new Error(data.error ?? `Request failed (${res.status})`);
        }

        updateLastAssistant(() => ({
          isLoading: false,
          isStreaming: true,
        }));

        await readSSEStream(res, {
          onModelFallback: (evt) => {
            setFallbackNotice(
              `Switched from ${evt.fromModel.split("/").pop()} to ${evt.toModel.split("/").pop()}${evt.reason ? ` (${evt.reason})` : ""}`
            );
          },
          onResearchCreated: ({ researchId }) => {
            activeResearchIdRef.current = researchId;
            cache.saveActiveRun({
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
            cache.clearActiveRun();
            activeResearchIdRef.current = null;
            const sections = toResponseSections(result);
            cache.setCached(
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
            setLegacyHistory(cache.getHistory());
            if (targetConversationId) {
              void loadConversationDetail(targetConversationId);
            }
            void refreshConversations();
          },
          onError: (message) => {
            receivedError = true;
            cache.clearActiveRun();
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
            cache.clearActiveRun();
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
      activeConversationId,
      cache,
      createConversation,
      loadConversationDetail,
      messages,
      mode,
      onAuthRequired,
      refreshConversations,
      routingStrategy,
      selectedModel,
      setLegacyHistory,
      settings.ui.showStepsByDefault,
      updateLastAssistant,
      webSearchEnabled,
      workflowMode,
    ]
  );

  const handleRegenerate = useCallback(
    (targetAssistantId?: string) => {
      const lastMessage = messages[messages.length - 1];
      const isAnyLoading = Boolean(
        lastMessage?.role === "assistant" &&
          (lastMessage.isLoading || lastMessage.isStreaming)
      );
      if (isAnyLoading || messages.length < 2) return;
      const targetIdx = targetAssistantId
        ? messages.findIndex((m) => m.id === targetAssistantId)
        : messages.length - 1;
      if (targetIdx < 1) return;
      const targetAssistant = messages[targetIdx];
      const userTurn = messages[targetIdx - 1];
      if (userTurn?.role !== "user" || !userTurn.query) return;

      const keptMessages = messages.slice(0, targetIdx);
      void submitQuery(userTurn.query, userTurn.files ?? [], undefined, keptMessages, {
        regenerateFromMessageId: targetAssistant.id,
        skipUserMessageAppend: true,
      });
    },
    [messages, submitQuery]
  );

  const handleEditMessage = useCallback(
    async (messageId: string, updatedContent: string) => {
      const trimmed = updatedContent.trim();
      if (!trimmed) return;
      const targetIdx = messages.findIndex((m) => m.id === messageId && m.role === "user");
      if (targetIdx < 0) return;
      const targetUser = messages[targetIdx];

      if (activeConversationId) {
        const res = await editMessageAndBranch(activeConversationId, messageId, trimmed);
        if (res) {
          const uiMsgs = mapPersistedMessagesToUi(res.messages);
          await submitQuery(trimmed, targetUser.files ?? [], undefined, uiMsgs, {
            branchId: res.branchId,
            skipUserMessageAppend: true,
          });
          return;
        }
      }

      const prefix = messages.slice(0, targetIdx);
      await submitQuery(trimmed, targetUser.files ?? [], undefined, prefix);
    },
    [activeConversationId, editMessageAndBranch, messages, submitQuery]
  );

  const handleSwitchBranch = useCallback(
    async (branchId: string) => {
      if (!activeConversationId) return;
      const switched = await switchBranch(activeConversationId, branchId);
      if (switched) {
        setMessages(mapPersistedMessagesToUi(switched));
      }
    },
    [activeConversationId, switchBranch]
  );

  const handleDuplicateCurrentConversation = useCallback(
    async (convId?: string) => {
      const targetId = convId || activeConversationId;
      if (!targetId) return;
      const dup = await duplicateConversation(targetId);
      if (dup) {
        const detail = await loadConversationDetail(dup.id);
        if (detail) {
          setMessages(mapPersistedMessagesToUi(detail.messages));
        }
      }
    },
    [activeConversationId, duplicateConversation, loadConversationDetail]
  );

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

  const handleSelectModel = useCallback((modelId: string) => {
    userTouchedControlsRef.current = true;
    setSelectedModel(modelId);
  }, []);

  const handleWorkflowModeChange = useCallback((nextMode: WorkflowMode) => {
    userTouchedControlsRef.current = true;
    setWorkflowMode(nextMode);
  }, []);

  const handleToggleWebSearch = useCallback(() => {
    userTouchedControlsRef.current = true;
    setWebSearchEnabled((v) => !v);
  }, []);

  const handleClearLegacyHistory = useCallback(() => {
    cache.clearHistory();
    setLegacyHistory([]);
  }, [cache, setLegacyHistory]);

  const handleSelectRoutingStrategy = useCallback((nextStrategy: RoutingStrategy) => {
    userTouchedControlsRef.current = true;
    setRoutingStrategy(nextStrategy);
  }, []);

  return {
    query,
    setQuery,
    workflowMode,
    handleWorkflowModeChange,
    selectedModel,
    handleSelectModel,
    routingStrategy,
    handleSelectRoutingStrategy,
    fallbackNotice,
    webSearchEnabled,
    handleToggleWebSearch,
    messages,
    conversations,
    archivedConversations,
    activeConversationId,
    activeConversation,
    branches,
    legacyHistory,
    submitQuery,
    handleStop,
    handleNewThread,
    handleRegenerate,
    handleEditMessage,
    handleSwitchBranch,
    handleResumeRun,
    handleExport,
    toggleSteps,
    handleSelectConversation,
    handleSelectLegacyHistory,
    updateConversationSettings,
    renameConversation,
    archiveConversation,
    restoreConversation,
    duplicateConversation: handleDuplicateCurrentConversation,
    exportConversation,
    deleteConversation,
    handleClearLegacyHistory,
    deleteLegacyHistoryItem: (id: string) => setLegacyHistory(cache.deleteHistoryItem(id)),
    refreshConversations,
  };
}
