"use client";

import { useState, useCallback, useRef } from "react";
import type {
  ConversationBranchInfo,
  ConversationMessageRecord,
  ConversationRecord,
  ConversationSummary,
  GenerationPreferences,
} from "@/lib/core/contracts";
import type { SearchMode, WorkflowMode } from "@/lib/engine/types";
import { useResearchCache, type HistoryEntry } from "./use-cache";

const ACTIVE_CONVERSATION_STORAGE_KEY = "resagent_active_conversation_id";
const LEGACY_IMPORTED_KEY = "resagent_legacy_imported_v1";

export function useConversations() {
  const cache = useResearchCache();
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [archivedConversations, setArchivedConversations] = useState<ConversationSummary[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeConversation, setActiveConversation] = useState<ConversationRecord | null>(null);
  const [branches, setBranches] = useState<ConversationBranchInfo[]>([]);
  const [legacyHistory, setLegacyHistory] = useState<HistoryEntry[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const importedRef = useRef(false);

  const persistActiveConversationId = useCallback((id: string | null) => {
    setActiveConversationId(id);
    if (!id) {
      setActiveConversation(null);
      setBranches([]);
    }
    try {
      if (id) sessionStorage.setItem(ACTIVE_CONVERSATION_STORAGE_KEY, id);
      else sessionStorage.removeItem(ACTIVE_CONVERSATION_STORAGE_KEY);
    } catch {
      // ignore storage errors
    }
  }, []);

  const readStoredActiveConversationId = useCallback((): string | null => {
    try {
      return sessionStorage.getItem(ACTIVE_CONVERSATION_STORAGE_KEY);
    } catch {
      return null;
    }
  }, []);

  const importLegacyIfNeeded = useCallback(async () => {
    if (importedRef.current) return;
    importedRef.current = true;
    try {
      if (localStorage.getItem(LEGACY_IMPORTED_KEY) === "true") return;
      const localEntries = cache.getHistory();
      if (localEntries.length === 0) {
        localStorage.setItem(LEGACY_IMPORTED_KEY, "true");
        return;
      }

      const items = localEntries.slice(0, 30).map((entry) => {
        const cached =
          (entry.cacheKey ? cache.getCachedByKey(entry.cacheKey) : null) ??
          cache.getCached(entry.query, entry.workflowMode, entry.mode, entry.model);
        return {
          legacyId: entry.id,
          query: entry.query,
          workflowMode: entry.workflowMode,
          searchMode: entry.mode,
          model: entry.model || "auto",
          researchId: entry.researchId,
          timestamp: entry.timestamp,
          assistantOverview: cached?.overview,
        };
      });

      const res = await fetch("/api/conversations/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      });
      if (res.ok) {
        localStorage.setItem(LEGACY_IMPORTED_KEY, "true");
      }
    } catch {
      // Do not delete localStorage history; allow retry on next load
    }
  }, [cache]);

  const refreshConversations = useCallback(
    async (options?: {
      onUnauthorized?: () => void;
      search?: string;
      workspaceId?: string | null;
      projectId?: string | null;
    }) => {
      setLoadingConversations(true);
      setLegacyHistory(cache.getHistory());
      try {
        await importLegacyIfNeeded();

        const qs = new URLSearchParams({ limit: "40" });
        if (options?.search?.trim()) qs.set("search", options.search.trim());
        if (options?.workspaceId) qs.set("workspaceId", options.workspaceId);
        if (options?.projectId) qs.set("projectId", options.projectId);
        const archQs = new URLSearchParams({ limit: "25", archivedOnly: "true" });
        if (options?.projectId) archQs.set("projectId", options.projectId);
        const [activeRes, archivedRes] = await Promise.all([
          fetch(`/api/conversations?${qs.toString()}`),
          fetch(`/api/conversations?${archQs.toString()}`),
        ]);

        if (activeRes.status === 401) {
          options?.onUnauthorized?.();
          return;
        }
        if (activeRes.ok) {
          const data = await activeRes.json();
          if (Array.isArray(data?.conversations)) {
            setConversations(data.conversations as ConversationSummary[]);
            setNextCursor(data.nextCursor ?? null);
          }
        }
        if (archivedRes.ok) {
          const archData = await archivedRes.json();
          if (Array.isArray(archData?.conversations)) {
            setArchivedConversations(archData.conversations as ConversationSummary[]);
          }
        }
      } catch {
        // Fallback to local legacy history silently
      } finally {
        setLoadingConversations(false);
      }
    },
    [cache, importLegacyIfNeeded]
  );

  const createConversation = useCallback(
    async (params: {
      title?: string;
      workflowMode: WorkflowMode;
      searchMode: SearchMode;
      selectedModel: string;
      workspaceId?: string;
      projectId?: string;
    }): Promise<ConversationRecord | null> => {
      try {
        const res = await fetch("/api/conversations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(params),
        });
        if (!res.ok) return null;
        const data = await res.json();
        const conv = data?.conversation as ConversationRecord | undefined;
        if (conv) {
          persistActiveConversationId(conv.id);
          setActiveConversation(conv);
          setConversations((prev) => [
            { ...conv, messageCount: 0 },
            ...prev.filter((c) => c.id !== conv.id),
          ]);
          return conv;
        }
        return null;
      } catch {
        return null;
      }
    },
    [persistActiveConversationId]
  );

  const loadConversationDetail = useCallback(
    async (
      conversationId: string
    ): Promise<{
      conversation: ConversationRecord;
      messages: ConversationMessageRecord[];
      branches: ConversationBranchInfo[];
    } | null> => {
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`);
        if (!res.ok) return null;
        const data = await res.json();
        if (!data?.conversation || !Array.isArray(data?.messages)) return null;
        persistActiveConversationId(conversationId);
        const conv = data.conversation as ConversationRecord;
        const branchList = Array.isArray(data?.branches)
          ? (data.branches as ConversationBranchInfo[])
          : [];
        setActiveConversation(conv);
        setBranches(branchList);
        return {
          conversation: conv,
          messages: data.messages as ConversationMessageRecord[],
          branches: branchList,
        };
      } catch {
        return null;
      }
    },
    [persistActiveConversationId]
  );

  const updateConversationSettings = useCallback(
    async (
      conversationId: string,
      patch: {
        title?: string;
        systemInstruction?: string;
        selectedModel?: string;
        generationSettings?: Partial<GenerationPreferences>;
      }
    ): Promise<ConversationRecord | null> => {
      const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const updated = data?.conversation as ConversationRecord | undefined;
      if (updated) {
        if (activeConversationId === conversationId) {
          setActiveConversation(updated);
        }
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, ...updated } : c))
        );
        return updated;
      }
      return null;
    },
    [activeConversationId]
  );

  const renameConversation = useCallback(async (conversationId: string, title: string) => {
    const trimmed = title.trim();
    if (!trimmed) return false;
    try {
      const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: trimmed }),
      });
      if (!res.ok) return false;
      const data = await res.json();
      const updated = data?.conversation as ConversationRecord | undefined;
      if (updated) {
        setConversations((prev) =>
          prev.map((c) => (c.id === conversationId ? { ...c, title: updated.title } : c))
        );
        if (activeConversationId === conversationId) {
          setActiveConversation(updated);
        }
      }
      return true;
    } catch {
      return false;
    }
  }, [activeConversationId]);

  const archiveConversation = useCallback(
    async (conversationId: string) => {
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ archived: true }),
        });
        if (!res.ok) return false;
        await refreshConversations();
        if (activeConversationId === conversationId) {
          persistActiveConversationId(null);
        }
        return true;
      } catch {
        return false;
      }
    },
    [activeConversationId, persistActiveConversationId, refreshConversations]
  );

  const restoreConversation = useCallback(
    async (conversationId: string) => {
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ archived: false }),
        });
        if (!res.ok) return false;
        await refreshConversations();
        return true;
      } catch {
        return false;
      }
    },
    [refreshConversations]
  );

  const duplicateConversation = useCallback(
    async (conversationId: string): Promise<ConversationRecord | null> => {
      try {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(conversationId)}/duplicate`,
          { method: "POST" }
        );
        if (!res.ok) return null;
        const data = await res.json();
        await refreshConversations();
        return (data?.conversation as ConversationRecord) ?? null;
      } catch {
        return null;
      }
    },
    [refreshConversations]
  );

  const exportConversation = useCallback(
    async (conversationId: string, format: "markdown" | "json" = "markdown") => {
      const res = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/export?format=${format}`
      );
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `conversation-${conversationId}.${format === "json" ? "json" : "md"}`;
      a.click();
      URL.revokeObjectURL(url);
    },
    []
  );

  const editMessageAndBranch = useCallback(
    async (conversationId: string, messageId: string, content: string) => {
      const res = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ content }),
        }
      );
      if (!res.ok) return null;
      const data = await res.json();
      if (Array.isArray(data?.branches)) setBranches(data.branches);
      return data as {
        branchId: string;
        editedMessage: ConversationMessageRecord;
        messages: ConversationMessageRecord[];
      };
    },
    []
  );

  const switchBranch = useCallback(
    async (conversationId: string, branchId: string) => {
      const res = await fetch(
        `/api/conversations/${encodeURIComponent(conversationId)}/branch`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ branchId }),
        }
      );
      if (!res.ok) return null;
      const data = await res.json();
      if (Array.isArray(data?.branches)) setBranches(data.branches);
      return (data?.messages as ConversationMessageRecord[]) ?? null;
    },
    []
  );

  const deleteConversation = useCallback(
    async (conversationId: string) => {
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
          method: "DELETE",
        });
        if (!res.ok) return false;
        setConversations((prev) => prev.filter((c) => c.id !== conversationId));
        setArchivedConversations((prev) => prev.filter((c) => c.id !== conversationId));
        if (activeConversationId === conversationId) {
          persistActiveConversationId(null);
        }
        return true;
      } catch {
        return false;
      }
    },
    [activeConversationId, persistActiveConversationId]
  );

  return {
    cache,
    conversations,
    archivedConversations,
    activeConversationId,
    activeConversation,
    branches,
    setActiveConversationId: persistActiveConversationId,
    readStoredActiveConversationId,
    legacyHistory,
    setLegacyHistory,
    nextCursor,
    loadingConversations,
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
  };
}
