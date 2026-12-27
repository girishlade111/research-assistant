"use client";

import { useState } from "react";
import type {
  AppSettings,
  AppSettingsPatch,
  CapabilityRegistrySnapshot,
  GenerationPreferences,
  ProviderConfigView,
  ProviderDescriptor,
  SafeProviderMetadata,
  UsageSummary,
} from "@/lib/core/contracts";
import { DEFAULT_GENERATION_PREFERENCES } from "@/lib/core/validation";
import { ALL_MODELS } from "@/lib/engine/config";
import type { ProviderId, WorkflowMode } from "@/lib/engine/types";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ProvidersPanel } from "./providers-panel";

type SettingsTab = "general" | "providers" | "generation" | "usage" | "capabilities";

interface SettingsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: AppSettings;
  providerMetadata: SafeProviderMetadata | null;
  capabilityRegistry: CapabilityRegistrySnapshot | null;
  saving: boolean;
  error: string | null;
  onSave: (patch: AppSettingsPatch) => Promise<boolean>;
  providers: ProviderConfigView[];
  descriptors: Record<string, ProviderDescriptor>;
  byokEncryptionConfigured: boolean;
  onUpsertProvider: (payload: {
    providerId: ProviderId;
    baseUrl?: string;
    apiKey?: string;
    clearApiKey?: boolean;
    enabled?: boolean;
    isDefault?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDeleteProvider: (providerId: ProviderId) => Promise<boolean>;
  onTestProvider: (providerId: ProviderId) => Promise<{ ok: boolean; error?: string; count?: number }>;
  onRefreshModels: (providerId?: ProviderId) => Promise<void>;
  usageSummary: UsageSummary | null;
  onLoadUsage: () => void;
  activeConversationTitle?: string;
  conversationSystemInstruction?: string;
  onSaveConversationInstruction?: (instruction: string) => Promise<void>;
  initialTab?: SettingsTab;
  embedded?: boolean;
}

function SettingsDialogForm({
  settings,
  providerMetadata,
  capabilityRegistry,
  saving,
  error,
  onSave,
  providers,
  descriptors,
  byokEncryptionConfigured,
  onUpsertProvider,
  onDeleteProvider,
  onTestProvider,
  onRefreshModels,
  usageSummary,
  onLoadUsage,
  activeConversationTitle,
  conversationSystemInstruction,
  onSaveConversationInstruction,
  initialTab,
  onClose,
}: Omit<SettingsDialogProps, "open" | "onOpenChange" | "embedded"> & { onClose: () => void }) {
  const [tab, setTab] = useState<SettingsTab>(initialTab ?? "general");
  const [defaultModel, setDefaultModel] = useState(settings.defaultModel);
  const [defaultWorkflowMode, setDefaultWorkflowMode] = useState<WorkflowMode>(
    settings.defaultWorkflowMode
  );
  const [defaultWebSearchEnabled, setDefaultWebSearchEnabled] = useState(
    settings.defaultWebSearchEnabled
  );
  const [defaultPreset, setDefaultPreset] = useState(
    settings.research.defaultPreset ?? "standard"
  );
  const [defaultCitationStyle, setDefaultCitationStyle] = useState(
    settings.research.defaultCitationStyle ?? "numbered"
  );
  const [reduceMotion, setReduceMotion] = useState(settings.accessibility.reduceMotion);
  const [compactDensity, setCompactDensity] = useState(settings.ui.compactDensity);
  const [gen, setGen] = useState<GenerationPreferences>(settings.generation);
  const [convInstruction, setConvInstruction] = useState(conversationSystemInstruction ?? "");
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSave({
      defaultModel,
      defaultWorkflowMode,
      defaultWebSearchEnabled,
      generation: gen,
      research: {
        ...settings.research,
        defaultPreset,
        defaultCitationStyle,
      },
      accessibility: {
        ...settings.accessibility,
        reduceMotion,
      },
      ui: {
        ...settings.ui,
        compactDensity,
      },
    });
    if (onSaveConversationInstruction && activeConversationTitle) {
      await onSaveConversationInstruction(convInstruction);
    }
    if (ok) {
      setSavedNotice(true);
    }
  };

  return (
    <div className="space-y-4 text-sm">
      <div role="tablist" aria-label="Settings sections" className="flex flex-wrap gap-1 border-b border-border pb-2">
        {(
          [
            { id: "general", label: "General" },
            { id: "providers", label: "AI Providers" },
            { id: "generation", label: "Generation" },
            { id: "usage", label: "Usage & Cost" },
            { id: "capabilities", label: "Capabilities" },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            onClick={() => {
              setTab(item.id);
              if (item.id === "usage") onLoadUsage();
            }}
            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
              tab === item.id
                ? "bg-white/15 text-foreground"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "providers" ? (
        <ProvidersPanel
          providers={providers}
          descriptors={descriptors}
          byokEncryptionConfigured={byokEncryptionConfigured}
          onUpsert={onUpsertProvider}
          onDelete={onDeleteProvider}
          onTest={onTestProvider}
          onRefreshModels={onRefreshModels}
        />
      ) : tab === "usage" ? (
        <div className="space-y-3 text-xs">
          {!usageSummary ? (
            <p className="text-muted-foreground">Loading usage statistics...</p>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                <div className="rounded-xl border border-border bg-[#1a1a1a] p-2.5">
                  <p className="text-[11px] text-muted-foreground">Requests</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {usageSummary.totalRequests}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-[#1a1a1a] p-2.5">
                  <p className="text-[11px] text-muted-foreground">Total Tokens</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {usageSummary.totalTokens.toLocaleString()}
                  </p>
                </div>
                <div className="rounded-xl border border-border bg-[#1a1a1a] p-2.5">
                  <p className="text-[11px] text-muted-foreground">Known Cost (USD)</p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    ${(usageSummary.knownActualCostUsd + usageSummary.knownEstimatedCostUsd).toFixed(4)}
                  </p>
                  {usageSummary.unknownCostCount > 0 && (
                    <p className="text-[10px] text-amber-300">
                      +{usageSummary.unknownCostCount} call(s) with unknown cost
                    </p>
                  )}
                </div>
              </div>

              {usageSummary.byProvider.length > 0 && (
                <div className="rounded-xl border border-border bg-[#1a1a1a] p-2.5 space-y-1">
                  <p className="font-medium text-foreground">By Provider</p>
                  {usageSummary.byProvider.map((p) => (
                    <div key={p.providerId} className="flex justify-between text-muted-foreground">
                      <span>{p.providerId}</span>
                      <span>
                        {p.requests} reqs · {p.totalTokens.toLocaleString()} tokens
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      ) : tab === "capabilities" ? (
        <div className="space-y-2 text-xs max-h-[320px] overflow-y-auto pr-1">
          {capabilityRegistry ? (
            Object.values(capabilityRegistry.capabilities).map((cap) => (
              <div
                key={cap.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-border bg-[#1a1a1a] p-2.5"
              >
                <div>
                  <p className="font-medium text-foreground">{cap.name}</p>
                  {cap.reason && <p className="text-[11px] text-muted-foreground">{cap.reason}</p>}
                </div>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-foreground shrink-0">
                  {cap.status}
                </span>
              </div>
            ))
          ) : (
            <p className="text-muted-foreground">Capabilities unavailable.</p>
          )}
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-4">
          {tab === "general" ? (
            <>
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-foreground">Default Model</span>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: "auto", displayName: "ResAgent Auto" },
                    ...ALL_MODELS.filter((m) => m.provider === "openrouter").slice(0, 4),
                  ].map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setDefaultModel(item.id)}
                      aria-pressed={defaultModel === item.id}
                      className={`rounded-lg border px-2.5 py-1 text-xs transition-colors ${
                        defaultModel === item.id
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border bg-[#212121] text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {item.displayName}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-foreground">
                  Default Workflow Mode
                </span>
                <div className="flex gap-2">
                  {(["chat", "planning", "research"] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setDefaultWorkflowMode(mode)}
                      aria-pressed={defaultWorkflowMode === mode}
                      className={`rounded-lg border px-3 py-1.5 text-xs capitalize transition-colors ${
                        defaultWorkflowMode === mode
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border bg-[#212121] text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-foreground">
                  Default Deep Research Preset
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(["quick", "standard", "deep", "academic", "technical", "document", "comparative"] as const).map(
                    (presetId) => (
                      <button
                        key={presetId}
                        type="button"
                        onClick={() => setDefaultPreset(presetId)}
                        aria-pressed={defaultPreset === presetId}
                        className={`rounded-lg border px-2.5 py-1 text-xs capitalize transition-colors ${
                          defaultPreset === presetId
                            ? "border-white/40 bg-white/15 text-foreground"
                            : "border-border bg-[#212121] text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {presetId}
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-foreground">
                  Default Citation Style
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(["numbered", "apa", "mla", "chicago", "ieee"] as const).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => setDefaultCitationStyle(style)}
                      aria-pressed={defaultCitationStyle === style}
                      className={`rounded-lg border px-2.5 py-1 text-xs uppercase transition-colors ${
                        defaultCitationStyle === style
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border bg-[#212121] text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-foreground">
                  Global User Instructions
                </label>
                <textarea
                  value={gen.systemInstruction}
                  onChange={(e) => setGen((g) => ({ ...g, systemInstruction: e.target.value }))}
                  rows={2}
                  placeholder="Optional global instructions applied across conversations..."
                  className="w-full rounded-xl border border-border bg-[#1b1b1b] p-2 text-xs text-foreground"
                />
              </div>

              {activeConversationTitle && onSaveConversationInstruction && (
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-foreground">
                    Conversation Instructions ({activeConversationTitle})
                  </label>
                  <textarea
                    value={convInstruction}
                    onChange={(e) => setConvInstruction(e.target.value)}
                    rows={2}
                    placeholder="Instructions scoped only to this conversation..."
                    className="w-full rounded-xl border border-border bg-[#1b1b1b] p-2 text-xs text-foreground"
                  />
                </div>
              )}

              <div className="space-y-2 pt-1">
                <label className="flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer">
                  <span>Enable web search by default</span>
                  <input
                    type="checkbox"
                    checked={defaultWebSearchEnabled}
                    onChange={(e) => setDefaultWebSearchEnabled(e.target.checked)}
                    className="h-4 w-4 accent-white"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer">
                  <span>Prefer reduced motion</span>
                  <input
                    type="checkbox"
                    checked={reduceMotion}
                    onChange={(e) => setReduceMotion(e.target.checked)}
                    className="h-4 w-4 accent-white"
                  />
                </label>
                <label className="flex items-center justify-between gap-2 text-xs text-foreground cursor-pointer">
                  <span>Compact message spacing</span>
                  <input
                    type="checkbox"
                    checked={compactDensity}
                    onChange={(e) => setCompactDensity(e.target.checked)}
                    className="h-4 w-4 accent-white"
                  />
                </label>
              </div>
            </>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">Model Generation Parameters</span>
                <button
                  type="button"
                  onClick={() => setGen({ ...DEFAULT_GENERATION_PREFERENCES })}
                  className="rounded-lg border border-border px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  Reset defaults
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="block text-muted-foreground">
                    Temperature ({gen.temperature.toFixed(2)})
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1.5}
                    step={0.05}
                    value={gen.temperature}
                    onChange={(e) => setGen((g) => ({ ...g, temperature: Number(e.target.value) }))}
                    className="w-full accent-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-muted-foreground">Top P ({gen.topP.toFixed(2)})</span>
                  <input
                    type="range"
                    min={0.1}
                    max={1}
                    step={0.05}
                    value={gen.topP}
                    onChange={(e) => setGen((g) => ({ ...g, topP: Number(e.target.value) }))}
                    className="w-full accent-white"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="block text-muted-foreground">Max Output Tokens</span>
                  <input
                    type="number"
                    min={128}
                    max={65536}
                    value={gen.maxOutputTokens}
                    onChange={(e) =>
                      setGen((g) => ({
                        ...g,
                        maxOutputTokens: Math.max(128, Number(e.target.value) || 4096),
                      }))
                    }
                    className="w-full rounded-lg border border-border bg-[#1b1b1b] px-2.5 py-1 text-foreground"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-muted-foreground">Response Language</span>
                  <input
                    type="text"
                    value={gen.responseLanguage}
                    onChange={(e) => setGen((g) => ({ ...g, responseLanguage: e.target.value }))}
                    className="w-full rounded-lg border border-border bg-[#1b1b1b] px-2.5 py-1 text-foreground"
                  />
                </label>
              </div>

              <div className="space-y-1">
                <span className="block text-muted-foreground">Response Length</span>
                <div className="flex gap-1.5">
                  {(["concise", "balanced", "detailed"] as const).map((len) => (
                    <button
                      key={len}
                      type="button"
                      onClick={() => setGen((g) => ({ ...g, responseLength: len }))}
                      className={`rounded-lg border px-2.5 py-1 capitalize ${
                        gen.responseLength === len
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {len}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <span className="block text-muted-foreground">Response Style</span>
                <div className="flex flex-wrap gap-1.5">
                  {(["neutral", "technical", "academic", "executive"] as const).map((style) => (
                    <button
                      key={style}
                      type="button"
                      onClick={() => setGen((g) => ({ ...g, responseStyle: style }))}
                      className={`rounded-lg border px-2.5 py-1 capitalize ${
                        gen.responseStyle === style
                          ? "border-white/40 bg-white/15 text-foreground"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {style}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Stream responses incrementally</span>
                  <input
                    type="checkbox"
                    checked={gen.streaming}
                    onChange={(e) => setGen((g) => ({ ...g, streaming: e.target.checked }))}
                    className="h-4 w-4 accent-white"
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Allow automatic compatible fallback</span>
                  <input
                    type="checkbox"
                    checked={gen.allowFallback}
                    onChange={(e) => setGen((g) => ({ ...g, allowFallback: e.target.checked }))}
                    className="h-4 w-4 accent-white"
                  />
                </label>
                <label className="flex items-center justify-between cursor-pointer">
                  <span>Prefer structured JSON output</span>
                  <input
                    type="checkbox"
                    checked={gen.structuredOutput}
                    onChange={(e) => setGen((g) => ({ ...g, structuredOutput: e.target.checked }))}
                    className="h-4 w-4 accent-white"
                  />
                </label>
              </div>
            </div>
          )}

          {providerMetadata && (
            <div className="rounded-xl border border-border bg-[#1b1b1b] p-2.5 text-[11px] text-muted-foreground">
              Server Cost Policy:{" "}
              {providerMetadata.allowPaidModelFallback
                ? "Paid fallback allowed by server config"
                : "Free/safe fallback enforced by server"}
            </div>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          {savedNotice && !error && (
            <p role="status" aria-live="polite" className="text-xs text-emerald-400">
              Preferences saved.
            </p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 items-center rounded-full border border-border px-4 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center rounded-full bg-white px-4 text-xs font-semibold text-[#171717] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save preferences"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function SettingsDialog(props: SettingsDialogProps) {
  const { open, onOpenChange } = props;
  if (props.embedded) {
    return (
      <div className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-5">
        <SettingsDialogForm
          key={JSON.stringify(props.settings)}
          {...props}
          onClose={() => onOpenChange(false)}
        />
      </div>
    );
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border border-border bg-popover sm:max-w-xl rounded-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-foreground">
            Workspace & AI Core Settings
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Configure BYOK providers, generation defaults, instructions, and inspect usage/capabilities.
          </DialogDescription>
        </DialogHeader>

        {open && (
          <SettingsDialogForm
            key={JSON.stringify(props.settings)}
            {...props}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
