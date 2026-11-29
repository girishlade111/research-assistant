"use client";

import { useState, useCallback, useEffect } from "react";
import type {
  AppSettings,
  AppSettingsPatch,
  CatalogModelRecord,
  PromptCategory,
  PromptTemplateRecord,
  ProviderConfigView,
  ProviderDescriptor,
  UsageSummary,
} from "@/lib/core/contracts";
import type { ProviderId } from "@/lib/engine/types";

export function useAiPlatform(options: {
  settings: AppSettings;
  saveSettings: (patch: AppSettingsPatch) => Promise<boolean>;
}) {
  const { settings, saveSettings } = options;

  const [providers, setProviders] = useState<ProviderConfigView[]>([]);
  const [descriptors, setDescriptors] = useState<Record<string, ProviderDescriptor>>({});
  const [byokEncryptionConfigured, setByokEncryptionConfigured] = useState(false);
  const [models, setModels] = useState<CatalogModelRecord[]>([]);
  const [prompts, setPrompts] = useState<PromptTemplateRecord[]>([]);
  const [usageSummary, setUsageSummary] = useState<UsageSummary | null>(null);
  const [refreshingModels, setRefreshingModels] = useState(false);

  const loadProvidersAndModels = useCallback(async () => {
    try {
      const [provRes, modRes] = await Promise.all([
        fetch("/api/providers"),
        fetch("/api/models"),
      ]);
      if (provRes.ok) {
        const pData = await provRes.json();
        if (Array.isArray(pData?.providers)) setProviders(pData.providers);
        if (pData?.descriptors) setDescriptors(pData.descriptors);
        setByokEncryptionConfigured(Boolean(pData?.byokEncryptionConfigured));
      }
      if (modRes.ok) {
        const mData = await modRes.json();
        if (Array.isArray(mData?.models)) setModels(mData.models);
      }
    } catch {
      // ignore transient offline errors
    }
  }, []);

  const loadPrompts = useCallback(async () => {
    try {
      const res = await fetch("/api/prompts");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.prompts)) setPrompts(data.prompts);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadUsage = useCallback(async (conversationId?: string) => {
    try {
      const qs = conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : "";
      const res = await fetch(`/api/usage${qs}`);
      if (res.ok) {
        const data = await res.json();
        if (data?.summary) setUsageSummary(data.summary as UsageSummary);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadProvidersAndModels();
    void loadPrompts();
  }, [loadProvidersAndModels, loadPrompts]);

  const upsertProvider = useCallback(
    async (payload: {
      providerId: ProviderId;
      displayName?: string;
      baseUrl?: string;
      apiKey?: string;
      clearApiKey?: boolean;
      enabled?: boolean;
      isDefault?: boolean;
      customModels?: string[];
    }): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch("/api/providers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.success) {
          return { ok: false, error: data?.error || `Failed (${res.status})` };
        }
        await loadProvidersAndModels();
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Save failed" };
      }
    },
    [loadProvidersAndModels]
  );

  const deleteProvider = useCallback(
    async (providerId: ProviderId): Promise<boolean> => {
      try {
        const res = await fetch(`/api/providers/${encodeURIComponent(providerId)}`, {
          method: "DELETE",
        });
        if (!res.ok) return false;
        await loadProvidersAndModels();
        return true;
      } catch {
        return false;
      }
    },
    [loadProvidersAndModels]
  );

  const testProviderConnection = useCallback(
    async (providerId: ProviderId): Promise<{ ok: boolean; error?: string; count?: number }> => {
      try {
        const res = await fetch(`/api/providers/${encodeURIComponent(providerId)}/test`, {
          method: "POST",
        });
        const data = await res.json().catch(() => ({}));
        await loadProvidersAndModels();
        return {
          ok: Boolean(data?.ok),
          error: data?.error,
          count: typeof data?.discoveredCount === "number" ? data.discoveredCount : undefined,
        };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : "Test failed" };
      }
    },
    [loadProvidersAndModels]
  );

  const refreshModels = useCallback(async (providerId?: ProviderId) => {
    setRefreshingModels(true);
    try {
      const res = await fetch("/api/models/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(providerId ? { providerId } : {}),
      });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.models)) setModels(data.models);
      }
    } finally {
      setRefreshingModels(false);
    }
  }, []);

  const registerCustomModel = useCallback(
    async (payload: {
      providerId: ProviderId;
      modelId: string;
      displayName?: string;
      supportsVision?: boolean;
      supportsTools?: boolean;
    }): Promise<boolean> => {
      const res = await fetch("/api/models/custom", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return false;
      await loadProvidersAndModels();
      return true;
    },
    [loadProvidersAndModels]
  );

  const toggleFavoriteModel = useCallback(
    async (modelId: string) => {
      const current = settings.favoriteModels ?? [];
      const exists = current.includes(modelId);
      const next = exists
        ? current.filter((m) => m !== modelId)
        : [modelId, ...current].slice(0, 50);
      await saveSettings({ favoriteModels: next });
    },
    [saveSettings, settings.favoriteModels]
  );

  const createPrompt = useCallback(
    async (payload: {
      title: string;
      description?: string;
      category: PromptCategory;
      templateText: string;
      systemInstruction?: string;
    }): Promise<PromptTemplateRecord | null> => {
      const res = await fetch("/api/prompts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data?.prompt) {
        await loadPrompts();
        return data.prompt as PromptTemplateRecord;
      }
      return null;
    },
    [loadPrompts]
  );

  const updatePrompt = useCallback(
    async (
      id: string,
      patch: Partial<Pick<PromptTemplateRecord, "title" | "description" | "category" | "templateText" | "isFavorite">>
    ): Promise<boolean> => {
      const res = await fetch(`/api/prompts/${encodeURIComponent(id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) return false;
      await loadPrompts();
      return true;
    },
    [loadPrompts]
  );

  const deletePrompt = useCallback(
    async (id: string): Promise<boolean> => {
      const res = await fetch(`/api/prompts/${encodeURIComponent(id)}`, {
        method: "DELETE",
      });
      if (!res.ok) return false;
      await loadPrompts();
      return true;
    },
    [loadPrompts]
  );

  return {
    providers,
    descriptors,
    byokEncryptionConfigured,
    models,
    prompts,
    usageSummary,
    refreshingModels,
    loadProvidersAndModels,
    loadPrompts,
    loadUsage,
    upsertProvider,
    deleteProvider,
    testProviderConnection,
    refreshModels,
    registerCustomModel,
    toggleFavoriteModel,
    createPrompt,
    updatePrompt,
    deletePrompt,
  };
}
