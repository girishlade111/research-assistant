"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { GitBranch } from "lucide-react";
import { Sidebar } from "@/components/layout/sidebar";
import { SearchInput } from "@/components/search/search-input";
import { ChatHeader } from "@/components/chat/chat-header";
import { ChatMessageBubble } from "@/components/chat/chat-message-bubble";
import { ChatComposer } from "@/components/chat/chat-composer";
import { OperatorAuthDialog } from "@/components/auth/operator-auth-dialog";
import { SettingsDialog } from "@/components/settings/settings-dialog";
import { PromptLibraryDialog } from "@/components/prompts/prompt-library-dialog";
import { ResearchPresetBar } from "@/components/research/research-preset-bar";
import { ResearchPlanEditor } from "@/components/research/research-plan-editor";
import { ResearchWorkspaceDrawer } from "@/components/research/research-workspace-drawer";
import { WorkspaceProjectSidebar } from "@/components/projects/workspace-project-sidebar";
import {
  CreateProjectDialog,
  WorkspaceManagerDialog,
  ImportProjectDialog,
} from "@/components/projects/project-dialogs";
import { ProjectContextBar } from "@/components/projects/project-context-bar";
import { ProjectDashboardDrawer } from "@/components/projects/project-dashboard-drawer";
import { KnowledgeDrawer } from "@/components/knowledge/knowledge-drawer";
import { KnowledgeContextBar } from "@/components/knowledge/knowledge-context-bar";
import { MemoryManagerDialog } from "@/components/memory/memory-manager-dialog";
import { AgentContextBar } from "@/components/agents/agent-context-bar";
import { AgentsStudioDrawer } from "@/components/agents/agents-studio-drawer";
import { IntegrationContextBar } from "@/components/integrations/integration-context-bar";
import { IntegrationsHubDrawer } from "@/components/integrations/integrations-hub-drawer";
import { ArtifactStudioDrawer } from "@/components/artifacts/artifact-studio-drawer";
import { AutomationsDrawer } from "@/components/automations/automations-drawer";
import { useMobile } from "@/hooks/use-mobile";
import { useAppSettings } from "@/hooks/use-app-settings";
import { useAiPlatform } from "@/hooks/use-ai-platform";
import { useChatSession } from "@/hooks/use-chat-session";
import { useResearchWorkspace } from "@/hooks/use-research-workspace";
import { useProjects } from "@/hooks/use-projects";
import { useKnowledgeBases } from "@/hooks/use-knowledge";
import { useMemory } from "@/hooks/use-memory";
import { useAgentsPlatform } from "@/hooks/use-agents";
import { useIntegrationsPlatform } from "@/hooks/use-integrations";
import { useProductivity } from "@/hooks/use-productivity";
import type { ParsedFile } from "@/lib/engine/file-parser";
import type { WorkflowMode } from "@/lib/engine/types";

const STARTER_PROMPTS: { label: string; prompt: string; mode: WorkflowMode }[] = [
  {
    label: "Research AI agent patterns",
    prompt: "Compare single-agent step-by-step execution vs multi-agent orchestration for reliability and latency",
    mode: "research",
  },
  {
    label: "Explain technical architecture",
    prompt: "Explain how Server-Sent Events (SSE) streaming works in Next.js App Router",
    mode: "chat",
  },
  {
    label: "Draft a research plan",
    prompt: "Help me plan a research report on edge computing trends in 2026",
    mode: "planning",
  },
];

export default function HomePage() {
  const isMobile = useMobile();
  const {
    settings,
    providerMetadata,
    capabilities,
    capabilityRegistry,
    authRequired,
    setAuthRequired,
    saving,
    settingsError,
    saveSettings,
    refreshSettingsAndCapabilities,
  } = useAppSettings();

  // Stable identity: passing an inline () => setAuthRequired(true) to every
  // hook below created a new function on each render, which retriggered
  // loadMemories / refreshAll / refreshConversations effects in an infinite
  // "Maximum update depth exceeded" loop.
  const handleAuthRequired = useCallback(() => setAuthRequired(true), []);

  const platform = useAiPlatform({ settings, saveSettings });
  const chat = useChatSession({
    settings,
    onAuthRequired: handleAuthRequired,
  });
  const workspace = useResearchWorkspace({
    settings,
    onAuthRequired: handleAuthRequired,
  });
  const proj = useProjects({
    onAuthRequired: handleAuthRequired,
  });
  const knowledge = useKnowledgeBases({
    projectId: proj.activeProjectId,
    workspaceId: proj.activeWorkspaceId,
    onAuthRequired: handleAuthRequired,
  });
  const memory = useMemory({
    projectId: proj.activeProjectId,
    workspaceId: proj.activeWorkspaceId,
    conversationId: chat.activeConversationId,
    onAuthRequired: handleAuthRequired,
  });
  const agentsPlatform = useAgentsPlatform({
    projectId: proj.activeProjectId,
    workspaceId: proj.activeWorkspaceId,
    onAuthRequired: handleAuthRequired,
  });
  const integrationsPlatform = useIntegrationsPlatform({
    projectId: proj.activeProjectId,
    workspaceId: proj.activeWorkspaceId,
    onAuthRequired: handleAuthRequired,
  });
  const productivity = useProductivity({
    projectId: proj.activeProjectId,
    workspaceId: proj.activeWorkspaceId,
    onAuthRequired: handleAuthRequired,
  });
  const [pendingPlanFiles, setPendingPlanFiles] = useState<ParsedFile[]>([]);
  const [studioOpen, setStudioOpen] = useState(false);
  const [automationsOpen, setAutomationsOpen] = useState(false);

  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const sidebarOpen = sidebarOverride ?? !isMobile;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [wsManagerOpen, setWsManagerOpen] = useState(false);
  const [importProjectOpen, setImportProjectOpen] = useState(false);
  const [projectDashboardOpen, setProjectDashboardOpen] = useState(false);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(false);
  const [integrationsOpen, setIntegrationsOpen] = useState(false);

  const prevActiveProjectRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (prevActiveProjectRef.current === undefined) {
      prevActiveProjectRef.current = proj.activeProjectId;
      return;
    }
    if (prevActiveProjectRef.current !== proj.activeProjectId) {
      prevActiveProjectRef.current = proj.activeProjectId;
      void chat.refreshConversations({ projectId: proj.activeProjectId });
    }
  }, [proj.activeProjectId, chat]);

  const scrollAnchorRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const handleScroll = () => {
      isNearBottomRef.current =
        container.scrollHeight - container.scrollTop - container.clientHeight < 140;
    };
    container.addEventListener("scroll", handleScroll, { passive: true });
    return () => container.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    if (isNearBottomRef.current && scrollAnchorRef.current) {
      scrollAnchorRef.current.scrollIntoView({
        behavior: settings.accessibility.reduceMotion ? "auto" : "smooth",
      });
    }
  }, [chat.messages, settings.accessibility.reduceMotion]);

  const lastMessage = chat.messages[chat.messages.length - 1];
  const isAnyLoading = Boolean(
    lastMessage?.role === "assistant" &&
      (lastMessage.isLoading || lastMessage.isStreaming)
  );
  const showHero = chat.messages.length === 0 && !isAnyLoading;

  const projectScopeOptions = {
    ...(proj.activeProjectId
      ? {
          workspaceId: proj.activeWorkspaceId ?? undefined,
          projectId: proj.activeProjectId,
          selectedAttachmentIds: proj.selection.selectedAttachmentIds,
          selectedNoteIds: proj.selection.selectedNoteIds,
          selectedSourceIds: proj.selection.selectedSourceIds,
          selectedResearchIds: proj.selection.selectedResearchIds,
        }
      : {}),
    ...(knowledge.contextSelection.selectedKbIds.length > 0
      ? {
          knowledgeBaseIds: knowledge.contextSelection.selectedKbIds,
          selectedDocumentIds: knowledge.contextSelection.selectedDocumentIds,
          retrievalStrategy: knowledge.contextSelection.retrievalStrategy,
          ragMode: (knowledge.contextSelection.knowledgeOnlyMode
            ? "knowledge_only"
            : proj.activeProjectId
              ? "project_knowledge"
              : "hybrid_chat") as "knowledge_only" | "project_knowledge" | "hybrid_chat",
        }
      : {}),
    useMemory: memory.preferences.memoryEnabled,
    ...(agentsPlatform.activeAgentId ? { agentId: agentsPlatform.activeAgentId } : {}),
    ...(agentsPlatform.selectedSkillIds.length > 0
      ? { skillIds: agentsPlatform.selectedSkillIds }
      : {}),
    ...(integrationsPlatform.selectedExternalResources.length > 0
      ? {
          externalResources: integrationsPlatform.selectedExternalResources,
          externalPrivacyAcknowledged: integrationsPlatform.privacyAcknowledged,
        }
      : {}),
    ...(integrationsPlatform.selectedMcpToolIds.length > 0
      ? { mcpToolIds: integrationsPlatform.selectedMcpToolIds }
      : {}),
  };

  const handleUploadProjectFile = async (file: File) => {
    if (!proj.activeProjectId) return;
    const form = new FormData();
    form.append("file", file);
    const upRes = await fetch("/api/attachments", {
      method: "POST",
      body: form,
    });
    if (!upRes.ok) return;
    const upData = (await upRes.json()) as {
      attachment?: { id: string; fileName?: string };
      id?: string;
    };
    const attachmentId = upData.attachment?.id ?? upData.id;
    if (!attachmentId) return;
    await proj.mutateResource(`/api/projects/${proj.activeProjectId}/files`, "POST", {
      attachmentId,
      displayName: file.name,
    });
  };

  const handleSubmit = (files: ParsedFile[] = []) => {
    if (isAnyLoading) return;
    if (chat.workflowMode === "research" && workspace.planReviewFirst) {
      setPendingPlanFiles(files);
      void workspace.startIntakeAndPlan(chat.query, {
        conversationId: chat.activeConversationId ?? undefined,
        workspaceId: proj.activeWorkspaceId ?? undefined,
        projectId: proj.activeProjectId ?? undefined,
        attachmentIds: files
          .map((f) => f.attachmentId)
          .filter((id): id is string => Boolean(id)),
      });
      return;
    }
    void chat.submitQuery(chat.query, files, undefined, undefined, {
      preset: workspace.selectedPreset,
      configOverrides: workspace.configOverrides,
      ...projectScopeOptions,
    });
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOverride(false)}
        isMobile={isMobile}
        onNewThread={chat.handleNewThread}
        workspaceSection={
          <WorkspaceProjectSidebar
            workspaces={proj.workspaces}
            activeWorkspace={proj.activeWorkspace}
            projects={proj.projects}
            archivedProjects={proj.archivedProjects}
            activeProjectId={proj.activeProjectId}
            onSelectWorkspace={(wsId) => void proj.selectWorkspace(wsId)}
            onSelectProject={(pId) => void proj.selectProject(pId)}
            onOpenProjectDashboard={(pId) => {
              void proj.selectProject(pId);
              setProjectDashboardOpen(true);
            }}
            onOpenCreateProject={() => setCreateProjectOpen(true)}
            onOpenWorkspaceManager={() => setWsManagerOpen(true)}
            onOpenImportProject={() => setImportProjectOpen(true)}
          />
        }
        conversations={chat.conversations}
        archivedConversations={chat.archivedConversations}
        activeConversationId={chat.activeConversationId}
        onSelectConversation={chat.handleSelectConversation}
        onRenameConversation={chat.renameConversation}
        onArchiveConversation={chat.archiveConversation}
        onRestoreConversation={chat.restoreConversation}
        onDuplicateConversation={chat.duplicateConversation}
        onExportConversation={chat.exportConversation}
        onDeleteConversation={chat.deleteConversation}
        history={chat.legacyHistory}
        onSelectHistory={chat.handleSelectLegacyHistory}
        onClearHistory={chat.handleClearLegacyHistory}
        onDeleteHistoryItem={chat.deleteLegacyHistoryItem}
        activeQuery={
          chat.messages.findLast?.((m) => m.role === "user")?.query ?? null
        }
      />

      <main className="relative flex flex-1 flex-col min-w-0 h-full">
        <ChatHeader
          sidebarOpen={sidebarOpen}
          onOpenSidebar={() => setSidebarOverride(true)}
          onNewThread={chat.handleNewThread}
          selectedModel={chat.selectedModel}
          onSelectModel={chat.handleSelectModel}
          routingStrategy={chat.routingStrategy}
          onSelectRoutingStrategy={chat.handleSelectRoutingStrategy}
          models={platform.models}
          favoriteModels={settings.favoriteModels}
          recentModels={settings.recentModels}
          onToggleFavoriteModel={platform.toggleFavoriteModel}
          onRefreshModels={() => void platform.refreshModels()}
          refreshingModels={platform.refreshingModels}
          resolvedModelNotice={chat.fallbackNotice}
          onOpenPrompts={() => setPromptsOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenKnowledge={() => setKnowledgeOpen(true)}
          onOpenMemory={() => setMemoryOpen(true)}
          onOpenAgents={() => setAgentsOpen(true)}
          onOpenIntegrations={() => setIntegrationsOpen(true)}
          onOpenStudio={() => setStudioOpen(true)}
          onOpenAutomations={() => setAutomationsOpen(true)}
          notifications={productivity.notifications}
          unreadNotificationCount={productivity.unreadCount}
          onActNotification={(action, id) => void productivity.actNotification(action, id)}
        />

        {chat.branches.length > 1 && !showHero && (
          <div className="flex items-center justify-center gap-1.5 border-b border-border/50 px-4 py-1.5 text-xs text-muted-foreground">
            <GitBranch className="h-3.5 w-3.5" />
            <span>Branches:</span>
            {chat.branches.map((br, idx) => (
              <button
                key={br.branchId}
                type="button"
                onClick={() => void chat.handleSwitchBranch(br.branchId)}
                className={`rounded-md px-2 py-0.5 text-[11px] ${
                  br.isActive
                    ? "bg-white/15 font-medium text-foreground"
                    : "hover:bg-white/10"
                }`}
              >
                Branch {idx + 1} ({br.messageCount})
              </button>
            ))}
          </div>
        )}

        {showHero ? (
          <div className="flex flex-1 flex-col items-center justify-center px-4 pb-16">
            <div className="w-full max-w-2xl">
              <h1 className="mb-7 text-center text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
                What can I help with?
              </h1>

              {proj.activeProject && (
                <ProjectContextBar
                  workspace={proj.activeWorkspace}
                  project={proj.activeProject}
                  effectiveSettings={proj.effectiveSettings}
                  files={proj.files}
                  notes={proj.notes}
                  savedSources={proj.savedSources}
                  selection={proj.selection}
                  onToggleSelection={proj.toggleSelectionItem}
                  onOpenDashboard={() => setProjectDashboardOpen(true)}
                  onExitProject={() => void proj.selectProject(null)}
                />
              )}

              <KnowledgeContextBar
                knowledgeBases={knowledge.knowledgeBases}
                selection={knowledge.contextSelection}
                onToggleKb={knowledge.toggleSelectedKb}
                onChangeStrategy={(s) =>
                  knowledge.setContextSelection((prev) => ({ ...prev, retrievalStrategy: s }))
                }
                onToggleKnowledgeOnly={() =>
                  knowledge.setContextSelection((prev) => ({
                    ...prev,
                    knowledgeOnlyMode: !prev.knowledgeOnlyMode,
                  }))
                }
                onOpenKnowledgeDrawer={() => setKnowledgeOpen(true)}
                onOpenMemoryDialog={() => setMemoryOpen(true)}
                onPickSuggestedQuestion={(q) => chat.setQuery(q)}
              />

              <IntegrationContextBar
                connectedCount={integrationsPlatform.connectors.filter((c) => c.status === "CONNECTED").length}
                mcpConnectedCount={integrationsPlatform.mcpServers.filter((s) => s.status === "CONNECTED").length}
                installedPluginCount={integrationsPlatform.installedPlugins.filter((p) => p.enabled).length}
                pendingApprovalCount={integrationsPlatform.pendingApprovals.length}
                selectedResources={integrationsPlatform.selectedExternalResources}
                selectedMcpToolIds={integrationsPlatform.selectedMcpToolIds}
                privacyAcknowledged={integrationsPlatform.privacyAcknowledged}
                onTogglePrivacyAck={() => integrationsPlatform.setPrivacyAcknowledged((v) => !v)}
                onRemoveResource={integrationsPlatform.toggleExternalResource}
                onRemoveMcpTool={integrationsPlatform.toggleMcpToolId}
                onOpenIntegrations={() => setIntegrationsOpen(true)}
              />

              {chat.workflowMode === "research" && (
                <ResearchPresetBar
                  selectedPreset={workspace.selectedPreset}
                  onSelectPreset={workspace.setSelectedPreset}
                  config={workspace.effectiveConfig}
                  onChangeOverrides={(patch) =>
                    workspace.setConfigOverrides((prev) => ({ ...prev, ...patch }))
                  }
                  planReviewFirst={workspace.planReviewFirst}
                  onTogglePlanReviewFirst={() => workspace.setPlanReviewFirst((v) => !v)}
                />
              )}

              <SearchInput
                value={chat.query}
                onChange={chat.setQuery}
                onSubmit={handleSubmit}
                onStop={chat.handleStop}
                isLoading={isAnyLoading}
                workflowMode={chat.workflowMode}
                onWorkflowModeChange={chat.handleWorkflowModeChange}
                webSearchEnabled={chat.webSearchEnabled}
                onToggleWebSearch={chat.handleToggleWebSearch}
                onOpenPrompts={() => setPromptsOpen(true)}
              />

              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {STARTER_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => {
                      chat.handleWorkflowModeChange(item.mode);
                      void chat.submitQuery(
                        item.prompt,
                        [],
                        item.mode,
                        undefined,
                        projectScopeOptions
                      );
                    }}
                    className="rounded-full border border-border bg-[#262626] px-3.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-[#2f2f2f] hover:text-foreground"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          <>
            <div
              ref={scrollContainerRef}
              className="flex-1 overflow-y-auto px-4 pb-6"
            >
              <div className="mx-auto w-full max-w-3xl pb-6">
                {chat.messages.map((msg, index) => (
                  <ChatMessageBubble
                    key={msg.id}
                    message={msg}
                    canRegenerate={index === chat.messages.length - 1}
                    compactDensity={settings.ui.compactDensity}
                    onExport={chat.handleExport}
                    onToggleSteps={chat.toggleSteps}
                    onRegenerate={chat.handleRegenerate}
                    onEditUserMessage={chat.handleEditMessage}
                    onResumeRun={chat.handleResumeRun}
                    onInspectWorkspace={(rid) => void workspace.openWorkspace(rid)}
                  />
                ))}
                <div ref={scrollAnchorRef} />
              </div>
            </div>

            {proj.activeProject && (
              <div className="mx-auto w-full max-w-3xl px-4">
                <ProjectContextBar
                  workspace={proj.activeWorkspace}
                  project={proj.activeProject}
                  effectiveSettings={proj.effectiveSettings}
                  files={proj.files}
                  notes={proj.notes}
                  savedSources={proj.savedSources}
                  selection={proj.selection}
                  onToggleSelection={proj.toggleSelectionItem}
                  onOpenDashboard={() => setProjectDashboardOpen(true)}
                  onExitProject={() => void proj.selectProject(null)}
                />
              </div>
            )}

            <div className="mx-auto w-full max-w-3xl px-4">
              <AgentContextBar
                agents={agentsPlatform.agents}
                activeAgent={agentsPlatform.activeAgent}
                skills={agentsPlatform.skills}
                selectedSkillIds={agentsPlatform.selectedSkillIds}
                tools={agentsPlatform.tools}
                pendingApprovals={agentsPlatform.pendingApprovals}
                onSelectAgent={agentsPlatform.setActiveAgentId}
                onRemoveSkill={agentsPlatform.toggleSkillSelection}
                onResolveApproval={(id, dec) => void agentsPlatform.resolveApproval(id, dec)}
                onOpenStudio={() => setAgentsOpen(true)}
              />
            </div>

            <div className="mx-auto w-full max-w-3xl px-4">
              <KnowledgeContextBar
                knowledgeBases={knowledge.knowledgeBases}
                selection={knowledge.contextSelection}
                onToggleKb={knowledge.toggleSelectedKb}
                onChangeStrategy={(s) =>
                  knowledge.setContextSelection((prev) => ({ ...prev, retrievalStrategy: s }))
                }
                onToggleKnowledgeOnly={() =>
                  knowledge.setContextSelection((prev) => ({
                    ...prev,
                    knowledgeOnlyMode: !prev.knowledgeOnlyMode,
                  }))
                }
                onOpenKnowledgeDrawer={() => setKnowledgeOpen(true)}
                onOpenMemoryDialog={() => setMemoryOpen(true)}
              />
            </div>

            <div className="mx-auto w-full max-w-3xl px-4">
              <IntegrationContextBar
                connectedCount={integrationsPlatform.connectors.filter((c) => c.status === "CONNECTED").length}
                mcpConnectedCount={integrationsPlatform.mcpServers.filter((s) => s.status === "CONNECTED").length}
                installedPluginCount={integrationsPlatform.installedPlugins.filter((p) => p.enabled).length}
                pendingApprovalCount={integrationsPlatform.pendingApprovals.length}
                selectedResources={integrationsPlatform.selectedExternalResources}
                selectedMcpToolIds={integrationsPlatform.selectedMcpToolIds}
                privacyAcknowledged={integrationsPlatform.privacyAcknowledged}
                onTogglePrivacyAck={() => integrationsPlatform.setPrivacyAcknowledged((v) => !v)}
                onRemoveResource={integrationsPlatform.toggleExternalResource}
                onRemoveMcpTool={integrationsPlatform.toggleMcpToolId}
                onOpenIntegrations={() => setIntegrationsOpen(true)}
              />
            </div>

            {chat.workflowMode === "research" && (
              <div className="mx-auto w-full max-w-3xl px-4">
                <ResearchPresetBar
                  selectedPreset={workspace.selectedPreset}
                  onSelectPreset={workspace.setSelectedPreset}
                  config={workspace.effectiveConfig}
                  onChangeOverrides={(patch) =>
                    workspace.setConfigOverrides((prev) => ({ ...prev, ...patch }))
                  }
                  planReviewFirst={workspace.planReviewFirst}
                  onTogglePlanReviewFirst={() => workspace.setPlanReviewFirst((v) => !v)}
                />
              </div>
            )}

            <ChatComposer
              query={chat.query}
              onQueryChange={chat.setQuery}
              onSubmit={handleSubmit}
              onStop={chat.handleStop}
              isLoading={isAnyLoading}
              workflowMode={chat.workflowMode}
              onWorkflowModeChange={chat.handleWorkflowModeChange}
              webSearchEnabled={chat.webSearchEnabled}
              onToggleWebSearch={chat.handleToggleWebSearch}
              onOpenPrompts={() => setPromptsOpen(true)}
              capabilities={capabilities}
            />
          </>
        )}
      </main>

      <OperatorAuthDialog
        open={authRequired}
        onOpenChange={setAuthRequired}
        onAuthenticated={() => {
          void refreshSettingsAndCapabilities();
          void platform.loadProvidersAndModels();
          void platform.loadPrompts();
          void chat.refreshConversations({ projectId: proj.activeProjectId });
          if (proj.activeWorkspaceId) {
            void proj.selectWorkspace(proj.activeWorkspaceId);
          }
        }}
      />

      <PromptLibraryDialog
        open={promptsOpen}
        onOpenChange={setPromptsOpen}
        prompts={platform.prompts}
        onInsertPrompt={(text) => chat.setQuery(text)}
        onCreatePrompt={platform.createPrompt}
        onUpdatePrompt={platform.updatePrompt}
        onDeletePrompt={platform.deletePrompt}
      />

      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settings={settings}
        providerMetadata={providerMetadata}
        capabilityRegistry={capabilityRegistry}
        saving={saving}
        error={settingsError}
        onSave={saveSettings}
        providers={platform.providers}
        descriptors={platform.descriptors}
        byokEncryptionConfigured={platform.byokEncryptionConfigured}
        onUpsertProvider={platform.upsertProvider}
        onDeleteProvider={platform.deleteProvider}
        onTestProvider={platform.testProviderConnection}
        onRefreshModels={platform.refreshModels}
        usageSummary={platform.usageSummary}
        onLoadUsage={() => void platform.loadUsage(chat.activeConversationId ?? undefined)}
        activeConversationTitle={chat.activeConversation?.title}
        conversationSystemInstruction={chat.activeConversation?.systemInstruction}
        onSaveConversationInstruction={
          chat.activeConversation
            ? async (instruction) => {
                await chat.updateConversationSettings(chat.activeConversation!.id, {
                  systemInstruction: instruction,
                });
              }
            : undefined
        }
      />
      <ResearchPlanEditor
        open={workspace.planModalOpen}
        onOpenChange={workspace.setPlanModalOpen}
        assessment={workspace.intakeAssessment}
        draft={workspace.activePlanDraft}
        busy={workspace.planBusy}
        error={workspace.planError}
        onAnswerClarifications={async (answers, skip) => {
          const question = workspace.lastIntakeRequest?.question || chat.query;
          await workspace.startIntakeAndPlan(question, {
            conversationId: chat.activeConversationId ?? undefined,
            workspaceId: proj.activeWorkspaceId ?? undefined,
            projectId: proj.activeProjectId ?? undefined,
            clarificationAnswers: answers,
            skippedClarification: skip,
          });
        }}
        onUpdateDraft={workspace.updatePlanDraft}
        onApproveAndRun={async (planId) => {
          const approved = await workspace.approvePlanDraft(planId, { startExecution: false });
          if (!approved) return;
          workspace.setPlanModalOpen(false);
          const filesToRun = pendingPlanFiles;
          setPendingPlanFiles([]);
          void chat.submitQuery(
            approved.draft.intake.question,
            filesToRun,
            "research",
            undefined,
            {
              preset: approved.draft.plan.config.preset,
              planDraftId: approved.draft.id,
              configOverrides: approved.draft.plan.config,
              ...projectScopeOptions,
            }
          );
        }}
      />

      <ResearchWorkspaceDrawer
        open={workspace.workspaceOpen}
        onOpenChange={workspace.setWorkspaceOpen}
        snapshot={workspace.workspaceSnapshot}
        busy={workspace.workspaceBusy}
        error={workspace.workspaceError}
        onPauseRun={workspace.pauseRun}
        onRetryOrResumeRun={workspace.retryOrResumeRun}
        onSaveAnnotation={workspace.saveAnnotation}
        onAddManualSource={workspace.addManualSource}
        onSaveReportVersion={workspace.saveReportVersion}
        onRunFollowUp={workspace.runFollowUp}
        getExportUrl={workspace.exportUrl}
      />

      <ProjectDashboardDrawer
        open={projectDashboardOpen}
        onOpenChange={setProjectDashboardOpen}
        project={proj.activeProject}
        stats={proj.activeProjectStats}
        effectiveSettings={proj.effectiveSettings}
        folders={proj.folders}
        files={proj.files}
        notes={proj.notes}
        savedSources={proj.savedSources}
        collections={proj.collections}
        collectionItems={proj.collectionItems}
        activity={proj.activity}
        conversations={chat.conversations}
        selection={proj.selection}
        busy={proj.busy}
        error={proj.error}
        onToggleSelection={proj.toggleSelectionItem}
        onSelectConversation={(conv) => {
          void chat.handleSelectConversation(conv);
          setProjectDashboardOpen(false);
        }}
        onStartNewProjectChat={() => {
          chat.handleWorkflowModeChange("chat");
          chat.handleNewThread();
          setProjectDashboardOpen(false);
        }}
        onStartNewProjectResearch={() => {
          chat.handleWorkflowModeChange("research");
          chat.handleNewThread();
          setProjectDashboardOpen(false);
        }}
        onUpdateProject={proj.updateProject}
        onDuplicateProject={(projectId) => proj.duplicateProject(projectId)}
        onDeleteProject={proj.deleteProject}
        onMutateResource={proj.mutateResource}
        onLoadCollectionItems={proj.loadCollectionItems}
        onSearchProject={proj.searchProjectScope}
        onUploadProjectFile={handleUploadProjectFile}
      />

      <CreateProjectDialog
        open={createProjectOpen}
        onOpenChange={setCreateProjectOpen}
        templates={proj.templates}
        workspaces={proj.workspaces}
        activeWorkspaceId={proj.activeWorkspaceId}
        busy={proj.busy}
        error={proj.error}
        onCreate={proj.createProject}
      />

      <WorkspaceManagerDialog
        open={wsManagerOpen}
        onOpenChange={setWsManagerOpen}
        workspaces={proj.workspaces}
        activeWorkspace={proj.activeWorkspace}
        busy={proj.busy}
        error={proj.error}
        onCreateWorkspace={proj.createWorkspace}
        onUpdateWorkspace={proj.updateWorkspace}
        onDeleteWorkspace={proj.deleteWorkspace}
        onSelectWorkspace={(wsId) => void proj.selectWorkspace(wsId)}
      />

      <ImportProjectDialog
        open={importProjectOpen}
        onOpenChange={setImportProjectOpen}
        busy={proj.busy}
        error={proj.error}
        onImport={proj.importProjectBundle}
      />

      <KnowledgeDrawer
        open={knowledgeOpen}
        onOpenChange={setKnowledgeOpen}
        knowledgeBases={knowledge.knowledgeBases}
        embeddingModels={knowledge.embeddingModels}
        activeKb={knowledge.activeKbDetail}
        stats={knowledge.stats}
        documents={knowledge.documents}
        activity={knowledge.activity}
        searchHits={knowledge.searchHits}
        lastTrace={knowledge.lastTrace}
        contextSelection={knowledge.contextSelection}
        projectId={proj.activeProjectId}
        workspaceId={proj.activeWorkspaceId}
        projectNotes={proj.notes}
        projectSources={proj.savedSources}
        busy={knowledge.busy}
        error={knowledge.error}
        onSelectKb={(kbId) => void knowledge.loadKbDetail(kbId)}
        onToggleKbInContext={knowledge.toggleSelectedKb}
        onCreateKb={knowledge.createKnowledgeBase}
        onUpdateKb={knowledge.updateKnowledgeBase}
        onDeleteKb={knowledge.deleteKnowledgeBase}
        onUploadFile={knowledge.uploadFileToKb}
        onIngestSource={knowledge.ingestSourceToKb}
        onMutateDocument={knowledge.mutateDocument}
        onFetchChunks={knowledge.fetchDocumentChunks}
        onSearch={knowledge.runSearch}
        onAnalyze={knowledge.runAnalysis}
      />

      <MemoryManagerDialog
        open={memoryOpen}
        onOpenChange={setMemoryOpen}
        memories={memory.memories}
        preferences={memory.preferences}
        summary={memory.summary}
        activeProjectId={proj.activeProjectId}
        activeConversationId={chat.activeConversationId}
        busy={memory.busy}
        error={memory.error}
        onUpdatePreferences={memory.updatePreferences}
        onCreateMemory={memory.createMemory}
        onUpdateMemory={memory.updateMemory}
        onDeleteMemory={memory.deleteMemory}
        onReviewSuggestion={memory.reviewSuggestion}
        onClearScope={memory.clearScope}
        onSearchMemories={memory.loadMemories}
        onGenerateSummary={() => memory.generateConversationSummary()}
      />

      <AgentsStudioDrawer
        open={agentsOpen}
        onClose={() => setAgentsOpen(false)}
        agents={agentsPlatform.agents}
        activeAgentId={agentsPlatform.activeAgentId}
        skills={agentsPlatform.skills}
        selectedSkillIds={agentsPlatform.selectedSkillIds}
        tools={agentsPlatform.tools}
        workflows={agentsPlatform.workflows}
        executions={agentsPlatform.executions}
        pendingApprovals={agentsPlatform.pendingApprovals}
        loading={agentsPlatform.loading}
        error={agentsPlatform.error}
        onSelectAgent={agentsPlatform.setActiveAgentId}
        onToggleSkill={agentsPlatform.toggleSkillSelection}
        onCreateAgent={agentsPlatform.createAgent}
        onUpdateAgent={agentsPlatform.updateAgent}
        onCloneAgent={agentsPlatform.cloneAgent}
        onDeleteAgent={agentsPlatform.deleteAgent}
        onGetAgentDetails={agentsPlatform.getAgentDetails}
        onRestoreAgentVersion={agentsPlatform.restoreAgentVersion}
        onCreateSkill={agentsPlatform.createSkill}
        onImportSkill={agentsPlatform.importSkillPackage}
        onExecuteAgent={agentsPlatform.executeAgent}
        onExecuteWorkflow={agentsPlatform.executeWorkflow}
        onResolveApproval={agentsPlatform.resolveApproval}
        onCancelExecution={agentsPlatform.cancelExecution}
      />

      <IntegrationsHubDrawer
        open={integrationsOpen}
        onClose={() => setIntegrationsOpen(false)}
        pluginCatalog={integrationsPlatform.pluginCatalog}
        installedPlugins={integrationsPlatform.installedPlugins}
        mcpServers={integrationsPlatform.mcpServers}
        mcpTools={integrationsPlatform.mcpTools}
        connectorCatalog={integrationsPlatform.connectorCatalog}
        connectors={integrationsPlatform.connectors}
        activity={integrationsPlatform.activity}
        pendingApprovals={integrationsPlatform.pendingApprovals}
        knowledgeBases={knowledge.knowledgeBases}
        selectedResources={integrationsPlatform.selectedExternalResources}
        selectedMcpToolIds={integrationsPlatform.selectedMcpToolIds}
        loading={integrationsPlatform.loading}
        error={integrationsPlatform.error}
        onRefresh={integrationsPlatform.refreshAll}
        onInstallPlugin={integrationsPlatform.installPlugin}
        onCreateCustomPlugin={integrationsPlatform.createCustomPlugin}
        onTogglePlugin={integrationsPlatform.togglePlugin}
        onRemovePlugin={integrationsPlatform.removePlugin}
        onCreateMcpServer={integrationsPlatform.createMcpServer}
        onMcpAction={integrationsPlatform.mcpAction}
        onDeleteMcpServer={integrationsPlatform.deleteMcpServer}
        onCreateConnector={integrationsPlatform.createConnector}
        onConnectorAction={integrationsPlatform.connectorAction}
        onInitiateOAuth={integrationsPlatform.initiateOAuth}
        onBrowseResources={integrationsPlatform.browseConnectorResources}
        onImportToKb={integrationsPlatform.importConnectorToKb}
        onToggleResourceInChat={integrationsPlatform.toggleExternalResource}
        onToggleMcpToolInChat={integrationsPlatform.toggleMcpToolId}
        onDecideApproval={integrationsPlatform.decideToolApproval}
      />

      <ArtifactStudioDrawer
        open={studioOpen}
        onClose={() => setStudioOpen(false)}
        artifacts={productivity.artifacts}
        templates={productivity.templates}
        activeArtifact={productivity.activeArtifact}
        activeVersions={productivity.activeVersions}
        htmlPreviewDoc={productivity.htmlPreviewDoc}
        loading={productivity.loading}
        error={productivity.error}
        onRefresh={productivity.loadArtifacts}
        onOpenArtifact={productivity.openArtifactDetail}
        onCreateArtifact={productivity.createArtifact}
        onGenerateArtifact={productivity.generateArtifact}
        onUpdateArtifact={productivity.updateArtifact}
        onDeleteArtifact={productivity.deleteArtifact}
        onAnalyzeData={productivity.analyzeData}
        onGenerateChart={productivity.generateChart}
      />

      <AutomationsDrawer
        open={automationsOpen}
        onClose={() => setAutomationsOpen(false)}
        automations={productivity.automations}
        recentRuns={productivity.automationRuns}
        notifPreferences={productivity.notifPreferences}
        error={productivity.error}
        onCreateAutomation={productivity.createAutomation}
        onMutateAutomation={productivity.mutateAutomation}
        onDeleteAutomation={productivity.deleteAutomation}
        onUpdateNotifPreferences={productivity.updateNotifPreferences}
      />
    </div>
  );
}
