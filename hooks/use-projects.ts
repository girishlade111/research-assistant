"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import type {
  ProjectActivityRecord,
  ProjectCollectionItemRecord,
  ProjectCollectionRecord,
  ProjectFileRefRecord,
  ProjectFolderRecord,
  ProjectNoteRecord,
  ProjectRecord,
  ProjectSavedSourceRecord,
  ProjectSearchHit,
  ProjectSettings,
  ProjectStats,
  ProjectTemplateDefinition,
  ResolvedProjectSettings,
  WorkspacePreferences,
  WorkspaceRecord,
  WorkspaceType,
} from "@/lib/core/projects";
import type { ResearchPresetId } from "@/lib/core/research";

const ACTIVE_WORKSPACE_KEY = "resagent_active_workspace_id";
const ACTIVE_PROJECT_KEY = "resagent_active_project_id";

export interface ProjectSelectionState {
  selectedAttachmentIds: string[];
  selectedNoteIds: string[];
  selectedSourceIds: string[];
  selectedResearchIds: string[];
}

const EMPTY_SELECTION: ProjectSelectionState = {
  selectedAttachmentIds: [],
  selectedNoteIds: [],
  selectedSourceIds: [],
  selectedResearchIds: [],
};

export function useProjects({ onAuthRequired }: { onAuthRequired?: () => void }) {
  const [workspaces, setWorkspaces] = useState<WorkspaceRecord[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [archivedProjects, setArchivedProjects] = useState<ProjectRecord[]>([]);
  const [templates, setTemplates] = useState<ProjectTemplateDefinition[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [activeProjectDetail, setActiveProjectDetail] = useState<ProjectRecord | null>(null);
  const [activeProjectStats, setActiveProjectStats] = useState<ProjectStats | null>(null);
  const [effectiveSettings, setEffectiveSettings] = useState<ResolvedProjectSettings | null>(null);

  const [folders, setFolders] = useState<ProjectFolderRecord[]>([]);
  const [files, setFiles] = useState<ProjectFileRefRecord[]>([]);
  const [notes, setNotes] = useState<ProjectNoteRecord[]>([]);
  const [savedSources, setSavedSources] = useState<ProjectSavedSourceRecord[]>([]);
  const [collections, setCollections] = useState<ProjectCollectionRecord[]>([]);
  const [collectionItems, setCollectionItems] = useState<ProjectCollectionItemRecord[]>([]);
  const [activity, setActivity] = useState<ProjectActivityRecord[]>([]);
  const [selection, setSelection] = useState<ProjectSelectionState>(EMPTY_SELECTION);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Prevent stale async project/workspace loads from overwriting current view
  const scopeEpochRef = useRef(0);
  const loadedOnceRef = useRef(false);

  const checkAuth = useCallback(
    (status: number) => {
      if (status === 401) onAuthRequired?.();
    },
    [onAuthRequired]
  );

  const loadWorkspacesAndTemplates = useCallback(
    async (preferredWsId?: string | null) => {
      try {
        const [wsRes, tplRes] = await Promise.all([
          fetch("/api/workspaces?includeArchived=false", { cache: "no-store" }),
          fetch("/api/projects/templates", { cache: "no-store" }),
        ]);
        checkAuth(wsRes.status);
        if (wsRes.ok) {
          const data = (await wsRes.json()) as { workspaces?: WorkspaceRecord[] };
          const list = data.workspaces ?? [];
          setWorkspaces(list);

          let storedWs: string | null = preferredWsId ?? null;
          if (!storedWs && typeof window !== "undefined") {
            try {
              storedWs = localStorage.getItem(ACTIVE_WORKSPACE_KEY);
            } catch {
              storedWs = null;
            }
          }
          const valid =
            (storedWs && list.find((w) => w.id === storedWs)) ||
            list.find((w) => w.isDefault) ||
            list[0] ||
            null;

          setActiveWorkspaceId(valid?.id ?? null);
          if (valid && typeof window !== "undefined") {
            try {
              localStorage.setItem(ACTIVE_WORKSPACE_KEY, valid.id);
            } catch {
              // ignore
            }
          }
        }
        if (tplRes.ok) {
          const tData = (await tplRes.json()) as { templates?: ProjectTemplateDefinition[] };
          setTemplates(tData.templates ?? []);
        }
      } catch {
        // non-fatal background load
      }
    },
    [checkAuth]
  );

  const loadProjectsForWorkspace = useCallback(
    async (workspaceId: string | null) => {
      if (!workspaceId) {
        setProjects([]);
        setArchivedProjects([]);
        return;
      }
      const epoch = scopeEpochRef.current;
      try {
        const [actRes, archRes] = await Promise.all([
          fetch(`/api/projects?workspaceId=${encodeURIComponent(workspaceId)}`, {
            cache: "no-store",
          }),
          fetch(
            `/api/projects?workspaceId=${encodeURIComponent(workspaceId)}&includeArchived=true`,
            { cache: "no-store" }
          ),
        ]);
        if (epoch !== scopeEpochRef.current) return;
        checkAuth(actRes.status);
        if (actRes.ok) {
          const d = (await actRes.json()) as { projects?: ProjectRecord[] };
          const list = d.projects ?? [];
          setProjects(list);
          if (activeProjectId && !list.some((p) => p.id === activeProjectId)) {
            setActiveProjectId(null);
            setActiveProjectDetail(null);
            setSelection(EMPTY_SELECTION);
          }
        }
        if (archRes.ok) {
          const d = (await archRes.json()) as { projects?: ProjectRecord[] };
          setArchivedProjects((d.projects ?? []).filter((p) => p.archived));
        }
      } catch {
        // ignore
      }
    },
    [activeProjectId, checkAuth]
  );

  const refreshActiveProjectDashboard = useCallback(
    async (projectId: string) => {
      const epoch = scopeEpochRef.current;
      setBusy(true);
      setError(null);
      try {
        const [detRes, fRes, fileRes, nRes, sRes, cRes] = await Promise.all([
          fetch(`/api/projects/${encodeURIComponent(projectId)}`, { cache: "no-store" }),
          fetch(`/api/projects/${encodeURIComponent(projectId)}/folders`, { cache: "no-store" }),
          fetch(`/api/projects/${encodeURIComponent(projectId)}/files`, { cache: "no-store" }),
          fetch(`/api/projects/${encodeURIComponent(projectId)}/notes`, { cache: "no-store" }),
          fetch(`/api/projects/${encodeURIComponent(projectId)}/sources`, { cache: "no-store" }),
          fetch(`/api/projects/${encodeURIComponent(projectId)}/collections`, {
            cache: "no-store",
          }),
        ]);

        if (epoch !== scopeEpochRef.current) return;
        checkAuth(detRes.status);
        if (!detRes.ok) {
          const errJson = await detRes.json().catch(() => ({}));
          throw new Error(errJson.error || "Failed to load project");
        }

        const det = (await detRes.json()) as {
          project: ProjectRecord;
          stats: ProjectStats;
          activity: ProjectActivityRecord[];
          effectiveSettings: ResolvedProjectSettings;
        };
        setActiveProjectDetail(det.project);
        setActiveProjectStats(det.stats);
        setActivity(det.activity ?? []);
        setEffectiveSettings(det.effectiveSettings ?? null);

        if (fRes.ok) setFolders(((await fRes.json()) as { folders?: ProjectFolderRecord[] }).folders ?? []);
        if (fileRes.ok) setFiles(((await fileRes.json()) as { files?: ProjectFileRefRecord[] }).files ?? []);
        if (nRes.ok) setNotes(((await nRes.json()) as { notes?: ProjectNoteRecord[] }).notes ?? []);
        if (sRes.ok) setSavedSources(((await sRes.json()) as { sources?: ProjectSavedSourceRecord[] }).sources ?? []);
        if (cRes.ok) setCollections(((await cRes.json()) as { collections?: ProjectCollectionRecord[] }).collections ?? []);
      } catch (err) {
        if (epoch === scopeEpochRef.current) {
          setError(err instanceof Error ? err.message : "Failed to load project dashboard");
        }
      } finally {
        if (epoch === scopeEpochRef.current) setBusy(false);
      }
    },
    [checkAuth]
  );

  useEffect(() => {
    if (loadedOnceRef.current) return;
    loadedOnceRef.current = true;
    void loadWorkspacesAndTemplates();
  }, [loadWorkspacesAndTemplates]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    void loadProjectsForWorkspace(activeWorkspaceId);
  }, [activeWorkspaceId, loadProjectsForWorkspace]);

  const selectWorkspace = useCallback((workspaceId: string) => {
    scopeEpochRef.current += 1;
    setActiveWorkspaceId(workspaceId);
    setActiveProjectId(null);
    setActiveProjectDetail(null);
    setActiveProjectStats(null);
    setFolders([]);
    setFiles([]);
    setNotes([]);
    setSavedSources([]);
    setCollections([]);
    setSelection(EMPTY_SELECTION);
    try {
      localStorage.setItem(ACTIVE_WORKSPACE_KEY, workspaceId);
      localStorage.removeItem(ACTIVE_PROJECT_KEY);
    } catch {
      // ignore
    }
  }, []);

  const selectProject = useCallback(
    (projectId: string | null) => {
      scopeEpochRef.current += 1;
      setActiveProjectId(projectId);
      setSelection(EMPTY_SELECTION);
      setError(null);
      if (!projectId) {
        setActiveProjectDetail(null);
        setActiveProjectStats(null);
        setFolders([]);
        setFiles([]);
        setNotes([]);
        setSavedSources([]);
        setCollections([]);
        setActivity([]);
        try {
          localStorage.removeItem(ACTIVE_PROJECT_KEY);
        } catch {
          // ignore
        }
        return;
      }
      try {
        localStorage.setItem(ACTIVE_PROJECT_KEY, projectId);
      } catch {
        // ignore
      }
      void refreshActiveProjectDashboard(projectId);
    },
    [refreshActiveProjectDashboard]
  );

  const createWorkspace = useCallback(
    async (input: {
      name: string;
      description?: string;
      workspaceType?: WorkspaceType;
      color?: string;
      isDefault?: boolean;
      preferences?: WorkspacePreferences;
    }) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/workspaces", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(input),
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to create workspace");
        await loadWorkspacesAndTemplates(data.workspace.id);
        selectWorkspace(data.workspace.id);
        return data.workspace as WorkspaceRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create workspace");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [checkAuth, loadWorkspacesAndTemplates, selectWorkspace]
  );

  const updateWorkspace = useCallback(
    async (
      workspaceId: string,
      patch: Partial<{
        name: string;
        description: string;
        workspaceType: WorkspaceType;
        color: string;
        favorite: boolean;
        isDefault: boolean;
        archived: boolean;
        preferences: WorkspacePreferences;
      }>
    ) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update workspace");
        await loadWorkspacesAndTemplates(activeWorkspaceId);
        return data.workspace as WorkspaceRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update workspace");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [activeWorkspaceId, checkAuth, loadWorkspacesAndTemplates]
  );

  const deleteWorkspace = useCallback(
    async (workspaceId: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/workspaces/${encodeURIComponent(workspaceId)}`, {
          method: "DELETE",
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to delete workspace");
        await loadWorkspacesAndTemplates(null);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete workspace");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [checkAuth, loadWorkspacesAndTemplates]
  );

  const createProject = useCallback(
    async (input: {
      name: string;
      description?: string;
      icon?: string;
      color?: string;
      tags?: string[];
      templateId?: string;
      workspaceId?: string;
      defaultPreset?: ResearchPresetId;
      customInstructions?: string;
    }) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId: input.workspaceId ?? activeWorkspaceId ?? undefined,
            name: input.name,
            description: input.description ?? "",
            icon: input.icon ?? "folder",
            color: input.color ?? "#3b82f6",
            tags: input.tags ?? [],
            templateId: input.templateId,
            instructions: input.customInstructions
              ? { customInstructions: input.customInstructions }
              : undefined,
            settings: input.defaultPreset
              ? { research: { defaultPreset: input.defaultPreset } }
              : undefined,
          }),
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to create project");
        await loadProjectsForWorkspace(data.project.workspaceId);
        selectProject(data.project.id);
        return data.project as ProjectRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to create project");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [activeWorkspaceId, checkAuth, loadProjectsForWorkspace, selectProject]
  );

  const updateProject = useCallback(
    async (
      projectId: string,
      patch: Partial<{
        name: string;
        description: string;
        icon: string;
        color: string;
        tags: string[];
        favorite: boolean;
        pinned: boolean;
        archived: boolean;
        workspaceId: string;
        settings: Partial<ProjectSettings>;
      }>
    ) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to update project");
        await loadProjectsForWorkspace(activeWorkspaceId);
        if (activeProjectId === projectId) {
          await refreshActiveProjectDashboard(projectId);
        }
        return data.project as ProjectRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to update project");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [activeProjectId, activeWorkspaceId, checkAuth, loadProjectsForWorkspace, refreshActiveProjectDashboard]
  );

  const duplicateProject = useCallback(
    async (projectId: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/duplicate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to duplicate project");
        await loadProjectsForWorkspace(activeWorkspaceId);
        selectProject(data.project.id);
        return data.project as ProjectRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to duplicate project");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [activeWorkspaceId, checkAuth, loadProjectsForWorkspace, selectProject]
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
          method: "DELETE",
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to delete project");
        if (activeProjectId === projectId) {
          selectProject(null);
        }
        await loadProjectsForWorkspace(activeWorkspaceId);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to delete project");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [activeProjectId, activeWorkspaceId, checkAuth, loadProjectsForWorkspace, selectProject]
  );

  const importProjectBundle = useCallback(
    async (rawJson: string) => {
      setBusy(true);
      setError(null);
      try {
        const bundle = JSON.parse(rawJson);
        const res = await fetch("/api/projects/import", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceId: activeWorkspaceId ?? undefined,
            bundle,
          }),
        });
        checkAuth(res.status);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Failed to import project bundle");
        await loadProjectsForWorkspace(data.project.workspaceId);
        selectProject(data.project.id);
        return data.project as ProjectRecord;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to import project");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [activeWorkspaceId, checkAuth, loadProjectsForWorkspace, selectProject]
  );

  const mutateResource = useCallback(
    async (url: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(url, {
          method,
          ...(body !== undefined
            ? {
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
              }
            : {}),
        });
        checkAuth(res.status);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
        if (activeProjectId) {
          await refreshActiveProjectDashboard(activeProjectId);
        }
        return data;
      } catch (err) {
        setError(err instanceof Error ? err.message : "Operation failed");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [activeProjectId, checkAuth, refreshActiveProjectDashboard]
  );

  const searchProjectScope = useCallback(
    async (projectId: string, query: string, workspaceScope = false): Promise<ProjectSearchHit[]> => {
      if (!query.trim()) return [];
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/search?q=${encodeURIComponent(
            query.trim()
          )}${workspaceScope ? `&workspaceScope=1&workspaceId=${encodeURIComponent(activeWorkspaceId || "")}` : ""}`
        );
        if (!res.ok) return [];
        const d = (await res.json()) as { hits?: ProjectSearchHit[] };
        return d.hits ?? [];
      } catch {
        return [];
      }
    },
    [activeWorkspaceId]
  );

  const loadCollectionItems = useCallback(
    async (projectId: string, collectionId: string) => {
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(projectId)}/collections?collectionId=${encodeURIComponent(
            collectionId
          )}`
        );
        if (!res.ok) return [];
        const d = (await res.json()) as { items?: ProjectCollectionItemRecord[] };
        setCollectionItems(d.items ?? []);
        return d.items ?? [];
      } catch {
        return [];
      }
    },
    []
  );

  const toggleSelectionItem = useCallback(
    (kind: keyof ProjectSelectionState, id: string) => {
      setSelection((prev) => {
        const current = prev[kind];
        const exists = current.includes(id);
        return {
          ...prev,
          [kind]: exists ? current.filter((x) => x !== id) : [...current, id],
        };
      });
    },
    []
  );

  const activeWorkspace = workspaces.find((w) => w.id === activeWorkspaceId) ?? null;
  const activeProject =
    activeProjectDetail ?? projects.find((p) => p.id === activeProjectId) ?? null;

  return {
    workspaces,
    activeWorkspaceId,
    activeWorkspace,
    projects,
    archivedProjects,
    templates,
    activeProjectId,
    activeProject,
    activeProjectStats,
    effectiveSettings,
    folders,
    files,
    notes,
    savedSources,
    collections,
    collectionItems,
    activity,
    selection,
    setSelection,
    toggleSelectionItem,
    busy,
    error,
    setError,
    selectWorkspace,
    selectProject,
    createWorkspace,
    updateWorkspace,
    deleteWorkspace,
    createProject,
    updateProject,
    duplicateProject,
    deleteProject,
    importProjectBundle,
    refreshActiveProjectDashboard,
    mutateResource,
    searchProjectScope,
    loadCollectionItems,
  };
}
