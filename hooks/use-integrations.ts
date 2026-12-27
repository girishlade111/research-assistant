"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  ConnectorCatalogEntry,
  ConnectorInstanceRecord,
  ConnectorProviderKey,
  ExternalResourceRef,
  InstalledPluginRecord,
  IntegrationActivityRecord,
  McpDiscoveredToolRecord,
  McpPromptRecord,
  McpResourceRecord,
  McpServerRecord,
  PluginManifestContract,
} from "@/lib/core/integrations";
import type { ToolApprovalRecord } from "@/lib/core/tools";

export interface SelectedExternalResource {
  connectorInstanceId: string;
  externalResourceId: string;
  providerKey: string;
  title: string;
  url?: string;
}

export function useIntegrationsPlatform(options: {
  projectId?: string | null;
  workspaceId?: string | null;
  onAuthRequired?: () => void;
}) {
  const [pluginCatalog, setPluginCatalog] = useState<PluginManifestContract[]>([]);
  const [installedPlugins, setInstalledPlugins] = useState<InstalledPluginRecord[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerRecord[]>([]);
  const [mcpTools, setMcpTools] = useState<McpDiscoveredToolRecord[]>([]);
  const [connectorCatalog, setConnectorCatalog] = useState<ConnectorCatalogEntry[]>([]);
  const [connectors, setConnectors] = useState<ConnectorInstanceRecord[]>([]);
  const [activity, setActivity] = useState<IntegrationActivityRecord[]>([]);
  const [pendingApprovals, setPendingApprovals] = useState<ToolApprovalRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Active Chat / Project Integration Selections
  const [selectedExternalResources, setSelectedExternalResources] = useState<SelectedExternalResource[]>([]);
  const [selectedMcpToolIds, setSelectedMcpToolIds] = useState<string[]>([]);
  const [privacyAcknowledged, setPrivacyAcknowledged] = useState(false);

  // Depend on the primitive callback, not the `options` object. Callers pass
  // a fresh options object every render, which made handleStatus (and then
  // refreshAll, and then the mount useEffect) refire in an infinite loop.
  const { onAuthRequired } = options;
  const handleStatus = useCallback(
    (res: Response) => {
      if (res.status === 401) {
        onAuthRequired?.();
      }
    },
    [onAuthRequired]
  );

  const refreshAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (options.projectId) qs.set("projectId", options.projectId);
      if (options.workspaceId) qs.set("workspaceId", options.workspaceId);
      const q = qs.toString() ? `?${qs.toString()}` : "";

      const [pluginsRes, mcpRes, connRes, toolsRes] = await Promise.all([
        fetch(`/api/plugins${q}`),
        fetch(`/api/mcp${q}`),
        fetch(`/api/connectors${q}`),
        fetch("/api/tools"),
      ]);
      for (const r of [pluginsRes, mcpRes, connRes, toolsRes]) {
        handleStatus(r);
      }
      if (pluginsRes.ok) {
        const d = await pluginsRes.json();
        setPluginCatalog(d.catalog ?? []);
        setInstalledPlugins(d.installed ?? []);
      }
      if (mcpRes.ok) {
        const d = await mcpRes.json();
        setMcpServers(d.servers ?? []);
        setMcpTools(d.discoveredTools ?? []);
      }
      if (connRes.ok) {
        const d = await connRes.json();
        setConnectorCatalog(d.catalog ?? []);
        setConnectors(d.connectors ?? []);
        setActivity(d.activity ?? []);
      }
      if (toolsRes.ok) {
        const d = await toolsRes.json();
        setPendingApprovals(d.pendingApprovals ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load integrations");
    } finally {
      setLoading(false);
    }
  }, [options.projectId, options.workspaceId, handleStatus]);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  const installPlugin = useCallback(
    async (pluginId: string) => {
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pluginId,
          scope: options.projectId ? "PROJECT" : "PERSONAL",
          projectId: options.projectId ?? undefined,
          workspaceId: options.workspaceId ?? undefined,
        }),
      });
      handleStatus(res);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Plugin install failed");
      }
      await refreshAll();
    },
    [options.projectId, options.workspaceId, handleStatus, refreshAll]
  );

  const createCustomPlugin = useCallback(
    async (input: {
      name: string;
      description: string;
      baseUrl: string;
      authMethod: "none" | "api_key_header" | "bearer_token";
      credential?: string;
      pathTemplate: string;
      method: "GET" | "POST";
      operationName: string;
    }) => {
      const res = await fetch("/api/plugins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: input.name,
          description: input.description,
          scope: options.projectId ? "PROJECT" : "PERSONAL",
          projectId: options.projectId ?? undefined,
          workspaceId: options.workspaceId ?? undefined,
          baseUrl: input.baseUrl,
          authMethod: input.authMethod,
          credential: input.credential || undefined,
          operations: [
            {
              id: input.operationName.toLowerCase().replace(/[^a-z0-9]+/g, "_") || "custom_op",
              name: input.operationName,
              description: input.description,
              method: input.method,
              pathTemplate: input.pathTemplate,
              inputSchema: { type: "object", properties: {} },
              riskClass: input.method === "GET" ? "EXTERNAL_READ" : "EXTERNAL_WRITE",
              sideEffect: "external_state",
              requiresApprovalByDefault: true,
              timeoutMs: 15_000,
              maxResponseBytes: 512_000,
            },
          ],
        }),
      });
      handleStatus(res);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "Custom plugin creation failed");
      }
      await refreshAll();
    },
    [options.projectId, options.workspaceId, handleStatus, refreshAll]
  );

  const togglePlugin = useCallback(
    async (installedId: string, enabled: boolean) => {
      const res = await fetch(`/api/plugins/${installedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: enabled ? "enable" : "disable" }),
      });
      handleStatus(res);
      await refreshAll();
    },
    [handleStatus, refreshAll]
  );

  const removePlugin = useCallback(
    async (installedId: string) => {
      const res = await fetch(`/api/plugins/${installedId}`, { method: "DELETE" });
      handleStatus(res);
      await refreshAll();
    },
    [handleStatus, refreshAll]
  );

  const createMcpServer = useCallback(
    async (input: {
      name: string;
      endpointUrl: string;
      transport: "streamable_http" | "sse";
      authType: "none" | "bearer" | "api_key_header";
      credential?: string;
    }) => {
      const res = await fetch("/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          scope: options.projectId ? "PROJECT" : "PERSONAL",
          projectId: options.projectId ?? undefined,
          workspaceId: options.workspaceId ?? undefined,
          credential: input.credential || undefined,
        }),
      });
      handleStatus(res);
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || "MCP server creation failed");
      }
      await refreshAll();
    },
    [options.projectId, options.workspaceId, handleStatus, refreshAll]
  );

  const mcpAction = useCallback(
    async (
      serverId: string,
      action: "connect" | "disconnect" | "refresh" | "grant_tool" | "revoke_tool",
      toolId?: string
    ): Promise<{ resources?: McpResourceRecord[]; prompts?: McpPromptRecord[] }> => {
      const res = await fetch(`/api/mcp/${serverId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, toolId }),
      });
      handleStatus(res);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `MCP ${action} failed`);
      await refreshAll();
      return d;
    },
    [handleStatus, refreshAll]
  );

  const deleteMcpServer = useCallback(
    async (serverId: string) => {
      const res = await fetch(`/api/mcp/${serverId}`, { method: "DELETE" });
      handleStatus(res);
      await refreshAll();
    },
    [handleStatus, refreshAll]
  );

  const createConnector = useCallback(
    async (input: {
      providerKey: ConnectorProviderKey;
      name: string;
      authMode: "oauth2" | "api_key" | "bearer" | "none";
      credential?: string;
      baseUrl?: string;
    }) => {
      const res = await fetch("/api/connectors", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          scope: options.projectId ? "PROJECT" : "PERSONAL",
          projectId: options.projectId ?? undefined,
          workspaceId: options.workspaceId ?? undefined,
          credential: input.credential || undefined,
          baseUrl: input.baseUrl || undefined,
        }),
      });
      handleStatus(res);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Failed to create connector");
      await refreshAll();
      return d.connector as ConnectorInstanceRecord;
    },
    [options.projectId, options.workspaceId, handleStatus, refreshAll]
  );

  const connectorAction = useCallback(
    async (connectorId: string, action: "test" | "disconnect" | "refresh_token" | "enable" | "disable") => {
      const res = await fetch(`/api/connectors/${connectorId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      handleStatus(res);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Connector ${action} failed`);
      await refreshAll();
      return d.connector as ConnectorInstanceRecord;
    },
    [handleStatus, refreshAll]
  );

  const initiateOAuth = useCallback(
    async (providerKey: ConnectorProviderKey, connectorInstanceId?: string) => {
      const res = await fetch("/api/connectors/oauth/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerKey,
          connectorInstanceId,
          scope: options.projectId ? "PROJECT" : "PERSONAL",
          projectId: options.projectId ?? undefined,
          workspaceId: options.workspaceId ?? undefined,
        }),
      });
      handleStatus(res);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "OAuth initiate failed");
      await refreshAll();
      return d as { authorizationUrl: string; envConfigured: boolean };
    },
    [options.projectId, options.workspaceId, handleStatus, refreshAll]
  );

  const browseConnectorResources = useCallback(
    async (connectorId: string, params?: { query?: string; folderId?: string; cursor?: string }) => {
      const qs = new URLSearchParams();
      if (params?.query) qs.set("query", params.query);
      if (params?.folderId) qs.set("folderId", params.folderId);
      if (params?.cursor) qs.set("cursor", params.cursor);
      if (options.projectId) qs.set("projectId", options.projectId);
      const res = await fetch(`/api/connectors/${connectorId}/resources?${qs.toString()}`);
      handleStatus(res);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Resource listing failed");
      return d as { items: ExternalResourceRef[]; nextCursor: string | null };
    },
    [options.projectId, handleStatus]
  );

  const importConnectorToKb = useCallback(
    async (connectorId: string, kbId: string, resourceIds: string[]) => {
      const res = await fetch(`/api/connectors/${connectorId}/resources`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kbId, resourceIds, mode: "manual_selected" }),
      });
      handleStatus(res);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || "Connector import failed");
      await refreshAll();
      return d;
    },
    [handleStatus, refreshAll]
  );

  const decideToolApproval = useCallback(
    async (approvalId: string, decision: "approve" | "deny", reason?: string) => {
      const res = await fetch(`/api/tools/approvals/${approvalId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reason }),
      });
      handleStatus(res);
      await refreshAll();
    },
    [handleStatus, refreshAll]
  );

  const toggleExternalResource = useCallback((resItem: SelectedExternalResource) => {
    setSelectedExternalResources((prev) => {
      const exists = prev.some(
        (x) =>
          x.connectorInstanceId === resItem.connectorInstanceId &&
          x.externalResourceId === resItem.externalResourceId
      );
      if (exists) {
        return prev.filter(
          (x) =>
            !(
              x.connectorInstanceId === resItem.connectorInstanceId &&
              x.externalResourceId === resItem.externalResourceId
            )
        );
      }
      return [...prev, resItem];
    });
  }, []);

  const toggleMcpToolId = useCallback((toolId: string) => {
    setSelectedMcpToolIds((prev) =>
      prev.includes(toolId) ? prev.filter((id) => id !== toolId) : [...prev, toolId]
    );
  }, []);

  const clearExternalSelections = useCallback(() => {
    setSelectedExternalResources([]);
    setSelectedMcpToolIds([]);
    setPrivacyAcknowledged(false);
  }, []);

  return {
    pluginCatalog,
    installedPlugins,
    mcpServers,
    mcpTools,
    connectorCatalog,
    connectors,
    activity,
    pendingApprovals,
    loading,
    error,
    selectedExternalResources,
    selectedMcpToolIds,
    privacyAcknowledged,
    setPrivacyAcknowledged,
    refreshAll,
    installPlugin,
    createCustomPlugin,
    togglePlugin,
    removePlugin,
    createMcpServer,
    mcpAction,
    deleteMcpServer,
    createConnector,
    connectorAction,
    initiateOAuth,
    browseConnectorResources,
    importConnectorToKb,
    decideToolApproval,
    toggleExternalResource,
    toggleMcpToolId,
    clearExternalSelections,
  };
}
