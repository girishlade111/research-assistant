"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import type {
  KnowledgeActivityRecord,
  KnowledgeAnalysisOperation,
  KnowledgeBaseRecord,
  KnowledgeBaseStats,
  KnowledgeChunkRecord,
  KnowledgeCitationRecord,
  KnowledgeDocumentRecord,
  KnowledgeIngestionJobRecord,
  KnowledgeRetrievalTrace,
  KnowledgeScope,
  KnowledgeSearchHit,
  KnowledgeSourceType,
  RetrievalStrategy,
} from "@/lib/core/knowledge";
import type { EmbeddingModelDescriptor } from "@/lib/engine/knowledge/embeddings";

export interface KnowledgeContextSelection {
  selectedKbIds: string[];
  selectedDocumentIds: string[];
  retrievalStrategy: RetrievalStrategy;
  knowledgeOnlyMode: boolean;
}

const DEFAULT_CONTEXT: KnowledgeContextSelection = {
  selectedKbIds: [],
  selectedDocumentIds: [],
  retrievalStrategy: "auto",
  knowledgeOnlyMode: false,
};

export function useKnowledgeBases({
  projectId,
  workspaceId,
  onAuthRequired,
}: {
  projectId?: string | null;
  workspaceId?: string | null;
  onAuthRequired?: () => void;
}) {
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBaseRecord[]>([]);
  const [embeddingModels, setEmbeddingModels] = useState<EmbeddingModelDescriptor[]>([]);
  const [activeKbId, setActiveKbId] = useState<string | null>(null);
  const [activeKbDetail, setActiveKbDetail] = useState<KnowledgeBaseRecord | null>(null);
  const [stats, setStats] = useState<KnowledgeBaseStats | null>(null);
  const [documents, setDocuments] = useState<KnowledgeDocumentRecord[]>([]);
  const [activity, setActivity] = useState<KnowledgeActivityRecord[]>([]);
  const [jobs, setJobs] = useState<KnowledgeIngestionJobRecord[]>([]);
  const [searchHits, setSearchHits] = useState<KnowledgeSearchHit[]>([]);
  const [lastTrace, setLastTrace] = useState<KnowledgeRetrievalTrace | null>(null);
  const [contextSelection, setContextSelection] =
    useState<KnowledgeContextSelection>(DEFAULT_CONTEXT);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const epochRef = useRef(0);

  // Clear project-specific KB selections when active project changes to prevent cross-project leakage
  useEffect(() => {
    setContextSelection(DEFAULT_CONTEXT);
  }, [projectId]);

  const loadKnowledgeBases = useCallback(async () => {
    const epoch = ++epochRef.current;
    try {
      const qs = new URLSearchParams();
      if (projectId) qs.set("projectId", projectId);
      else if (workspaceId) qs.set("workspaceId", workspaceId);

      const res = await fetch(`/api/knowledge?${qs.toString()}`, { cache: "no-store" });
      if (res.status === 401) {
        onAuthRequired?.();
        return;
      }
      if (!res.ok) return;
      const data = (await res.json()) as {
        knowledgeBases?: KnowledgeBaseRecord[];
        embeddingModels?: EmbeddingModelDescriptor[];
      };
      if (epoch !== epochRef.current) return;
      setKnowledgeBases(data.knowledgeBases ?? []);
      if (data.embeddingModels) setEmbeddingModels(data.embeddingModels);
    } catch {
      // non-fatal
    }
  }, [projectId, workspaceId, onAuthRequired]);

  useEffect(() => {
    void loadKnowledgeBases();
  }, [loadKnowledgeBases]);

  const loadKbDetail = useCallback(
    async (kbId: string) => {
      setActiveKbId(kbId);
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/knowledge/${encodeURIComponent(kbId)}`, {
          cache: "no-store",
        });
        if (res.status === 401) onAuthRequired?.();
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to load knowledge base");
        setActiveKbDetail(data.knowledgeBase ?? null);
        setStats(data.stats ?? null);
        setDocuments(data.documents ?? []);
        setActivity(data.activity ?? []);
        setJobs(data.jobs ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load knowledge base");
      } finally {
        setBusy(false);
      }
    },
    [onAuthRequired]
  );

  const createKnowledgeBase = useCallback(
    async (input: {
      name: string;
      description?: string;
      scope: KnowledgeScope;
      workspaceId?: string;
      projectId?: string;
      embeddingConfig?: { providerId?: string; modelId?: string; autoGenerate?: boolean };
    }) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/knowledge", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to create knowledge base");
        await loadKnowledgeBases();
        if (data.knowledgeBase?.id) {
          await loadKbDetail(data.knowledgeBase.id);
        }
        return data.knowledgeBase as KnowledgeBaseRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create knowledge base");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [loadKnowledgeBases, loadKbDetail]
  );

  const updateKnowledgeBase = useCallback(
    async (kbId: string, patch: Record<string, unknown>) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/knowledge/${encodeURIComponent(kbId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update knowledge base");
        await loadKnowledgeBases();
        await loadKbDetail(kbId);
        return data.knowledgeBase as KnowledgeBaseRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update knowledge base");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [loadKnowledgeBases, loadKbDetail]
  );

  const deleteKnowledgeBase = useCallback(
    async (kbId: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/knowledge/${encodeURIComponent(kbId)}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.error || "Failed to delete knowledge base");
        }
        if (activeKbId === kbId) {
          setActiveKbId(null);
          setActiveKbDetail(null);
          setDocuments([]);
        }
        setContextSelection((prev) => ({
          ...prev,
          selectedKbIds: prev.selectedKbIds.filter((id) => id !== kbId),
        }));
        await loadKnowledgeBases();
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete knowledge base");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [activeKbId, loadKnowledgeBases]
  );

  const uploadFileToKb = useCallback(
    async (kbId: string, file: File) => {
      setBusy(true);
      setError(null);
      try {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch(`/api/knowledge/${encodeURIComponent(kbId)}/documents`, {
          method: "POST",
          body: form,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "File upload failed");
        await loadKbDetail(kbId);
        await loadKnowledgeBases();
        return data.document as KnowledgeDocumentRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "File upload failed");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [loadKbDetail, loadKnowledgeBases]
  );

  const ingestSourceToKb = useCallback(
    async (
      kbId: string,
      payload: {
        sourceType: KnowledgeSourceType;
        title?: string;
        contentText?: string;
        attachmentId?: string;
        noteId?: string;
        savedSourceId?: string;
        researchId?: string;
        sourceUrl?: string;
        generateEmbeddings?: boolean;
        allowPaidEmbedding?: boolean;
      }
    ) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/knowledge/${encodeURIComponent(kbId)}/documents`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Document ingestion failed");
        await loadKbDetail(kbId);
        await loadKnowledgeBases();
        return data.document as KnowledgeDocumentRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Document ingestion failed");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [loadKbDetail, loadKnowledgeBases]
  );

  const mutateDocument = useCallback(
    async (
      kbId: string,
      method: "PATCH" | "DELETE",
      payload: { documentId: string; action?: string; title?: string; contentText?: string; allowPaidEmbedding?: boolean }
    ) => {
      setBusy(true);
      setError(null);
      try {
        const url =
          method === "DELETE"
            ? `/api/knowledge/${encodeURIComponent(kbId)}/documents?documentId=${encodeURIComponent(
                payload.documentId
              )}`
            : `/api/knowledge/${encodeURIComponent(kbId)}/documents`;
        const res = await fetch(url, {
          method,
          ...(method === "PATCH"
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload),
              }
            : {}),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Document action failed");
        await loadKbDetail(kbId);
        await loadKnowledgeBases();
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Document action failed");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [loadKbDetail, loadKnowledgeBases]
  );

  const fetchDocumentChunks = useCallback(
    async (
      kbId: string,
      docId: string
    ): Promise<{ previewText: string; chunks: KnowledgeChunkRecord[] } | null> => {
      try {
        const res = await fetch(
          `/api/knowledge/${encodeURIComponent(kbId)}/documents/${encodeURIComponent(docId)}/chunks`,
          { cache: "no-store" }
        );
        if (!res.ok) return null;
        return (await res.json()) as {
          previewText: string;
          chunks: KnowledgeChunkRecord[];
        };
      } catch {
        return null;
      }
    },
    []
  );

  const runSearch = useCallback(
    async (query: string, kbIds?: string[], strategy: RetrievalStrategy = "auto") => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/knowledge/search", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            query,
            kbIds: kbIds?.length ? kbIds : undefined,
            projectId: projectId ?? undefined,
            workspaceId: workspaceId ?? undefined,
            strategy,
            topK: 8,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Knowledge search failed");
        setSearchHits(data.hits ?? []);
        setLastTrace(data.trace ?? null);
        return data as { hits: KnowledgeSearchHit[]; trace: KnowledgeRetrievalTrace };
      } catch (err) {
        setError(err instanceof Error ? err.message : "Knowledge search failed");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [projectId, workspaceId]
  );

  const runAnalysis = useCallback(
    async (params: {
      operation: KnowledgeAnalysisOperation;
      kbIds: string[];
      documentIds?: string[];
      focusPrompt?: string;
    }): Promise<{ markdown: string; citations: KnowledgeCitationRecord[] } | null> => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/knowledge/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(params),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Knowledge analysis failed");
        return {
          markdown: data.markdown ?? "",
          citations: data.citations ?? [],
        };
      } catch (err) {
        setError(err instanceof Error ? err.message : "Knowledge analysis failed");
        return null;
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const toggleSelectedKb = useCallback((kbId: string) => {
    setContextSelection((prev) => ({
      ...prev,
      selectedKbIds: prev.selectedKbIds.includes(kbId)
        ? prev.selectedKbIds.filter((id) => id !== kbId)
        : [...prev.selectedKbIds, kbId],
    }));
  }, []);

  const toggleSelectedDoc = useCallback((docId: string) => {
    setContextSelection((prev) => ({
      ...prev,
      selectedDocumentIds: prev.selectedDocumentIds.includes(docId)
        ? prev.selectedDocumentIds.filter((id) => id !== docId)
        : [...prev.selectedDocumentIds, docId],
    }));
  }, []);

  return {
    knowledgeBases,
    embeddingModels,
    activeKbId,
    activeKbDetail,
    stats,
    documents,
    activity,
    jobs,
    searchHits,
    lastTrace,
    contextSelection,
    setContextSelection,
    toggleSelectedKb,
    toggleSelectedDoc,
    busy,
    error,
    setError,
    loadKnowledgeBases,
    loadKbDetail,
    createKnowledgeBase,
    updateKnowledgeBase,
    deleteKnowledgeBase,
    uploadFileToKb,
    ingestSourceToKb,
    mutateDocument,
    fetchDocumentChunks,
    runSearch,
    runAnalysis,
  };
}
