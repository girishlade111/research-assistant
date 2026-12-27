"use client";

import { useCallback, useMemo } from "react";
import type { ResearchResult, SearchMode, WorkflowMode } from "@/lib/engine/types";

const CACHE_PREFIX = "resagent_cache_";
const HISTORY_KEY = "resagent_history";
const ACTIVE_RUN_KEY = "resagent_active_run";
const MAX_CACHE_AGE_MS = 30 * 60 * 1000;
const MAX_HISTORY = 50;

interface CacheEntry {
  result: ResearchResult;
  timestamp: number;
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
}

export interface HistoryEntry {
  id: string;
  researchId?: string;
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  timestamp: number;
  model: string;
  cacheKey: string;
  status?: string;
}

export interface ActiveRunState {
  researchId: string;
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  model: string;
  startedAt: number;
}

function hashKey(
  query: string,
  workflowMode: WorkflowMode,
  mode: SearchMode,
  model: string
): string {
  const raw = `${query.trim().toLowerCase()}|${workflowMode}|${mode}|${model}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i++) {
    hash = ((hash << 5) - hash + raw.charCodeAt(i)) | 0;
  }
  return CACHE_PREFIX + Math.abs(hash).toString(36);
}

function isTimeSensitiveQuery(query: string): boolean {
  return /\b(today|latest|current|recent|this week|this month|2026|2025|breaking|news)\b/i.test(
    query
  );
}

export function useResearchCache() {
  const getCached = useCallback(
    (
      query: string,
      workflowMode: WorkflowMode,
      mode: SearchMode,
      model: string
    ): ResearchResult | null => {
      try {
        if (isTimeSensitiveQuery(query)) return null;
        const key = hashKey(query, workflowMode, mode, model);
        const raw = localStorage.getItem(key);
        if (!raw) return null;

        const entry: CacheEntry = JSON.parse(raw);
        if (Date.now() - entry.timestamp > MAX_CACHE_AGE_MS) {
          localStorage.removeItem(key);
          return null;
        }
        return entry.result;
      } catch {
        return null;
      }
    },
    []
  );

  const getCachedByKey = useCallback((key: string): ResearchResult | null => {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const entry: CacheEntry = JSON.parse(raw);
      if (Date.now() - entry.timestamp > MAX_CACHE_AGE_MS) {
        localStorage.removeItem(key);
        return null;
      }
      return entry.result;
    } catch {
      return null;
    }
  }, []);

  const setCached = useCallback(
    (
      query: string,
      workflowMode: WorkflowMode,
      mode: SearchMode,
      model: string,
      result: ResearchResult
    ) => {
      try {
        const key = hashKey(query, workflowMode, mode, model);
        const entry: CacheEntry = {
          result,
          timestamp: Date.now(),
          query: query.trim(),
          workflowMode,
          mode,
        };
        localStorage.setItem(key, JSON.stringify(entry));
        addToHistory(
          query,
          workflowMode,
          mode,
          model,
          key,
          result.metadata.researchId,
          result.metadata.status
        );
      } catch {
        // ignore storage quota error
      }
    },
    []
  );

  const getHistory = useCallback((): HistoryEntry[] => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }, []);

  const deleteHistoryItem = useCallback((id: string) => {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      const history: HistoryEntry[] = raw ? JSON.parse(raw) : [];
      const filtered = history.filter((h) => h.id !== id);
      localStorage.setItem(HISTORY_KEY, JSON.stringify(filtered));
      return filtered;
    } catch {
      return [];
    }
  }, []);

  const clearHistory = useCallback(() => {
    try {
      localStorage.removeItem(HISTORY_KEY);
      localStorage.removeItem(ACTIVE_RUN_KEY);
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key?.startsWith(CACHE_PREFIX)) keysToRemove.push(key);
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    } catch {
      // noop
    }
  }, []);

  const saveActiveRun = useCallback((state: ActiveRunState) => {
    try {
      localStorage.setItem(ACTIVE_RUN_KEY, JSON.stringify(state));
    } catch {
      // noop
    }
  }, []);

  const getActiveRun = useCallback((): ActiveRunState | null => {
    try {
      const raw = localStorage.getItem(ACTIVE_RUN_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as ActiveRunState;
      if (Date.now() - parsed.startedAt > 20 * 60 * 1000) {
        localStorage.removeItem(ACTIVE_RUN_KEY);
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }, []);

  const clearActiveRun = useCallback(() => {
    try {
      localStorage.removeItem(ACTIVE_RUN_KEY);
    } catch {
      // noop
    }
  }, []);

  // All callbacks above are useCallback with stable deps, so memoize the
  // return object. Returning a fresh object every render invalidated every
  // downstream useCallback/useEffect that listed `cache` in its deps,
  // causing infinite refresh loops.
  return useMemo(
    () => ({
      getCached,
      getCachedByKey,
      setCached,
      getHistory,
      deleteHistoryItem,
      clearHistory,
      saveActiveRun,
      getActiveRun,
      clearActiveRun,
    }),
    [
      getCached,
      getCachedByKey,
      setCached,
      getHistory,
      deleteHistoryItem,
      clearHistory,
      saveActiveRun,
      getActiveRun,
      clearActiveRun,
    ]
  );
}

function addToHistory(
  query: string,
  workflowMode: WorkflowMode,
  mode: SearchMode,
  model: string,
  cacheKey: string,
  researchId?: string,
  status?: string
) {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const history: HistoryEntry[] = raw ? JSON.parse(raw) : [];

    const entry: HistoryEntry = {
      id: researchId || Date.now().toString(36),
      researchId,
      query: query.trim(),
      workflowMode,
      mode,
      timestamp: Date.now(),
      model,
      cacheKey,
      status,
    };

    const filtered = history.filter(
      (h) => h.query.toLowerCase() !== entry.query.toLowerCase()
    );
    filtered.unshift(entry);

    localStorage.setItem(
      HISTORY_KEY,
      JSON.stringify(filtered.slice(0, MAX_HISTORY))
    );
  } catch {
    // noop
  }
}
