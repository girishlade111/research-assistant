"use client";

import { useState } from "react";
import {
  Activity,
  Bot,
  Check,
  Copy,
  Download,
  History,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Workflow,
  Wrench,
  X,
} from "lucide-react";
import type { AgentExecutionRecord, AgentRecord, AgentVersionRecord } from "@/lib/core/agents";
import type { SkillRecord } from "@/lib/core/skills";
import type { ToolApprovalRecord, ToolMetadata } from "@/lib/core/tools";
import type { WorkflowRecord } from "@/lib/core/workflows";

interface AgentsStudioDrawerProps {
  open: boolean;
  onClose: () => void;
  agents: AgentRecord[];
  activeAgentId: string | null;
  skills: SkillRecord[];
  selectedSkillIds: string[];
  tools: ToolMetadata[];
  workflows: WorkflowRecord[];
  executions: AgentExecutionRecord[];
  pendingApprovals: ToolApprovalRecord[];
  loading: boolean;
  error: string | null;
  onSelectAgent: (agentId: string | null) => void;
  onToggleSkill: (skillId: string) => void;
  onCreateAgent: (payload: Record<string, unknown>) => Promise<AgentRecord | null>;
  onUpdateAgent: (agentId: string, patch: Record<string, unknown>) => Promise<AgentRecord | null>;
  onCloneAgent: (agentId: string, name?: string) => Promise<AgentRecord | null>;
  onDeleteAgent: (agentId: string) => Promise<void>;
  onGetAgentDetails: (
    agentId: string
  ) => Promise<{ agent: AgentRecord; versions: AgentVersionRecord[]; executions: AgentExecutionRecord[] } | null>;
  onRestoreAgentVersion: (agentId: string, versionNumber: number) => Promise<AgentRecord | null>;
  onCreateSkill: (payload: Record<string, unknown>) => Promise<SkillRecord | null>;
  onImportSkill: (payload: { rawSkillMd: string; activateImmediately?: boolean }) => Promise<{ skill: SkillRecord; warnings: string[] } | null>;
  onExecuteAgent: (
    agentId: string,
    payload: { prompt: string; skillIds?: string[]; mockMode?: boolean }
  ) => Promise<{ execution: AgentExecutionRecord } | null>;
  onExecuteWorkflow: (
    workflowId: string,
    inputs: Record<string, unknown>,
    mockMode?: boolean
  ) => Promise<{ execution: AgentExecutionRecord } | null>;
  onResolveApproval: (approvalId: string, decision: "approve" | "deny") => Promise<unknown>;
  onCancelExecution: (executionId: string) => Promise<unknown>;
}

type StudioTab = "agents" | "skills" | "workflows" | "playground";

export function AgentsStudioDrawer({
  open,
  onClose,
  agents,
  activeAgentId,
  skills,
  selectedSkillIds,
  tools,
  workflows,
  executions,
  pendingApprovals,
  loading,
  error,
  onSelectAgent,
  onToggleSkill,
  onCreateAgent,
  onUpdateAgent,
  onCloneAgent,
  onDeleteAgent,
  onGetAgentDetails,
  onRestoreAgentVersion,
  onCreateSkill,
  onImportSkill,
  onExecuteAgent,
  onExecuteWorkflow,
  onResolveApproval,
  onCancelExecution,
}: AgentsStudioDrawerProps) {
  const [tab, setTab] = useState<StudioTab>("agents");
  const [searchQuery, setSearchQuery] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  // Custom Agent Builder state
  const [showAgentForm, setShowAgentForm] = useState(false);
  const [agentName, setAgentName] = useState("");
  const [agentDesc, setAgentDesc] = useState("");
  const [agentRole, setAgentRole] = useState("Specialist Analyst");
  const [agentObjective, setAgentObjective] = useState("");
  const [agentInstr, setAgentInstr] = useState("");
  const [agentTools, setAgentTools] = useState<string[]>(["calculator", "knowledge_search"]);
  const [agentAllowDelegation, setAgentAllowDelegation] = useState(false);

  // Version viewer
  const [inspectedAgent, setInspectedAgent] = useState<{
    agent: AgentRecord;
    versions: AgentVersionRecord[];
  } | null>(null);

  // Skill Builder / SKILL.md Import state
  const [showSkillForm, setShowSkillForm] = useState(false);
  const [skillName, setSkillName] = useState("");
  const [skillDesc, setSkillDesc] = useState("");
  const [skillBody, setSkillBody] = useState("Analyze {{topic}} systematically and list cited key takeaways.");
  const [showSkillImport, setShowSkillImport] = useState(false);
  const [rawSkillMd, setRawSkillMd] = useState(
    "---\nname: structured-review\ndescription: Structured security and clarity review.\nmetadata:\n  category: development\n---\n\nInspect {{target}} carefully and highlight concrete risks."
  );

  // Workflow inputs state
  const [wfTopicInput, setWfTopicInput] = useState("Zero-trust research architecture");
  const [wfMockMode, setWfMockMode] = useState(true);

  // Playground state
  const [playgroundAgentId, setPlaygroundAgentId] = useState<string>(
    activeAgentId || "builtin_general_assistant"
  );
  const [playgroundPrompt, setPlaygroundPrompt] = useState("Compute 144 / 12 and summarize system capabilities.");
  const [playgroundMockMode, setPlaygroundMockMode] = useState(true);
  const [lastPlayResult, setLastPlayResult] = useState<AgentExecutionRecord | null>(null);

  if (!open) return null;

  const filteredAgents = agents.filter(
    (a) =>
      !searchQuery.trim() ||
      a.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      a.category.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const filteredSkills = skills.filter(
    (s) =>
      !searchQuery.trim() ||
      s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
      s.category.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const handleCreateAgent = async () => {
    setLocalError(null);
    setStatusNote(null);
    try {
      const created = await onCreateAgent({
        name: agentName.trim(),
        description: agentDesc.trim() || agentObjective.trim() || "Custom configured agent",
        instructions: {
          role: agentRole.trim(),
          objective: agentObjective.trim() || "Execute domain tasks accurately",
          customInstructions: agentInstr.trim(),
        },
        enabledTools: agentTools,
        enabledSkillIds: selectedSkillIds,
        approvalPolicy: {
          requireApprovalForLocalWrites: true,
          requireApprovalForExternalReads: false,
          requireApprovalForExternalWrites: true,
          requireApprovalForDestructive: true,
          allowDelegation: agentAllowDelegation,
          allowedDelegateAgentIds: [],
        },
      });
      if (created) {
        setShowAgentForm(false);
        setAgentName("");
        setAgentDesc("");
        setAgentObjective("");
        setAgentInstr("");
        setStatusNote(`Created custom agent "${created.name}".`);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Failed to create agent");
    }
  };

  const handleCreateSkill = async () => {
    setLocalError(null);
    setStatusNote(null);
    try {
      const created = await onCreateSkill({
        name: skillName.trim(),
        description: skillDesc.trim() || "Custom reusable skill",
        instructionsMarkdown: skillBody,
        variables: skillBody.includes("{{topic}}")
          ? [{ name: "topic", label: "Topic", type: "string", required: true }]
          : [],
      });
      if (created) {
        setShowSkillForm(false);
        setSkillName("");
        setSkillDesc("");
        setStatusNote(`Created skill "${created.name}".`);
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Failed to create skill");
    }
  };

  const handleImportSkill = async () => {
    setLocalError(null);
    setStatusNote(null);
    try {
      const res = await onImportSkill({ rawSkillMd, activateImmediately: false });
      if (res) {
        setShowSkillImport(false);
        setStatusNote(
          `Imported "${res.skill.name}" as DRAFT.${
            res.warnings.length ? ` Warnings: ${res.warnings.join(" ")}` : ""
          }`
        );
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : "Failed to import SKILL.md");
    }
  };

  const handleExportAgent = async (agentId: string) => {
    const res = await fetch(`/api/agents/${encodeURIComponent(agentId)}/export`);
    if (!res.ok) return;
    const json = await res.json();
    await navigator.clipboard?.writeText(JSON.stringify(json, null, 2)).catch(() => {});
    setStatusNote("Copied credential-free agent export bundle (resagent-agent-v1) to clipboard.");
  };

  const handleExportSkill = async (skillId: string) => {
    const res = await fetch(`/api/skills/${encodeURIComponent(skillId)}/export`);
    if (!res.ok) return;
    const json = (await res.json()) as { rawSkillMd?: string };
    if (json.rawSkillMd) {
      await navigator.clipboard?.writeText(json.rawSkillMd).catch(() => {});
      setStatusNote("Copied SKILL.md export to clipboard.");
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Agents, Skills, Tools and Workflows Studio"
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[1px]"
    >
      <div className="flex h-full w-full max-w-3xl flex-col border-l border-border bg-background text-foreground shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <Bot className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold">Agents, Skills, Tools & Workflows</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close studio"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
          <div className="flex flex-wrap gap-1">
            {(
              [
                { id: "agents", label: `Agents (${agents.length})`, icon: Bot },
                { id: "skills", label: `Skills (${skills.length})`, icon: Sparkles },
                { id: "workflows", label: `Workflows (${workflows.length})`, icon: Workflow },
                { id: "playground", label: `Playground & Runs (${executions.length})`, icon: Activity },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    tab === item.id
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter by name, tag..."
            className="h-8 w-44 rounded-lg border border-border bg-card px-2.5 text-xs focus:outline-none"
          />
        </div>

        {(error || localError || statusNote) && (
          <div className="border-b border-border px-4 py-2 text-xs">
            {(error || localError) && (
              <p className="text-destructive">{error || localError}</p>
            )}
            {statusNote && <p className="text-emerald-400">{statusNote}</p>}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {tab === "agents" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {agents.filter((a) => a.agentType === "BUILTIN").length} built-in agents +{" "}
                  {agents.filter((a) => a.agentType === "CUSTOM").length} custom agents. Clone built-ins to customize safely.
                </p>
                <button
                  type="button"
                  onClick={() => setShowAgentForm((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Custom Agent</span>
                </button>
              </div>

              {showAgentForm && (
                <div className="space-y-2.5 rounded-xl border border-border bg-card p-3 text-xs">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      value={agentName}
                      onChange={(e) => setAgentName(e.target.value)}
                      placeholder="Agent name (required)"
                      className="rounded-lg border border-border bg-background px-2.5 py-1.5"
                    />
                    <input
                      value={agentRole}
                      onChange={(e) => setAgentRole(e.target.value)}
                      placeholder="Role (e.g. Policy Auditor)"
                      className="rounded-lg border border-border bg-background px-2.5 py-1.5"
                    />
                  </div>
                  <input
                    value={agentDesc}
                    onChange={(e) => setAgentDesc(e.target.value)}
                    placeholder="Short description"
                    className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5"
                  />
                  <input
                    value={agentObjective}
                    onChange={(e) => setAgentObjective(e.target.value)}
                    placeholder="Primary objective"
                    className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5"
                  />
                  <textarea
                    rows={3}
                    value={agentInstr}
                    onChange={(e) => setAgentInstr(e.target.value)}
                    placeholder="Custom instructions..."
                    className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5"
                  />
                  <div className="space-y-1">
                    <span className="text-[11px] font-medium text-muted-foreground">Permitted Tools:</span>
                    <div className="flex flex-wrap gap-1">
                      {tools
                        .filter((t) => t.availability === "AVAILABLE")
                        .slice(0, 14)
                        .map((t) => {
                          const on = agentTools.includes(t.id);
                          return (
                            <button
                              key={t.id}
                              type="button"
                              onClick={() =>
                                setAgentTools((prev) =>
                                  prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                                )
                              }
                              className={`rounded-md border px-2 py-0.5 text-[11px] ${
                                on ? "border-primary bg-primary/15 text-foreground" : "border-border text-muted-foreground"
                              }`}
                            >
                              {t.id}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <label className="inline-flex items-center gap-1.5 text-[11px]">
                      <input
                        type="checkbox"
                        checked={agentAllowDelegation}
                        onChange={(e) => setAgentAllowDelegation(e.target.checked)}
                      />
                      <span>Allow bounded specialist delegation</span>
                    </label>
                    <button
                      type="button"
                      disabled={!agentName.trim() || loading}
                      onClick={() => void handleCreateAgent()}
                      className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-50"
                    >
                      Save Agent
                    </button>
                  </div>
                </div>
              )}

              {inspectedAgent && (
                <div className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">
                      Version History: {inspectedAgent.agent.name} (active v{inspectedAgent.agent.activeVersion})
                    </span>
                    <button
                      type="button"
                      onClick={() => setInspectedAgent(null)}
                      className="text-muted-foreground hover:text-foreground"
                    >
                      Close
                    </button>
                  </div>
                  <div className="space-y-1">
                    {inspectedAgent.versions.map((v) => (
                      <div key={v.id} className="flex items-center justify-between rounded border border-border px-2 py-1">
                        <span>
                          v{v.versionNumber} - {v.changeNote}
                        </span>
                        {inspectedAgent.agent.agentType === "CUSTOM" &&
                          v.versionNumber !== inspectedAgent.agent.activeVersion && (
                            <button
                              type="button"
                              onClick={async () => {
                                await onRestoreAgentVersion(inspectedAgent.agent.id, v.versionNumber);
                                setInspectedAgent(null);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 hover:bg-accent"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Restore</span>
                            </button>
                          )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                {filteredAgents.map((agent) => {
                  const isActive = activeAgentId === agent.id;
                  return (
                    <div
                      key={agent.id}
                      className={`flex flex-col justify-between rounded-xl border p-3 text-xs ${
                        isActive ? "border-primary bg-primary/5" : "border-border bg-card"
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold truncate">{agent.name}</span>
                          <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {agent.agentType} v{agent.activeVersion}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground line-clamp-2">{agent.description}</p>
                        <div className="flex flex-wrap gap-1 pt-1 text-[10px] text-muted-foreground">
                          <span className="rounded border border-border px-1.5 py-0.5">
                            {agent.enabledTools.length} tools
                          </span>
                          <span className="rounded border border-border px-1.5 py-0.5">
                            memory: {agent.memoryConfig.mode}
                          </span>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onSelectAgent(isActive ? null : agent.id)}
                          className={`rounded-md px-2 py-1 font-medium ${
                            isActive
                              ? "bg-primary text-primary-foreground"
                              : "border border-border hover:bg-accent"
                          }`}
                        >
                          {isActive ? "Selected" : "Use in Chat"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void onCloneAgent(agent.id)}
                          title="Clone to custom agent"
                          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-accent"
                        >
                          <Copy className="h-3 w-3" />
                          <span>Clone</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const detail = await onGetAgentDetails(agent.id);
                            if (detail) setInspectedAgent({ agent: detail.agent, versions: detail.versions });
                          }}
                          title="Inspect version history"
                          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-accent"
                        >
                          <History className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportAgent(agent.id)}
                          title="Export credential-free JSON bundle"
                          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-accent"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        {agent.agentType === "CUSTOM" && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateAgent(agent.id, { favorite: !agent.favorite })
                              }
                              className="rounded-md border border-border px-2 py-1 hover:bg-accent"
                            >
                              {agent.favorite ? "Unfav" : "Fav"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteAgent(agent.id)}
                              title="Delete custom agent"
                              className="inline-flex items-center rounded-md border border-destructive/40 px-2 py-1 text-destructive hover:bg-destructive/10"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {tab === "skills" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-muted-foreground">
                  {skills.length} skills. Progressive loading keeps context lean until selected.
                </p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowSkillImport((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>Import SKILL.md</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSkillForm((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1.5 text-xs font-medium hover:bg-accent"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>New Skill</span>
                  </button>
                </div>
              </div>

              {showSkillImport && (
                <div className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs">
                  <p className="font-medium">
                    Paste SKILL.md package (scripts are stored strictly as inert reference text):
                  </p>
                  <textarea
                    rows={6}
                    value={rawSkillMd}
                    onChange={(e) => setRawSkillMd(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background p-2 font-mono text-[11px]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowSkillImport(false)}
                      className="rounded-lg border border-border px-2.5 py-1"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleImportSkill()}
                      className="rounded-lg bg-primary px-3 py-1 font-medium text-primary-foreground"
                    >
                      Validate & Import Draft
                    </button>
                  </div>
                </div>
              )}

              {showSkillForm && (
                <div className="space-y-2 rounded-xl border border-border bg-card p-3 text-xs">
                  <input
                    value={skillName}
                    onChange={(e) => setSkillName(e.target.value)}
                    placeholder="Skill name"
                    className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5"
                  />
                  <input
                    value={skillDesc}
                    onChange={(e) => setSkillDesc(e.target.value)}
                    placeholder="Description"
                    className="w-full rounded-lg border border-border bg-background px-2.5 py-1.5"
                  />
                  <textarea
                    rows={4}
                    value={skillBody}
                    onChange={(e) => setSkillBody(e.target.value)}
                    className="w-full rounded-lg border border-border bg-background p-2 font-mono text-[11px]"
                  />
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={!skillName.trim()}
                      onClick={() => void handleCreateSkill()}
                      className="rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground disabled:opacity-50"
                    >
                      Create Skill
                    </button>
                  </div>
                </div>
              )}

              <div className="grid gap-2 sm:grid-cols-2">
                {filteredSkills.map((sk) => {
                  const selected = selectedSkillIds.includes(sk.id);
                  return (
                    <div
                      key={sk.id}
                      className={`flex flex-col justify-between rounded-xl border p-3 text-xs ${
                        selected ? "border-primary bg-primary/5" : "border-border bg-card"
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold truncate">{sk.name}</span>
                          <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {sk.category}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground line-clamp-2">{sk.description}</p>
                      </div>
                      <div className="mt-2.5 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => onToggleSkill(sk.id)}
                          className={`rounded-md px-2 py-1 font-medium ${
                            selected
                              ? "bg-primary text-primary-foreground"
                              : "border border-border hover:bg-accent"
                          }`}
                        >
                          {selected ? "Selected for Chat" : "Select Skill"}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportSkill(sk.id)}
                          title="Export as SKILL.md"
                          className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-accent"
                        >
                          <Download className="h-3 w-3" />
                          <span>SKILL.md</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {tab === "workflows" && (
            <div className="space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card p-3">
                <input
                  value={wfTopicInput}
                  onChange={(e) => setWfTopicInput(e.target.value)}
                  placeholder="Workflow input topic / brief..."
                  className="min-w-[200px] flex-1 rounded-lg border border-border bg-background px-2.5 py-1.5"
                />
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={wfMockMode}
                    onChange={(e) => setWfMockMode(e.target.checked)}
                  />
                  <span>Safe Mock Mode</span>
                </label>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                {workflows.map((wf) => (
                  <div key={wf.id} className="flex flex-col justify-between rounded-xl border border-border bg-card p-3">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold">{wf.name}</span>
                        <span className="rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground">
                          {wf.policy.orchestrationMode}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">{wf.description}</p>
                      <p className="text-[10px] text-muted-foreground">
                        Nodes: {wf.nodes.map((n) => n.label).join(" -> ")}
                      </p>
                    </div>
                    <div className="mt-3 flex justify-end">
                      <button
                        type="button"
                        onClick={async () => {
                          const firstKey = wf.inputSchema[0]?.name || "topic";
                          const res = await onExecuteWorkflow(
                            wf.id,
                            { [firstKey]: wfTopicInput },
                            wfMockMode
                          );
                          if (res?.execution) {
                            setLastPlayResult(res.execution);
                            setTab("playground");
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2.5 py-1 font-medium hover:bg-accent"
                      >
                        <Play className="h-3 w-3" />
                        <span>Run Workflow</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "playground" && (
            <div className="space-y-4 text-xs">
              <div className="space-y-2 rounded-xl border border-border bg-card p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">Agent Execution Playground</span>
                  <label className="inline-flex items-center gap-1.5 text-[11px]">
                    <input
                      type="checkbox"
                      checked={playgroundMockMode}
                      onChange={(e) => setPlaygroundMockMode(e.target.checked)}
                    />
                    <span>Mock preview execution (zero external tokens)</span>
                  </label>
                </div>
                <div className="flex flex-wrap gap-1">
                  {agents.slice(0, 12).map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      onClick={() => setPlaygroundAgentId(a.id)}
                      className={`rounded-md border px-2 py-1 text-[11px] ${
                        playgroundAgentId === a.id
                          ? "border-primary bg-primary/15 text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {a.name}
                    </button>
                  ))}
                </div>
                <textarea
                  rows={3}
                  value={playgroundPrompt}
                  onChange={(e) => setPlaygroundPrompt(e.target.value)}
                  className="w-full rounded-lg border border-border bg-background p-2"
                />
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                    <Wrench className="h-3 w-3" />
                    <span>
                      Registered tools: {tools.filter((t) => t.availability === "AVAILABLE").length} ready,{" "}
                      {tools.filter((t) => t.availability !== "AVAILABLE").length} unavailable
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await onExecuteAgent(playgroundAgentId, {
                        prompt: playgroundPrompt,
                        skillIds: selectedSkillIds,
                        mockMode: playgroundMockMode,
                      });
                      if (res?.execution) setLastPlayResult(res.execution);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 font-medium text-primary-foreground"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Run Agent Test</span>
                  </button>
                </div>
              </div>

              {lastPlayResult && (
                <div className="space-y-1.5 rounded-xl border border-border bg-card p-3">
                  <div className="flex items-center justify-between font-medium">
                    <span>
                      Latest Result ({lastPlayResult.status}) - {lastPlayResult.completedSteps} step(s)
                    </span>
                    <span className="text-muted-foreground">{lastPlayResult.modelUsed}</span>
                  </div>
                  <pre className="whitespace-pre-wrap rounded-lg bg-background p-2.5 text-[11px]">
                    {lastPlayResult.outputText || lastPlayResult.errorMessage}
                  </pre>
                </div>
              )}

              {pendingApprovals.length > 0 && (
                <div className="space-y-2 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                  <span className="font-semibold inline-flex items-center gap-1.5">
                    <ShieldAlert className="h-4 w-4 text-amber-500" />
                    <span>Pending Tool Approvals ({pendingApprovals.length})</span>
                  </span>
                  {pendingApprovals.map((apr) => (
                    <div key={apr.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-2">
                      <div>
                        <p className="font-medium">{apr.requestedAction}</p>
                        <p className="text-[11px] text-muted-foreground">
                          Risk: {apr.riskClass} | Side effect: {apr.expectedSideEffect}
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onResolveApproval(apr.id, "approve")}
                          className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2.5 py-1 text-white"
                        >
                          <Check className="h-3 w-3" />
                          <span>Approve</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onResolveApproval(apr.id, "deny")}
                          className="inline-flex items-center gap-1 rounded bg-destructive px-2.5 py-1 text-destructive-foreground"
                        >
                          <X className="h-3 w-3" />
                          <span>Deny</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-1.5">
                <span className="font-semibold">Recent Executions</span>
                {executions.slice(0, 10).map((ex) => (
                  <div
                    key={ex.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-medium truncate">
                        [{ex.executionType}] {ex.inputPrompt.slice(0, 90)}
                      </p>
                      <p className="text-[11px] text-muted-foreground">
                        {ex.status} | steps: {ex.completedSteps} | tokens: {ex.usage.totalTokens}
                      </p>
                    </div>
                    {(ex.status === "RUNNING" || ex.status === "WAITING_FOR_APPROVAL") && (
                      <button
                        type="button"
                        onClick={() => void onCancelExecution(ex.id)}
                        className="rounded border border-destructive/40 px-2 py-0.5 text-destructive hover:bg-destructive/10"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
