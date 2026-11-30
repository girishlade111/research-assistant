"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  ArtifactRecord,
  ArtifactTemplateRecord,
  ArtifactType,
  ArtifactVersionRecord,
  ChartSpecModel,
  PresentationContentModel,
  SpreadsheetWorkbookModel,
} from "@/lib/core/artifacts";
import type {
  AutomationRecord,
  AutomationRunRecord,
  AutomationType,
  NotificationPreferencesRecord,
  NotificationRecord,
} from "@/lib/core/automations";

export function useProductivity({
  projectId,
  workspaceId,
  onAuthRequired,
}: {
  projectId: string | null;
  workspaceId: string | null;
  onAuthRequired: () => void;
}) {
  const [artifacts, setArtifacts] = useState<ArtifactRecord[]>([]);
  const [templates, setTemplates] = useState<ArtifactTemplateRecord[]>([]);
  const [activeArtifact, setActiveArtifact] = useState<ArtifactRecord | null>(null);
  const [activeVersions, setActiveVersions] = useState<ArtifactVersionRecord[]>([]);
  const [htmlPreviewDoc, setHtmlPreviewDoc] = useState<string | null>(null);

  const [automations, setAutomations] = useState<AutomationRecord[]>([]);
  const [automationRuns, setAutomationRuns] = useState<AutomationRunRecord[]>([]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifPreferences, setNotifPreferences] = useState<NotificationPreferencesRecord | null>(null);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const guardFetch = useCallback(
    async (input: string, init?: RequestInit) => {
      const res = await fetch(input, init);
      if (res.status === 401) {
        onAuthRequired();
      }
      return res;
    },
    [onAuthRequired]
  );

  const loadArtifacts = useCallback(
    async (filters?: { artifactType?: ArtifactType; search?: string; favoriteOnly?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        if (projectId) params.set("projectId", projectId);
        if (workspaceId) params.set("workspaceId", workspaceId);
        if (filters?.artifactType) params.set("artifactType", filters.artifactType);
        if (filters?.search) params.set("search", filters.search);
        if (filters?.favoriteOnly) params.set("favoriteOnly", "true");

        const res = await guardFetch(`/api/artifacts?${params.toString()}`);
        if (!res.ok) return;
        const data = (await res.json()) as {
          artifacts?: ArtifactRecord[];
          templates?: ArtifactTemplateRecord[];
        };
        setArtifacts(data.artifacts ?? []);
        setTemplates(data.templates ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load artifacts");
      } finally {
        setLoading(false);
      }
    },
    [guardFetch, projectId, workspaceId]
  );

  const openArtifactDetail = useCallback(
    async (artifactId: string) => {
      setError(null);
      try {
        const res = await guardFetch(`/api/artifacts/${encodeURIComponent(artifactId)}`);
        if (!res.ok) return null;
        const data = (await res.json()) as {
          artifact: ArtifactRecord;
          versions: ArtifactVersionRecord[];
          preview?: { safeSrcDoc: string };
        };
        setActiveArtifact(data.artifact);
        setActiveVersions(data.versions ?? []);
        setHtmlPreviewDoc(data.preview?.safeSrcDoc ?? null);
        return data.artifact;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load artifact");
        return null;
      }
    },
    [guardFetch]
  );

  const createArtifact = useCallback(
    async (payload: {
      name: string;
      artifactType: ArtifactType;
      description?: string;
      templateId?: string;
      contentText?: string;
      structuredData?: SpreadsheetWorkbookModel | PresentationContentModel | Record<string, unknown>;
    }) => {
      setLoading(true);
      setError(null);
      try {
        const res = await guardFetch("/api/artifacts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            workspaceId: workspaceId ?? undefined,
            projectId: projectId ?? undefined,
            creationMethod: payload.templateId ? "template" : "blank",
          }),
        });
        const data = (await res.json()) as { artifact?: ArtifactRecord; error?: string };
        if (!res.ok || !data.artifact) {
          throw new Error(data.error || "Failed to create artifact");
        }
        await loadArtifacts();
        await openArtifactDetail(data.artifact.id);
        return data.artifact;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create artifact");
        return null;
      } finally {
        setLoading(false);
      }
    },
    [guardFetch, loadArtifacts, openArtifactDetail, projectId, workspaceId]
  );

  const generateArtifact = useCallback(
    async (payload: {
      name?: string;
      artifactType: ArtifactType;
      prompt: string;
      templateId?: string;
      researchId?: string;
      kbIds?: string[];
      mockMode?: boolean;
    }) => {
      setLoading(true);
      setError(null);
      try {
        const res = await guardFetch("/api/artifacts/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            workspaceId: workspaceId ?? undefined,
            projectId: projectId ?? undefined,
          }),
        });
        const data = (await res.json()) as { artifact?: ArtifactRecord; error?: string };
        if (!res.ok || !data.artifact) {
          throw new Error(data.error || "Failed to generate artifact");
        }
        await loadArtifacts();
        await openArtifactDetail(data.artifact.id);
        return data.artifact;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to generate artifact");
        return null;
      } finally {
        setLoading(false);
      }
    },
    [guardFetch, loadArtifacts, openArtifactDetail, projectId, workspaceId]
  );

  const updateArtifact = useCallback(
    async (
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
    ) => {
      setError(null);
      try {
        const res = await guardFetch(`/api/artifacts/${encodeURIComponent(artifactId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await res.json()) as {
          artifact?: ArtifactRecord;
          versions?: ArtifactVersionRecord[];
          error?: string;
        };
        if (!res.ok || !data.artifact) {
          throw new Error(data.error || "Failed to update artifact");
        }
        await loadArtifacts();
        await openArtifactDetail(data.artifact.id);
        return data.artifact;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update artifact");
        return null;
      }
    },
    [guardFetch, loadArtifacts, openArtifactDetail]
  );

  const deleteArtifact = useCallback(
    async (artifactId: string) => {
      const res = await guardFetch(`/api/artifacts/${encodeURIComponent(artifactId)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        if (activeArtifact?.id === artifactId) {
          setActiveArtifact(null);
          setActiveVersions([]);
        }
        await loadArtifacts();
      }
    },
    [activeArtifact?.id, guardFetch, loadArtifacts]
  );

  const analyzeData = useCallback(
    async (payload: {
      artifactId?: string;
      csvText?: string;
      operation?: "profile" | "transform" | "pivot" | "correlate" | "quality";
      groupByColumn?: string;
      valueColumn?: string;
      compareColumn?: string;
      aggregation?: "sum" | "avg" | "count" | "min" | "max";
      persistAsArtifact?: boolean;
      artifactName?: string;
    }) => {
      setError(null);
      const res = await guardFetch("/api/data/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          projectId: projectId ?? undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError((data as { error?: string }).error || "Analysis failed");
        return null;
      }
      if (payload.persistAsArtifact) {
        await loadArtifacts();
      }
      return data as Record<string, unknown>;
    },
    [guardFetch, loadArtifacts, projectId]
  );

  const generateChart = useCallback(
    async (spec: ChartSpecModel, persistAsArtifact = true) => {
      setError(null);
      const res = await guardFetch("/api/data/charts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...spec,
          persistAsArtifact,
          projectId: projectId ?? undefined,
        }),
      });
      const data = (await res.json()) as {
        svg?: string;
        artifact?: ArtifactRecord;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error || "Chart generation failed");
        return null;
      }
      if (data.artifact) {
        await loadArtifacts();
      }
      return data;
    },
    [guardFetch, loadArtifacts, projectId]
  );

  const loadAutomations = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (projectId) params.set("projectId", projectId);
      const res = await guardFetch(`/api/automations?${params.toString()}`);
      if (!res.ok) return;
      const data = (await res.json()) as {
        automations?: AutomationRecord[];
        recentRuns?: AutomationRunRecord[];
      };
      setAutomations(data.automations ?? []);
      setAutomationRuns(data.recentRuns ?? []);
    } catch {
      // non-fatal
    }
  }, [guardFetch, projectId]);

  const createAutomation = useCallback(
    async (payload: {
      name: string;
      description?: string;
      automationType: AutomationType;
      trigger: Record<string, unknown>;
      action: Record<string, unknown>;
      budget?: Record<string, unknown>;
    }) => {
      setError(null);
      const res = await guardFetch("/api/automations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...payload,
          workspaceId: workspaceId ?? undefined,
          projectId: projectId ?? undefined,
        }),
      });
      const data = (await res.json()) as { automation?: AutomationRecord; error?: string };
      if (!res.ok) {
        setError(data.error || "Failed to create automation");
        return null;
      }
      await loadAutomations();
      return data.automation ?? null;
    },
    [guardFetch, loadAutomations, projectId, workspaceId]
  );

  const mutateAutomation = useCallback(
    async (
      automationId: string,
      actionCommand: "enable" | "disable" | "pause" | "resume" | "run_now"
    ) => {
      setError(null);
      const res = await guardFetch(`/api/automations/${encodeURIComponent(automationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ actionCommand }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Automation update failed");
      }
      await loadAutomations();
    },
    [guardFetch, loadAutomations]
  );

  const deleteAutomation = useCallback(
    async (automationId: string) => {
      await guardFetch(`/api/automations/${encodeURIComponent(automationId)}`, {
        method: "DELETE",
      });
      await loadAutomations();
    },
    [guardFetch, loadAutomations]
  );

  const loadNotifications = useCallback(async () => {
    try {
      const res = await guardFetch("/api/notifications");
      if (!res.ok) return;
      const data = (await res.json()) as {
        items?: NotificationRecord[];
        unreadCount?: number;
        preferences?: NotificationPreferencesRecord;
      };
      setNotifications(data.items ?? []);
      setUnreadCount(data.unreadCount ?? 0);
      if (data.preferences) setNotifPreferences(data.preferences);
    } catch {
      // non-fatal
    }
  }, [guardFetch]);

  const actNotification = useCallback(
    async (action: "mark_read" | "mark_all_read" | "dismiss", notificationId?: string) => {
      const res = await guardFetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, notificationId }),
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        items?: NotificationRecord[];
        unreadCount?: number;
      };
      setNotifications(data.items ?? []);
      setUnreadCount(data.unreadCount ?? 0);
    },
    [guardFetch]
  );

  const updateNotifPreferences = useCallback(
    async (patch: Partial<NotificationPreferencesRecord>) => {
      const res = await guardFetch("/api/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return;
      const data = (await res.json()) as { preferences?: NotificationPreferencesRecord };
      if (data.preferences) setNotifPreferences(data.preferences);
    },
    [guardFetch]
  );

  useEffect(() => {
    void loadArtifacts();
    void loadAutomations();
    void loadNotifications();
  }, [loadArtifacts, loadAutomations, loadNotifications]);

  return {
    artifacts,
    templates,
    activeArtifact,
    activeVersions,
    htmlPreviewDoc,
    automations,
    automationRuns,
    notifications,
    unreadCount,
    notifPreferences,
    loading,
    error,
    setError,
    loadArtifacts,
    openArtifactDetail,
    createArtifact,
    generateArtifact,
    updateArtifact,
    deleteArtifact,
    analyzeData,
    generateChart,
    loadAutomations,
    createAutomation,
    mutateAutomation,
    deleteAutomation,
    loadNotifications,
    actNotification,
    updateNotifPreferences,
  };
}
