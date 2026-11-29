"use client";

import { useState, useRef, useEffect } from "react";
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
import { useMobile } from "@/hooks/use-mobile";
import { useAppSettings } from "@/hooks/use-app-settings";
import { useAiPlatform } from "@/hooks/use-ai-platform";
import { useChatSession } from "@/hooks/use-chat-session";
import { useResearchWorkspace } from "@/hooks/use-research-workspace";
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

  const platform = useAiPlatform({ settings, saveSettings });
  const chat = useChatSession({
    settings,
    onAuthRequired: () => setAuthRequired(true),
  });
  const workspace = useResearchWorkspace({
    settings,
    onAuthRequired: () => setAuthRequired(true),
  });
  const [pendingPlanFiles, setPendingPlanFiles] = useState<ParsedFile[]>([]);

  const [sidebarOverride, setSidebarOverride] = useState<boolean | null>(null);
  const sidebarOpen = sidebarOverride ?? !isMobile;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [promptsOpen, setPromptsOpen] = useState(false);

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

  const handleSubmit = (files: ParsedFile[] = []) => {
    if (isAnyLoading) return;
    if (chat.workflowMode === "research" && workspace.planReviewFirst) {
      setPendingPlanFiles(files);
      void workspace.startIntakeAndPlan(chat.query, {
        conversationId: chat.activeConversationId ?? undefined,
        attachmentIds: files
          .map((f) => f.attachmentId)
          .filter((id): id is string => Boolean(id)),
      });
      return;
    }
    void chat.submitQuery(chat.query, files, undefined, undefined, {
      preset: workspace.selectedPreset,
      configOverrides: workspace.configOverrides,
    });
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOverride(false)}
        isMobile={isMobile}
        onNewThread={chat.handleNewThread}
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
                      void chat.submitQuery(item.prompt, [], item.mode);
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
          void chat.refreshConversations();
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
    </div>
  );
}
