"use client";

import { useState, useCallback, useEffect } from "react";
import type {
  AgentExecutionRecord,
  AgentRecord,
  AgentVersionRecord,
  ExecutionEventRecord,
  ExecutionStepRecord,
} from "@/lib/core/agents";
import type { SkillRecord } from "@/lib/core/skills";
import type { ToolApprovalRecord, ToolMetadata } from "@/lib/core/tools";
import type { WorkflowRecord } from "@/lib/core/workflows";

export function useAgentsPlatform(options: {
  projectId?: string | null;
  workspaceId?: string | null;
  onAuthRequired: () => void;
}) {
  const { projectId, workspaceId, onAuthRequired } = options;
  const [agents, setAgents] = useState<AgentRecord[]>([]);
  const [skills, setSkills] = useState<SkillRecord[]>([]);
  const [tools, setTools] = useState<ToolMetadata[]>([]);
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [executions, setExecutions] = useState<AgentExecutionRecord[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<ToolApprovalRecord[]>([]);

  const [activeAgentId, setActiveAgentId] = useState<string | null>(null);
  const [selectedSkillIds, setSelectedSkillIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchJson = useCallback(
    async <T,>(url: string, init?: RequestInit): Promise<T | null> => {
      const res = await fetch(url, init);
      if (res.status === 401) {
        onAuthRequired();
        return null;
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
      }
      return data as T;
    },
    [onAuthRequired]
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qp = new URLSearchParams();
      if (projectId) qp.set("projectId", projectId);
      if (workspaceId) qp.set("workspaceId", workspaceId);
      const qs = qp.toString() ? `?${qp.toString()}` : "";

      const [aRes, sRes, tRes, wRes, eRes] = await Promise.all([
        fetchJson<{ items: AgentRecord[] }>(`/api/agents${qs}`),
        fetchJson<{ items: SkillRecord[] }>(`/api/skills${qs}`),
        fetchJson<{ tools: ToolMetadata[]; pendingApprovals: ToolApprovalRecord[] }>("/api/tools"),
        fetchJson<{ items: WorkflowRecord[] }>(`/api/workflows${qs}`),
        fetchJson<{ items: AgentExecutionRecord[]; pendingApprovals: ToolApprovalRecord[] }>("/api/executions"),
      ]);
      if (aRes) setAgents(aRes.items);
      if (sRes) setSkills(sRes.items);
      if (tRes) {
        setTools(tRes.tools);
        setPendingApprovals(tRes.pendingApprovals);
      }
      if (wRes) setWorkflows(wRes.items);
      if (eRes) {
        setExecutions(eRes.items);
        if (eRes.pendingApprovals) setPendingApprovals(eRes.pendingApprovals);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load agents platform");
    } finally {
      setLoading(false);
    }
  }, [fetchJson, projectId, workspaceId]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // Project switching safety: clear/revalidate project-scoped agents & skills
  useEffect(() => {
    setActiveAgentId((prev) => {
      if (!prev) return null;
      const found = agents.find((a) => a.id === prev);
      if (found && found.projectId && found.projectId !== projectId) return null;
      return prev;
    });
    setSelectedSkillIds((prev) =>
      prev.filter((id) => {
        const s = skills.find((sk) => sk.id === id);
        return !s?.projectId || s.projectId === projectId;
      })
    );
  }, [projectId, agents, skills]);

  const activeAgent = activeAgentId ? agents.find((a) => a.id === activeAgentId) ?? null : null;

  const createAgent = useCallback(
    async (payload: Record<string, unknown>) => {
      const data = await fetchJson<{ agent: AgentRecord }>("/api/agents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (data?.agent) await refreshAll();
      return data?.agent ?? null;
    },
    [fetchJson, refreshAll]
  );

  const updateAgent = useCallback(
    async (agentId: string, patch: Record<string, unknown>) => {
      const data = await fetchJson<{ agent: AgentRecord }>(`/api/agents/${agentId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (data?.agent) await refreshAll();
      return data?.agent ?? null;
    },
    [fetchJson, refreshAll]
  );

  const cloneAgent = useCallback(
    async (agentId: string, name?: string) => {
      const data = await fetchJson<{ agent: AgentRecord }>(`/api/agents/${agentId}/duplicate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(name ? { name } : {}),
          ...(projectId ? { scope: "PROJECT", projectId, workspaceId: workspaceId ?? undefined } : {}),
        }),
      });
      if (data?.agent) await refreshAll();
      return data?.agent ?? null;
    },
    [fetchJson, projectId, refreshAll, workspaceId]
  );

  const deleteAgent = useCallback(
    async (agentId: string) => {
      await fetchJson<{ deleted: boolean }>(`/api/agents/${agentId}`, { method: "DELETE" });
      if (activeAgentId === agentId) setActiveAgentId(null);
      await refreshAll();
    },
    [activeAgentId, fetchJson, refreshAll]
  );

  const getAgentDetails = useCallback(
    async (agentId: string) => {
      return fetchJson<{
        agent: AgentRecord;
        versions: AgentVersionRecord[];
        executions: AgentExecutionRecord[];
      }>(`/api/agents/${agentId}`);
    },
    [fetchJson]
  );

  const restoreAgentVersion = useCallback(
    async (agentId: string, versionNumber: number) => {
      const res = await fetchJson<{ agent: AgentRecord }>(`/api/agents/${agentId}/versions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionNumber }),
      });
      await refreshAll();
      return res?.agent ?? null;
    },
    [fetchJson, refreshAll]
  );

  const createSkill = useCallback(
    async (payload: Record<string, unknown>) => {
      const res = await fetchJson<{ skill: SkillRecord }>("/api/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      await refreshAll();
      return res?.skill ?? null;
    },
    [fetchJson, refreshAll]
  );

  const importSkillPackage = useCallback(
    async (payload: { rawSkillMd: string; activateImmediately?: boolean }) => {
      const res = await fetchJson<{ skill: SkillRecord; warnings: string[] }>("/api/skills/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rawSkillMd: payload.rawSkillMd,
          activateImmediately: payload.activateImmediately ?? false,
          ...(projectId ? { scope: "PROJECT", projectId, workspaceId: workspaceId ?? undefined } : {}),
        }),
      });
      await refreshAll();
      return res;
    },
    [fetchJson, projectId, refreshAll, workspaceId]
  );

  const executeAgent = useCallback(
    async (agentId: string, payload: { prompt: string; skillIds?: string[]; mockMode?: boolean }) => {
      const res = await fetchJson<{
        execution: AgentExecutionRecord;
        steps: ExecutionStepRecord[];
        events: ExecutionEventRecord[];
        approvals: ToolApprovalRecord[];
      }>(`/api/agents/${agentId}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt: payload.prompt,
          skillIds: payload.skillIds,
          projectId: projectId ?? undefined,
          workspaceId: workspaceId ?? undefined,
          mockMode: payload.mockMode ?? false,
        }),
      });
      await refreshAll();
      return res;
    },
    [fetchJson, projectId, refreshAll, workspaceId]
  );

  const executeWorkflow = useCallback(
    async (workflowId: string, inputs: Record<string, unknown>, mockMode = false) => {
      const res = await fetchJson<{
        execution: AgentExecutionRecord;
        steps: ExecutionStepRecord[];
        events: ExecutionEventRecord[];
      }>(`/api/workflows/${workflowId}/execute`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inputs,
          projectId: projectId ?? undefined,
          workspaceId: workspaceId ?? undefined,
          mockMode,
        }),
      });
      await refreshAll();
      return res;
    },
    [fetchJson, projectId, refreshAll, workspaceId]
  );

  const resolveApproval = useCallback(
    async (approvalId: string, decision: "approve" | "deny", reason?: string) => {
      const res = await fetchJson<{
        approval: ToolApprovalRecord;
        execution: AgentExecutionRecord;
      }>(`/api/tools/approvals/${approvalId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reason, resumeExecution: true }),
      });
      await refreshAll();
      return res;
    },
    [fetchJson, refreshAll]
  );

  const cancelExecution = useCallback(
    async (executionId: string) => {
      const res = await fetchJson<{ execution: AgentExecutionRecord }>(`/api/executions/${executionId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "cancel" }),
      });
      await refreshAll();
      return res?.execution ?? null;
    },
    [fetchJson, refreshAll]
  );

  const toggleSkillSelection = useCallback((skillId: string) => {
    setSelectedSkillIds((prev) =>
      prev.includes(skillId) ? prev.filter((id) => id !== skillId) : [...prev, skillId].slice(0, 6)
    );
  }, []);

  return {
    agents,
    skills,
    tools,
    workflows,
    executions,
    pendingApprovals,
    activeAgentId,
    activeAgent,
    setActiveAgentId,
    selectedSkillIds,
    setSelectedSkillIds,
    toggleSkillSelection,
    loading,
    error,
    refreshAll,
    createAgent,
    updateAgent,
    cloneAgent,
    deleteAgent,
    getAgentDetails,
    restoreAgentVersion,
    createSkill,
    importSkillPackage,
    executeAgent,
    executeWorkflow,
    resolveApproval,
    cancelExecution,
  };
}
