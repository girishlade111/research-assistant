"use client";

import { useState, useCallback, useEffect } from "react";
import type {
  ConversationSummaryRecord,
  MemoryCategory,
  MemoryPreferences,
  MemoryRecord,
  MemoryScope,
} from "@/lib/core/knowledge";

const DEFAULT_MEMORY_PREFS: MemoryPreferences = {
  memoryEnabled: true,
  projectMemoryEnabled: true,
  autoSuggestEnabled: false,
  defaultRetentionDays: null,
};

export function useMemory({
  projectId,
  workspaceId,
  conversationId,
  onAuthRequired,
}: {
  projectId?: string | null;
  workspaceId?: string | null;
  conversationId?: string | null;
  onAuthRequired?: () => void;
}) {
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [preferences, setPreferences] = useState<MemoryPreferences>(DEFAULT_MEMORY_PREFS);
  const [summary, setSummary] = useState<ConversationSummaryRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMemories = useCallback(
    async (options?: { scope?: MemoryScope; search?: string }) => {
      try {
        const qs = new URLSearchParams();
        if (options?.scope) qs.set("scope", options.scope);
        if (projectId && (!options?.scope || options.scope === "project")) {
          qs.set("projectId", projectId);
        }
        if (options?.search?.trim()) qs.set("search", options.search.trim());
        const res = await fetch(`/api/memory?${qs.toString()}`, { cache: "no-store" });
        if (res.status === 401) {
          onAuthRequired?.();
          return;
        }
        if (!res.ok) return;
        const data = (await res.json()) as {
          memories?: MemoryRecord[];
          preferences?: MemoryPreferences;
        };
        setMemories(data.memories ?? []);
        if (data.preferences) setPreferences(data.preferences);
      } catch {
        // non-fatal
      }
    },
    [projectId, onAuthRequired]
  );

  useEffect(() => {
    void loadMemories();
  }, [loadMemories]);

  const updatePreferences = useCallback(
    async (patch: Partial<MemoryPreferences>) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/memory/preferences", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update memory settings");
        setPreferences(data.preferences);
        return data.preferences as MemoryPreferences;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update memory settings");
        return null;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const createMemory = useCallback(
    async (input: {
      scope: MemoryScope;
      category: MemoryCategory;
      content: string;
      pinned?: boolean;
      expiresInDays?: number;
    }) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/memory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...input,
            workspaceId: input.scope === "workspace" || input.scope === "project" ? workspaceId ?? undefined : undefined,
            projectId: input.scope === "project" ? projectId ?? undefined : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to save memory");
        await loadMemories();
        return data.memory as MemoryRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to save memory");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [workspaceId, projectId, loadMemories]
  );

  const updateMemory = useCallback(
    async (memoryId: string, patch: Record<string, unknown>) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/memory/${encodeURIComponent(memoryId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update memory");
        await loadMemories();
        return data.memory as MemoryRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update memory");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [loadMemories]
  );

  const deleteMemory = useCallback(
    async (memoryId: string) => {
      setBusy(true);
      try {
        const res = await fetch(`/api/memory/${encodeURIComponent(memoryId)}`, {
          method: "DELETE",
        });
        if (!res.ok) return false;
        await loadMemories();
        return true;
      } finally {
        setBusy(false);
      }
    },
    [loadMemories]
  );

  const reviewSuggestion = useCallback(
    async (memoryId: string, action: "accept" | "reject") => {
      setBusy(true);
      try {
        const res = await fetch("/api/memory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, memoryId }),
        });
        if (res.ok) await loadMemories();
      } finally {
        setBusy(false);
      }
    },
    [loadMemories]
  );

  const clearScope = useCallback(
    async (scope: "personal" | "project") => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/memory", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "clear_scope",
            scope,
            projectId: scope === "project" ? projectId ?? undefined : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to clear memory");
        await loadMemories();
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to clear memory");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [projectId, loadMemories]
  );

  const loadConversationSummary = useCallback(
    async (targetConvId?: string, branchId: string = "main") => {
      const id = targetConvId ?? conversationId;
      if (!id) {
        setSummary(null);
        return null;
      }
      try {
        const res = await fetch(
          `/api/conversations/${encodeURIComponent(id)}/summary?branchId=${encodeURIComponent(
            branchId
          )}`,
          { cache: "no-store" }
        );
        if (!res.ok) return null;
        const data = (await res.json()) as { summary?: ConversationSummaryRecord | null };
        setSummary(data.summary ?? null);
        return data.summary ?? null;
      } catch {
        return null;
      }
    },
    [conversationId]
  );

  const generateConversationSummary = useCallback(
    async (options?: {
      conversationId?: string;
      branchId?: string;
      useAi?: boolean;
      forceRefresh?: boolean;
    }) => {
      const id = options?.conversationId ?? conversationId;
      if (!id) return null;
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/conversations/${encodeURIComponent(id)}/summary`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            branchId: options?.branchId ?? "main",
            useAi: Boolean(options?.useAi),
            forceRefresh: Boolean(options?.forceRefresh),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to summarize branch");
        setSummary(data.summary ?? null);
        return data.summary as ConversationSummaryRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to summarize branch");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [conversationId]
  );

  return {
    memories,
    preferences,
    summary,
    busy,
    error,
    setError,
    loadMemories,
    updatePreferences,
    createMemory,
    updateMemory,
    deleteMemory,
    reviewSuggestion,
    clearScope,
    loadConversationSummary,
    generateConversationSummary,
  };
}
