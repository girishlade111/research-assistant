"use client";

import { useState, useCallback } from "react";
import type { AppSettings } from "@/lib/core/contracts";
import {
  buildConfigForPreset,
  type CitationFormatStyle,
  type EditableResearchPlan,
  type IntakeAssessment,
  type ResearchIntakeRequest,
  type ResearchPlanDraftRecord,
  type ResearchPresetId,
  type ResearchReportFormat,
  type ResearchRunConfig,
} from "@/lib/core/research";
import type { ResearchWorkspaceSnapshot } from "@/lib/engine/research/workspace-repository";
import type { ResearchExportFormat } from "@/lib/engine/report/exports";

export function useResearchWorkspace({
  settings,
  onAuthRequired,
}: {
  settings: AppSettings;
  onAuthRequired?: () => void;
}) {
  const defaultPreset = (settings.research.defaultPreset as ResearchPresetId) || "standard";
  const [selectedPreset, setSelectedPreset] = useState<ResearchPresetId>(defaultPreset);
  const [configOverrides, setConfigOverrides] = useState<Partial<ResearchRunConfig>>({});
  const [planReviewFirst, setPlanReviewFirst] = useState(true);

  const [intakeAssessment, setIntakeAssessment] = useState<IntakeAssessment | null>(null);
  const [lastIntakeRequest, setLastIntakeRequest] = useState<ResearchIntakeRequest | null>(null);
  const [activePlanDraft, setActivePlanDraft] = useState<ResearchPlanDraftRecord | null>(null);
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [planBusy, setPlanBusy] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);

  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const [workspaceSnapshot, setWorkspaceSnapshot] =
    useState<ResearchWorkspaceSnapshot | null>(null);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const effectiveConfig = buildConfigForPreset(selectedPreset, {
    ...(settings.research.defaultReportFormat
      ? { reportFormat: settings.research.defaultReportFormat as ResearchReportFormat }
      : {}),
    ...(settings.research.defaultCitationStyle
      ? { citationStyle: settings.research.defaultCitationStyle as CitationFormatStyle }
      : {}),
    ...(settings.research.sourceQualityPreference
      ? { sourceQualityPreference: settings.research.sourceQualityPreference }
      : {}),
    includeAcademicSources: settings.research.includeAcademicSources,
    ...configOverrides,
  });

  const handleAuthStatus = useCallback(
    (status: number) => {
      if (status === 401) {
        onAuthRequired?.();
      }
    },
    [onAuthRequired]
  );

  const startIntakeAndPlan = useCallback(
    async (
      question: string,
      options?: {
        conversationId?: string;
        workspaceId?: string;
        projectId?: string;
        attachmentIds?: string[];
        clarificationAnswers?: Record<string, string>;
        skippedClarification?: boolean;
      }
    ): Promise<{
      needsClarification: boolean;
      draft: ResearchPlanDraftRecord | null;
    } | null> => {
      setPlanBusy(true);
      setPlanError(null);
      try {
        const intake: ResearchIntakeRequest = {
          question,
          preset: selectedPreset,
          reportFormat: effectiveConfig.reportFormat,
          outputLanguage: effectiveConfig.language,
          sourceMode: effectiveConfig.sourceMode,
          preferredDomains: effectiveConfig.preferredDomains,
          excludedDomains: effectiveConfig.excludedDomains,
          geographicFocus: effectiveConfig.geographicFocus,
          dateFrom: effectiveConfig.dateFrom,
          dateTo: effectiveConfig.dateTo,
          attachmentIds: options?.attachmentIds,
          clarificationAnswers: options?.clarificationAnswers,
          skippedClarification: options?.skippedClarification,
          configOverrides,
        };
        setLastIntakeRequest(intake);

        const res = await fetch("/api/research/intake", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...intake,
            conversationId: options?.conversationId,
            workspaceId: options?.workspaceId,
            projectId: options?.projectId,
            createDraft: true,
          }),
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Failed to create research intake plan");
        }

        setIntakeAssessment(data.assessment ?? null);
        if (data.draft) {
          setActivePlanDraft(data.draft);
        }
        setPlanModalOpen(true);
        return {
          needsClarification: Boolean(data.assessment?.needsClarification && !data.draft),
          draft: data.draft ?? null,
        };
      } catch (err) {
        setPlanError(err instanceof Error ? err.message : "Failed to prepare research plan");
        setPlanModalOpen(true);
        return null;
      } finally {
        setPlanBusy(false);
      }
    },
    [selectedPreset, effectiveConfig, configOverrides, handleAuthStatus]
  );

  const updatePlanDraft = useCallback(
    async (
      planId: string,
      patch: { title?: string; plan?: EditableResearchPlan; revisionPrompt?: string }
    ): Promise<ResearchPlanDraftRecord | null> => {
      setPlanBusy(true);
      setPlanError(null);
      try {
        const res = await fetch(`/api/research/plans/${planId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update research plan");
        setActivePlanDraft(data.draft);
        return data.draft;
      } catch (err) {
        setPlanError(err instanceof Error ? err.message : "Failed to update plan");
        return null;
      } finally {
        setPlanBusy(false);
      }
    },
    [handleAuthStatus]
  );

  const approvePlanDraft = useCallback(
    async (
      planId: string,
      options?: { startExecution?: boolean; model?: string }
    ): Promise<{ draft: ResearchPlanDraftRecord; researchId: string | null } | null> => {
      setPlanBusy(true);
      setPlanError(null);
      try {
        const res = await fetch(`/api/research/plans/${planId}/approve`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            startExecution: options?.startExecution ?? true,
            model: options?.model,
          }),
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to approve plan");
        setActivePlanDraft(data.draft);
        return { draft: data.draft, researchId: data.researchId ?? null };
      } catch (err) {
        setPlanError(err instanceof Error ? err.message : "Failed to approve plan");
        return null;
      } finally {
        setPlanBusy(false);
      }
    },
    [handleAuthStatus]
  );

  const loadWorkspace = useCallback(
    async (researchId: string): Promise<ResearchWorkspaceSnapshot | null> => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      try {
        const res = await fetch(`/api/research/${researchId}/workspace`, {
          cache: "no-store",
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to load research workspace");
        setWorkspaceSnapshot(data.workspace);
        return data.workspace;
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Failed to load workspace");
        return null;
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleAuthStatus]
  );

  const openWorkspace = useCallback(
    async (researchId: string) => {
      setWorkspaceOpen(true);
      await loadWorkspace(researchId);
    },
    [loadWorkspace]
  );

  const pauseRun = useCallback(
    async (researchId: string) => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      try {
        const res = await fetch(`/api/research/${researchId}/pause`, { method: "POST" });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to pause research run");
        await loadWorkspace(researchId);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Failed to pause run");
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleAuthStatus, loadWorkspace]
  );

  const retryOrResumeRun = useCallback(
    async (researchId: string) => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      try {
        const res = await fetch(`/api/research/${researchId}/retry`, { method: "POST" });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to retry research run");
        await loadWorkspace(researchId);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Failed to retry run");
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleAuthStatus, loadWorkspace]
  );

  const saveAnnotation = useCallback(
    async (
      researchId: string,
      payload: {
        targetType: "run" | "source" | "evidence" | "claim";
        targetId: string;
        bookmarked?: boolean;
        inclusionState?: "included" | "excluded";
        note?: string;
        archived?: boolean;
      }
    ) => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      try {
        const res = await fetch(`/api/research/${researchId}/workspace`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update annotation");
        await loadWorkspace(researchId);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Failed to update annotation");
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleAuthStatus, loadWorkspace]
  );

  const addManualSource = useCallback(
    async (
      researchId: string,
      payload: {
        url: string;
        title?: string;
        note?: string;
        sourceType?: "web" | "academic" | "documentation" | "manual";
      }
    ) => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      try {
        const res = await fetch(`/api/research/${researchId}/sources/add`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to add manual source");
        await loadWorkspace(researchId);
        return true;
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Failed to add source");
        return false;
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleAuthStatus, loadWorkspace]
  );

  const saveReportVersion = useCallback(
    async (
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
    ) => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      try {
        const res = await fetch(`/api/research/${researchId}/versions`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to save report version");
        await loadWorkspace(researchId);
        return true;
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Failed to save version");
        return false;
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleAuthStatus, loadWorkspace]
  );

  const runFollowUp = useCallback(
    async (
      researchId: string,
      payload: {
        question: string;
        mode: "evidence_only" | "new_research";
        preset?: ResearchPresetId;
        model?: string;
      }
    ) => {
      setWorkspaceBusy(true);
      setWorkspaceError(null);
      try {
        const res = await fetch(`/api/research/${researchId}/followup`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        handleAuthStatus(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Follow-up request failed");
        return data;
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : "Follow-up failed");
        return null;
      } finally {
        setWorkspaceBusy(false);
      }
    },
    [handleAuthStatus]
  );

  const exportUrl = useCallback(
    (
      researchId: string,
      format: ResearchExportFormat,
      citationStyle: CitationFormatStyle = "numbered"
    ) =>
      `/api/research/${researchId}/export?format=${encodeURIComponent(
        format
      )}&citationStyle=${encodeURIComponent(citationStyle)}`,
    []
  );

  return {
    selectedPreset,
    setSelectedPreset,
    configOverrides,
    setConfigOverrides,
    effectiveConfig,
    planReviewFirst,
    setPlanReviewFirst,
    intakeAssessment,
    lastIntakeRequest,
    activePlanDraft,
    setActivePlanDraft,
    planModalOpen,
    setPlanModalOpen,
    planBusy,
    planError,
    startIntakeAndPlan,
    updatePlanDraft,
    approvePlanDraft,
    workspaceOpen,
    setWorkspaceOpen,
    workspaceSnapshot,
    workspaceBusy,
    workspaceError,
    loadWorkspace,
    openWorkspace,
    pauseRun,
    retryOrResumeRun,
    saveAnnotation,
    addManualSource,
    saveReportVersion,
    runFollowUp,
    exportUrl,
  };
}
