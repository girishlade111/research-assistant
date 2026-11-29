"use client";

import { useState } from "react";
import { Check, Key, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import type { ProviderConfigView, ProviderDescriptor } from "@/lib/core/contracts";
import type { ProviderId } from "@/lib/engine/types";

interface ProvidersPanelProps {
  providers: ProviderConfigView[];
  descriptors: Record<string, ProviderDescriptor>;
  byokEncryptionConfigured: boolean;
  onUpsert: (payload: {
    providerId: ProviderId;
    baseUrl?: string;
    apiKey?: string;
    clearApiKey?: boolean;
    enabled?: boolean;
    isDefault?: boolean;
  }) => Promise<{ ok: boolean; error?: string }>;
  onDelete: (providerId: ProviderId) => Promise<boolean>;
  onTest: (providerId: ProviderId) => Promise<{ ok: boolean; error?: string; count?: number }>;
  onRefreshModels: (providerId?: ProviderId) => Promise<void>;
}

export function ProvidersPanel({
  providers,
  descriptors,
  byokEncryptionConfigured,
  onUpsert,
  onDelete,
  onTest,
  onRefreshModels,
}: ProvidersPanelProps) {
  const [editingId, setEditingId] = useState<ProviderId | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [baseUrlInput, setBaseUrlInput] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const openEditor = (p: ProviderConfigView) => {
    setEditingId(p.providerId);
    setApiKeyInput("");
    setBaseUrlInput(p.baseUrl ?? "");
    setFeedback(null);
  };

  const handleSave = async (e: React.FormEvent, p: ProviderConfigView) => {
    e.preventDefault();
    setBusyId(p.providerId);
    setFeedback(null);
    const descriptor = descriptors[p.providerId];
    const res = await onUpsert({
      providerId: p.providerId,
      ...(descriptor?.supportsCustomBaseUrl ? { baseUrl: baseUrlInput } : {}),
      ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
      enabled: true,
    });
    setBusyId(null);
    if (res.ok) {
      setEditingId(null);
      setApiKeyInput("");
      setFeedback(`Saved ${p.displayName} configuration.`);
    } else {
      setFeedback(res.error || "Failed to save provider config.");
    }
  };

  const handleTest = async (providerId: ProviderId) => {
    setBusyId(providerId);
    setFeedback(null);
    const res = await onTest(providerId);
    setBusyId(null);
    setFeedback(
      res.ok
        ? `Connection verified (${res.count ?? 0} discovered models).`
        : res.error || "Connection test failed."
    );
  };

  return (
    <div className="space-y-3 text-xs">
      {!byokEncryptionConfigured && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-amber-200">
          <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <p className="font-medium">BYOK encryption key not configured</p>
            <p className="text-[11px] text-amber-200/80">
              Environment API keys remain active. Set{" "}
              <code>RESEARCH_ENCRYPTION_KEY</code> (16+ chars) on the server to store encrypted user API keys in SQLite.
            </p>
          </div>
        </div>
      )}

      {feedback && (
        <p role="status" className="rounded-lg border border-border bg-[#1b1b1b] px-3 py-1.5 text-foreground">
          {feedback}
        </p>
      )}

      <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
        {providers.map((p) => {
          const descriptor = descriptors[p.providerId];
          const isEditing = editingId === p.providerId;
          return (
            <div
              key={p.providerId}
              className="rounded-xl border border-border bg-[#1a1a1a] p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-medium text-foreground">{p.displayName}</span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] ${
                        p.status === "configured"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : p.status === "disabled"
                            ? "bg-white/10 text-muted-foreground"
                            : "bg-amber-500/10 text-amber-200"
                      }`}
                    >
                      {p.status}
                    </span>
                    {p.isDefault && (
                      <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] text-foreground">
                        Default
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {p.keyHint ? `Key ${p.keyHint}` : "No key saved"}
                    {p.envConfigured ? " · Env active" : ""}
                    {p.baseUrl ? ` · ${p.baseUrl}` : ""}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleTest(p.providerId)}
                    disabled={busyId === p.providerId || p.status !== "configured"}
                    className="rounded-lg border border-border bg-[#242424] px-2 py-1 text-[11px] text-foreground hover:bg-[#2f2f2f] disabled:opacity-40"
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => void onRefreshModels(p.providerId)}
                    disabled={busyId === p.providerId || p.status !== "configured"}
                    title="Refresh models"
                    aria-label={`Refresh models for ${p.displayName}`}
                    className="rounded-lg border border-border bg-[#242424] p-1 text-muted-foreground hover:text-foreground disabled:opacity-40"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => (isEditing ? setEditingId(null) : openEditor(p))}
                    className="rounded-lg border border-border bg-[#242424] px-2 py-1 text-[11px] text-foreground hover:bg-[#2f2f2f]"
                  >
                    <Key className="inline h-3 w-3 mr-1" />
                    {isEditing ? "Cancel" : "Configure"}
                  </button>
                </div>
              </div>

              {isEditing && (
                <form onSubmit={(e) => void handleSave(e, p)} className="space-y-2 pt-1 border-t border-border/60">
                  {descriptor?.supportsCustomBaseUrl && (
                    <input
                      type="url"
                      value={baseUrlInput}
                      onChange={(e) => setBaseUrlInput(e.target.value)}
                      placeholder="https://... (custom OpenAI-compatible base URL)"
                      className="w-full rounded-lg border border-border bg-[#141414] px-2.5 py-1.5 text-xs text-foreground"
                    />
                  )}
                  <input
                    type="password"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={
                      descriptor?.requiresApiKey
                        ? "Enter API key (encrypted at rest on server)..."
                        : "Optional API key..."
                    }
                    className="w-full rounded-lg border border-border bg-[#141414] px-2.5 py-1.5 text-xs text-foreground"
                  />
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onUpsert({ providerId: p.providerId, enabled: !p.enabled })}
                        className="rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        {p.enabled ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onUpsert({ providerId: p.providerId, isDefault: true })}
                        className="rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted-foreground hover:text-foreground"
                      >
                        Set default
                      </button>
                      {p.hasStoredKey && (
                        <button
                          type="button"
                          onClick={() => void onDelete(p.providerId)}
                          className="inline-flex items-center gap-1 rounded-lg border border-destructive/40 px-2 py-1 text-[11px] text-destructive"
                        >
                          <Trash2 className="h-3 w-3" /> Remove
                        </button>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={busyId === p.providerId}
                      className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-[#171717]"
                    >
                      <Check className="h-3 w-3" /> Save
                    </button>
                  </div>
                </form>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
