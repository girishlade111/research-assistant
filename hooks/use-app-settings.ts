"use client";

import { useState, useCallback, useEffect } from "react";
import type {
  AppSettings,
  AppSettingsPatch,
  CapabilityRegistrySnapshot,
  SafeProviderMetadata,
} from "@/lib/core/contracts";
import { DEFAULT_APP_SETTINGS } from "@/lib/core/validation";

export interface SimpleCapabilities {
  chat: boolean;
  search: boolean;
  deepResearch: boolean;
}

export function useAppSettings() {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [providerMetadata, setProviderMetadata] = useState<SafeProviderMetadata | null>(null);
  const [capabilities, setCapabilities] = useState<SimpleCapabilities | null>(null);
  const [capabilityRegistry, setCapabilityRegistry] =
    useState<CapabilityRegistrySnapshot | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [saving, setSaving] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [settingsRes, healthRes, capRes] = await Promise.all([
        fetch("/api/settings"),
        fetch("/api/health"),
        fetch("/api/capabilities"),
      ]);

      if (settingsRes.status === 401 || capRes.status === 401) {
        setAuthRequired(true);
      } else {
        setAuthRequired(false);
      }

      if (settingsRes.ok) {
        const data = await settingsRes.json();
        if (data?.settings) setSettings(data.settings as AppSettings);
        if (data?.providerMetadata) {
          setProviderMetadata(data.providerMetadata as SafeProviderMetadata);
        }
      }

      if (healthRes.ok || healthRes.status === 503) {
        const hData = await healthRes.json().catch(() => null);
        if (hData?.capabilities) {
          setCapabilities({
            chat: Boolean(hData.capabilities.chat),
            search: Boolean(hData.capabilities.search),
            deepResearch: Boolean(hData.capabilities.deepResearch),
          });
        }
      }

      if (capRes.ok) {
        const cData = await capRes.json().catch(() => null);
        if (cData?.capabilities) {
          setCapabilityRegistry({
            timestamp: cData.timestamp,
            capabilities: cData.capabilities,
          });
        }
      }
    } catch {
      // ignore transient offline probes
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const saveSettings = useCallback(async (patch: AppSettingsPatch) => {
    setSaving(true);
    setSettingsError(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (res.status === 401) {
        setAuthRequired(true);
        throw new Error("Authentication required");
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Failed to save settings (${res.status})`);
      }
      if (data.settings) setSettings(data.settings as AppSettings);
      if (data.providerMetadata) {
        setProviderMetadata(data.providerMetadata as SafeProviderMetadata);
      }
      return true;
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : "Failed to save settings");
      return false;
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    settings,
    providerMetadata,
    capabilities,
    capabilityRegistry,
    authRequired,
    setAuthRequired,
    saving,
    settingsError,
    saveSettings,
    refreshSettingsAndCapabilities: loadAll,
  };
}
