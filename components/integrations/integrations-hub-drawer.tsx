"use client";

import { useState } from "react";
import {
  Activity,
  Blocks,
  Check,
  Database,
  ExternalLink,
  FolderOpen,
  Plug,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type {
  ConnectorCatalogEntry,
  ConnectorInstanceRecord,
  ConnectorProviderKey,
  ExternalResourceRef,
  InstalledPluginRecord,
  IntegrationActivityRecord,
  McpDiscoveredToolRecord,
  McpServerRecord,
  PluginManifestContract,
} from "@/lib/core/integrations";
import type { KnowledgeBaseRecord } from "@/lib/core/knowledge";
import type { ToolApprovalRecord } from "@/lib/core/tools";
import type { SelectedExternalResource } from "@/hooks/use-integrations";

interface IntegrationsHubDrawerProps {
  open: boolean;
  onClose: () => void;
  pluginCatalog: PluginManifestContract[];
  installedPlugins: InstalledPluginRecord[];
  mcpServers: McpServerRecord[];
  mcpTools: McpDiscoveredToolRecord[];
  connectorCatalog: ConnectorCatalogEntry[];
  connectors: ConnectorInstanceRecord[];
  activity: IntegrationActivityRecord[];
  pendingApprovals: ToolApprovalRecord[];
  knowledgeBases: KnowledgeBaseRecord[];
  selectedResources: SelectedExternalResource[];
  selectedMcpToolIds: string[];
  loading: boolean;
  error: string | null;
  onRefresh: () => Promise<void>;
  onInstallPlugin: (pluginId: string) => Promise<void>;
  onCreateCustomPlugin: (input: {
    name: string;
    description: string;
    baseUrl: string;
    authMethod: "none" | "api_key_header" | "bearer_token";
    credential?: string;
    pathTemplate: string;
    method: "GET" | "POST";
    operationName: string;
  }) => Promise<void>;
  onTogglePlugin: (id: string, enabled: boolean) => Promise<void>;
  onRemovePlugin: (id: string) => Promise<void>;
  onCreateMcpServer: (input: {
    name: string;
    endpointUrl: string;
    transport: "streamable_http" | "sse";
    authType: "none" | "bearer" | "api_key_header";
    credential?: string;
  }) => Promise<void>;
  onMcpAction: (
    serverId: string,
    action: "connect" | "disconnect" | "refresh" | "grant_tool" | "revoke_tool",
    toolId?: string
  ) => Promise<unknown>;
  onDeleteMcpServer: (serverId: string) => Promise<void>;
  onCreateConnector: (input: {
    providerKey: ConnectorProviderKey;
    name: string;
    authMode: "oauth2" | "api_key" | "bearer" | "none";
    credential?: string;
    baseUrl?: string;
  }) => Promise<ConnectorInstanceRecord>;
  onConnectorAction: (
    connectorId: string,
    action: "test" | "disconnect" | "refresh_token" | "enable" | "disable"
  ) => Promise<ConnectorInstanceRecord>;
  onInitiateOAuth: (
    providerKey: ConnectorProviderKey,
    connectorId?: string
  ) => Promise<{ authorizationUrl: string; envConfigured: boolean }>;
  onBrowseResources: (
    connectorId: string,
    params?: { query?: string; folderId?: string; cursor?: string }
  ) => Promise<{ items: ExternalResourceRef[]; nextCursor: string | null }>;
  onImportToKb: (connectorId: string, kbId: string, resourceIds: string[]) => Promise<unknown>;
  onToggleResourceInChat: (res: SelectedExternalResource) => void;
  onToggleMcpToolInChat: (toolId: string) => void;
  onDecideApproval: (approvalId: string, decision: "approve" | "deny", reason?: string) => Promise<void>;
}

type HubTab = "connectors" | "plugins" | "mcp" | "activity";

export function IntegrationsHubDrawer({
  open,
  onClose,
  pluginCatalog,
  installedPlugins,
  mcpServers,
  mcpTools,
  connectorCatalog,
  connectors,
  activity,
  pendingApprovals,
  knowledgeBases,
  selectedResources,
  selectedMcpToolIds,
  loading,
  error,
  onRefresh,
  onInstallPlugin,
  onCreateCustomPlugin,
  onTogglePlugin,
  onRemovePlugin,
  onCreateMcpServer,
  onMcpAction,
  onDeleteMcpServer,
  onCreateConnector,
  onConnectorAction,
  onInitiateOAuth,
  onBrowseResources,
  onImportToKb,
  onToggleResourceInChat,
  onToggleMcpToolInChat,
  onDecideApproval,
}: IntegrationsHubDrawerProps) {
  const [tab, setTab] = useState<HubTab>("connectors");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [pluginSearch, setPluginSearch] = useState("");
  const [pluginCategory, setPluginCategory] = useState("all");

  // Connector Creation Form
  const [selectedCatalogProvider, setSelectedCatalogProvider] = useState<ConnectorProviderKey>("github");
  const [connName, setConnName] = useState("");
  const [connAuthMode, setConnAuthMode] = useState<"oauth2" | "api_key" | "bearer" | "none">("bearer");
  const [connCredential, setConnCredential] = useState("");
  const [connBaseUrl, setConnBaseUrl] = useState("");

  // Resource Browser State
  const [activeBrowseConnectorId, setActiveBrowseConnectorId] = useState<string | null>(null);
  const [browseQuery, setBrowseQuery] = useState("");
  const [browseItems, setBrowseItems] = useState<ExternalResourceRef[]>([]);
  const [browseNextCursor, setBrowseNextCursor] = useState<string | null>(null);
  const [targetKbId, setTargetKbId] = useState<string>(knowledgeBases[0]?.id ?? "");

  // Custom Plugin Form
  const [cpName, setCpName] = useState("");
  const [cpDesc, setCpDesc] = useState("");
  const [cpBaseUrl, setCpBaseUrl] = useState("");
  const [cpPath, setCpPath] = useState("/");
  const [cpMethod, setCpMethod] = useState<"GET" | "POST">("GET");
  const [cpAuthMethod, setCpAuthMethod] = useState<"none" | "api_key_header" | "bearer_token">("none");
  const [cpCredential, setCpCredential] = useState("");

  // MCP Form
  const [mcpName, setMcpName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpTransport, setMcpTransport] = useState<"streamable_http" | "sse">("streamable_http");
  const [mcpAuthType, setMcpAuthType] = useState<"none" | "bearer" | "api_key_header">("none");
  const [mcpCredential, setMcpCredential] = useState("");

  if (!open) return null;

  const filteredCatalog = pluginCatalog.filter((p) => {
    const matchesCat = pluginCategory === "all" || p.category === pluginCategory;
    const q = pluginSearch.trim().toLowerCase();
    const matchesSearch =
      !q || p.name.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
    return matchesCat && matchesSearch;
  });

  const runBrowse = async (connectorId: string, cursor?: string) => {
    setStatusMessage(null);
    try {
      const res = await onBrowseResources(connectorId, { query: browseQuery || undefined, cursor });
      setActiveBrowseConnectorId(connectorId);
      setBrowseItems(cursor ? [...browseItems, ...res.items] : res.items);
      setBrowseNextCursor(res.nextCursor);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : "Failed to list external resources");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Integrations, Plugins, MCP and Connectors"
    >
      <div className="flex h-full w-full max-w-4xl flex-col border-l border-border bg-background text-foreground shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <div>
            <h2 className="text-lg font-semibold">Integrations Center</h2>
            <p className="text-xs text-muted-foreground">
              Manage OAuth/API-key connectors, declarative plugins, remote MCP servers, and external action approvals.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              aria-label="Refresh integrations"
              className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs hover:bg-accent"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close integrations"
              className="rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-1 border-b border-border px-5 py-2.5">
          {(
            [
              { id: "connectors", label: `Connectors (${connectors.length})`, icon: Plug },
              { id: "plugins", label: `Plugins (${installedPlugins.length})`, icon: Blocks },
              { id: "mcp", label: `MCP Servers (${mcpServers.length})`, icon: Server },
              {
                id: "activity",
                label: `Approvals & Activity (${pendingApprovals.length})`,
                icon: Activity,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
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

        {(error || statusMessage) && (
          <div className="mx-5 mt-3 rounded-lg border border-border bg-muted/60 px-3 py-2 text-xs text-foreground">
            {error || statusMessage}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {tab === "connectors" && (
            <>
              <section className="space-y-3 rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold">Add Connector Instance</h3>
                <div className="flex flex-wrap gap-1.5">
                  {connectorCatalog
                    .filter((c) => c.implemented)
                    .map((entry) => (
                      <button
                        key={entry.providerKey}
                        type="button"
                        onClick={() => {
                          setSelectedCatalogProvider(entry.providerKey as ConnectorProviderKey);
                          setConnName(entry.name);
                          setConnAuthMode(
                            entry.authMode === "oauth2" || entry.authMode === "api_key" || entry.authMode === "bearer"
                              ? entry.authMode
                              : "none"
                          );
                        }}
                        className={`rounded-md border px-2 py-1 text-xs ${
                          selectedCatalogProvider === entry.providerKey
                            ? "border-primary bg-primary/15 text-foreground"
                            : "border-border text-muted-foreground hover:bg-accent"
                        }`}
                      >
                        {entry.name}
                      </button>
                    ))}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    value={connName}
                    onChange={(e) => setConnName(e.target.value)}
                    placeholder="Connection label (e.g., Work GitHub)"
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                  />
                  <div className="flex flex-wrap gap-1">
                    {(["oauth2", "bearer", "api_key", "none"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setConnAuthMode(m)}
                        className={`rounded-md border px-2 py-1 text-[11px] ${
                          connAuthMode === m
                            ? "border-primary bg-primary/15 text-foreground"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  {connAuthMode !== "none" && connAuthMode !== "oauth2" && (
                    <input
                      type="password"
                      value={connCredential}
                      onChange={(e) => setConnCredential(e.target.value)}
                      placeholder="Access token or API key (encrypted at rest)"
                      className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                    />
                  )}
                  {selectedCatalogProvider === "custom_http" && (
                    <input
                      value={connBaseUrl}
                      onChange={(e) => setConnBaseUrl(e.target.value)}
                      placeholder="Validated HTTPS baseUrl (e.g., https://api.example.com)"
                      className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                    />
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setStatusMessage(null);
                      try {
                        await onCreateConnector({
                          providerKey: selectedCatalogProvider,
                          name: connName || selectedCatalogProvider,
                          authMode: connAuthMode,
                          credential: connCredential || undefined,
                          baseUrl: connBaseUrl || undefined,
                        });
                        setConnCredential("");
                        setStatusMessage("Connector instance created. Run Test Connection to verify.");
                      } catch (err) {
                        setStatusMessage(err instanceof Error ? err.message : "Failed");
                      }
                    }}
                    className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                  >
                    Save Connector
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        const res = await onInitiateOAuth(selectedCatalogProvider);
                        setStatusMessage(
                          res.envConfigured
                            ? `OAuth session created. Redirect URL ready: ${res.authorizationUrl}`
                            : "OAuth provider env client credentials missing; configure env vars before authorizing."
                        );
                      } catch (err) {
                        setStatusMessage(err instanceof Error ? err.message : "OAuth failed");
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-accent"
                  >
                    <ExternalLink className="h-3 w-3" />
                    <span>Start OAuth Flow</span>
                  </button>
                </div>
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold">Configured Connectors & Resource Browser</h3>
                {connectors.length === 0 ? (
                  <p className="rounded-lg border border-border p-4 text-xs text-muted-foreground">
                    No connector instances configured yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {connectors.map((c) => (
                      <div key={c.id} className="rounded-xl border border-border p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 text-sm font-medium">
                              <span>{c.name}</span>
                              <span className="rounded border border-border px-1.5 py-0.5 text-[10px] uppercase">
                                {c.status}
                              </span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">
                              {c.providerKey} · {c.scope} · {c.hasCredential ? `Key ${c.credentialHint ?? "stored"}` : "No credential"}
                            </p>
                          </div>
                          <div className="flex flex-wrap gap-1.5 text-xs">
                            <button
                              type="button"
                              onClick={() => void onConnectorAction(c.id, "test")}
                              className="rounded-md border border-border px-2 py-1 hover:bg-accent"
                            >
                              Test
                            </button>
                            <button
                              type="button"
                              onClick={() => void runBrowse(c.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 hover:bg-accent"
                            >
                              <FolderOpen className="h-3 w-3" />
                              <span>Browse</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void onConnectorAction(c.id, "disconnect")}
                              className="rounded-md border border-border px-2 py-1 text-destructive hover:bg-destructive/10"
                            >
                              Disconnect & Revoke
                            </button>
                          </div>
                        </div>
                        {c.lastError && (
                          <p className="text-[11px] text-amber-400">Error: {c.lastError}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                {activeBrowseConnectorId && (
                  <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-semibold">External Resource Browser</h4>
                      <div className="flex items-center gap-1.5">
                        <input
                          value={browseQuery}
                          onChange={(e) => setBrowseQuery(e.target.value)}
                          placeholder="Search external resources..."
                          className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => void runBrowse(activeBrowseConnectorId)}
                          className="inline-flex items-center gap-1 rounded-md bg-primary px-2.5 py-1 text-xs text-primary-foreground"
                        >
                          <Search className="h-3 w-3" />
                          <span>Search</span>
                        </button>
                      </div>
                    </div>

                    {knowledgeBases.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-muted-foreground">Target Knowledge Base:</span>
                        {knowledgeBases.map((kb) => (
                          <button
                            key={kb.id}
                            type="button"
                            onClick={() => setTargetKbId(kb.id)}
                            className={`rounded border px-2 py-0.5 ${
                              targetKbId === kb.id
                                ? "border-primary bg-primary/15 text-foreground"
                                : "border-border text-muted-foreground"
                            }`}
                          >
                            {kb.name}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1.5">
                      {browseItems.map((item) => {
                        const selected = selectedResources.some(
                          (x) =>
                            x.connectorInstanceId === item.connectorInstanceId &&
                            x.externalResourceId === item.externalResourceId
                        );
                        return (
                          <div
                            key={`${item.connectorInstanceId}:${item.externalResourceId}`}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-xs"
                          >
                            <div className="min-w-0">
                              <div className="font-medium truncate">{item.title}</div>
                              <div className="text-[11px] text-muted-foreground">
                                {item.resourceType} · {item.externalResourceId}
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {item.isFolder ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onBrowseResources(item.connectorInstanceId, {
                                      folderId: item.externalResourceId,
                                    }).then((r) => {
                                      setBrowseItems(r.items);
                                      setBrowseNextCursor(r.nextCursor);
                                    })
                                  }
                                  className="rounded border border-border px-2 py-1 hover:bg-accent"
                                >
                                  Open Folder
                                </button>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onToggleResourceInChat({
                                        connectorInstanceId: item.connectorInstanceId,
                                        externalResourceId: item.externalResourceId,
                                        providerKey: item.providerKey,
                                        title: item.title,
                                        url: item.url,
                                      })
                                    }
                                    className={`rounded border px-2 py-1 ${
                                      selected
                                        ? "border-primary bg-primary/15 text-foreground"
                                        : "border-border hover:bg-accent"
                                    }`}
                                  >
                                    {selected ? "Attached" : "Attach to Chat"}
                                  </button>
                                  {targetKbId && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void onImportToKb(
                                          item.connectorInstanceId,
                                          targetKbId,
                                          [item.externalResourceId]
                                        ).then(() => setStatusMessage(`Imported "${item.title}" to Knowledge Base.`))
                                      }
                                      className="inline-flex items-center gap-1 rounded border border-border px-2 py-1 hover:bg-accent"
                                    >
                                      <Database className="h-3 w-3" />
                                      <span>Import KB</span>
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {browseNextCursor && (
                      <button
                        type="button"
                        onClick={() => void runBrowse(activeBrowseConnectorId, browseNextCursor)}
                        className="rounded border border-border px-3 py-1 text-xs hover:bg-accent"
                      >
                        Load More
                      </button>
                    )}
                  </div>
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Planned Future Connectors (Phase 8+)
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {connectorCatalog
                    .filter((c) => !c.implemented)
                    .map((p) => (
                      <span
                        key={p.providerKey}
                        className="rounded-md border border-border/60 px-2 py-1 text-[11px] text-muted-foreground"
                      >
                        {p.name} (PLANNED)
                      </span>
                    ))}
                </div>
              </section>
            </>
          )}

          {tab === "plugins" && (
            <>
              <section className="space-y-3 rounded-xl border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold">Plugin Catalog (Curated Local)</h3>
                  <div className="flex flex-wrap gap-1.5">
                    <input
                      value={pluginSearch}
                      onChange={(e) => setPluginSearch(e.target.value)}
                      placeholder="Filter plugins..."
                      className="rounded-md border border-border bg-background px-2.5 py-1 text-xs"
                    />
                    {(["all", "research", "knowledge", "development"] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setPluginCategory(cat)}
                        className={`rounded-md border px-2 py-1 text-[11px] ${
                          pluginCategory === cat
                            ? "border-primary bg-primary/15 text-foreground"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {filteredCatalog.map((p) => (
                    <div key={p.pluginId} className="flex flex-col justify-between rounded-lg border border-border p-3 text-xs">
                      <div className="space-y-1">
                        <div className="font-medium">{p.name}</div>
                        <p className="text-[11px] text-muted-foreground">{p.description}</p>
                        <div className="text-[10px] text-muted-foreground">
                          v{p.version} · {p.category} · Auth: {p.authRequirements.method}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void onInstallPlugin(p.pluginId)}
                        className="mt-2 self-start rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                      >
                        Install Plugin
                      </button>
                    </div>
                  ))}
                </div>
              </section>

              <section className="space-y-3 rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold">Custom Declarative HTTP Integration Builder</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    value={cpName}
                    onChange={(e) => setCpName(e.target.value)}
                    placeholder="Plugin name"
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                  />
                  <input
                    value={cpBaseUrl}
                    onChange={(e) => setCpBaseUrl(e.target.value)}
                    placeholder="Validated Base URL (https://api.example.com)"
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                  />
                  <input
                    value={cpPath}
                    onChange={(e) => setCpPath(e.target.value)}
                    placeholder="Approved relative path (/v1/items)"
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {(["GET", "POST"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCpMethod(m)}
                        className={`rounded border px-2 py-1 text-xs ${
                          cpMethod === m ? "border-primary bg-primary/15" : "border-border text-muted-foreground"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                    {(["none", "bearer_token", "api_key_header"] as const).map((a) => (
                      <button
                        key={a}
                        type="button"
                        onClick={() => setCpAuthMethod(a)}
                        className={`rounded border px-2 py-1 text-xs ${
                          cpAuthMethod === a ? "border-primary bg-primary/15" : "border-border text-muted-foreground"
                        }`}
                      >
                        {a}
                      </button>
                    ))}
                  </div>
                  <input
                    value={cpDesc}
                    onChange={(e) => setCpDesc(e.target.value)}
                    placeholder="Description & tool side-effect notice"
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs sm:col-span-2"
                  />
                  {cpAuthMethod !== "none" && (
                    <input
                      type="password"
                      value={cpCredential}
                      onChange={(e) => setCpCredential(e.target.value)}
                      placeholder="Credential secret"
                      className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs sm:col-span-2"
                    />
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await onCreateCustomPlugin({
                        name: cpName,
                        description: cpDesc || "Custom declarative HTTP integration",
                        baseUrl: cpBaseUrl,
                        authMethod: cpAuthMethod,
                        credential: cpCredential || undefined,
                        pathTemplate: cpPath,
                        method: cpMethod,
                        operationName: "custom_http_call",
                      });
                      setCpName("");
                      setCpCredential("");
                      setStatusMessage("Custom declarative plugin registered (approval-gated by default).");
                    } catch (err) {
                      setStatusMessage(err instanceof Error ? err.message : "Failed");
                    }
                  }}
                  className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                >
                  Create Declarative Plugin
                </button>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Installed Plugins</h3>
                {installedPlugins.map((p) => (
                  <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-xs">
                    <div>
                      <div className="font-medium">
                        {p.name} <span className="text-muted-foreground">v{p.version} ({p.status})</span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">{p.description}</div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void onTogglePlugin(p.id, !p.enabled)}
                        className="rounded border border-border px-2 py-1 hover:bg-accent"
                      >
                        {p.enabled ? "Disable" : "Enable"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onRemovePlugin(p.id)}
                        aria-label={`Remove plugin ${p.name}`}
                        className="rounded border border-border p-1 text-destructive hover:bg-destructive/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </section>
            </>
          )}

          {tab === "mcp" && (
            <>
              <section className="space-y-3 rounded-xl border border-border p-4">
                <h3 className="text-sm font-semibold">Add Remote MCP Server (Streamable HTTP / SSE)</h3>
                <p className="text-[11px] text-muted-foreground">
                  Remote HTTP endpoints only. Local stdio subprocess MCP execution is disabled in this environment.
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    value={mcpName}
                    onChange={(e) => setMcpName(e.target.value)}
                    placeholder="Server name"
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                  />
                  <input
                    value={mcpUrl}
                    onChange={(e) => setMcpUrl(e.target.value)}
                    placeholder="Remote endpoint URL (https://.../mcp)"
                    className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                  />
                  <div className="flex gap-1.5">
                    {(["streamable_http", "sse"] as const).map((tr) => (
                      <button
                        key={tr}
                        type="button"
                        onClick={() => setMcpTransport(tr)}
                        className={`rounded border px-2 py-1 text-xs ${
                          mcpTransport === tr ? "border-primary bg-primary/15" : "border-border text-muted-foreground"
                        }`}
                      >
                        {tr}
                      </button>
                    ))}
                    {(["none", "bearer", "api_key_header"] as const).map((au) => (
                      <button
                        key={au}
                        type="button"
                        onClick={() => setMcpAuthType(au)}
                        className={`rounded border px-2 py-1 text-xs ${
                          mcpAuthType === au ? "border-primary bg-primary/15" : "border-border text-muted-foreground"
                        }`}
                      >
                        {au}
                      </button>
                    ))}
                  </div>
                  {mcpAuthType !== "none" && (
                    <input
                      type="password"
                      value={mcpCredential}
                      onChange={(e) => setMcpCredential(e.target.value)}
                      placeholder="MCP auth token"
                      className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs"
                    />
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await onCreateMcpServer({
                        name: mcpName,
                        endpointUrl: mcpUrl,
                        transport: mcpTransport,
                        authType: mcpAuthType,
                        credential: mcpCredential || undefined,
                      });
                      setMcpName("");
                      setMcpUrl("");
                      setMcpCredential("");
                    } catch (err) {
                      setStatusMessage(err instanceof Error ? err.message : "Failed");
                    }
                  }}
                  className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                >
                  Save MCP Server
                </button>
              </section>

              <section className="space-y-3">
                <h3 className="text-sm font-semibold">MCP Servers & Discovered Tools</h3>
                {mcpServers.map((s) => {
                  const serverTools = mcpTools.filter((t) => t.integrationInstanceId === s.id);
                  return (
                    <div key={s.id} className="space-y-2 rounded-xl border border-border p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="font-medium">
                            {s.name} <span className="text-muted-foreground">({s.status} · {s.transport})</span>
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {s.endpointUrl} · {s.toolCount} tools · {s.resourceCount} resources · {s.promptCount} prompts
                          </div>
                        </div>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void onMcpAction(s.id, "connect")}
                            className="rounded border border-border px-2 py-1 hover:bg-accent"
                          >
                            Connect / Refresh
                          </button>
                          <button
                            type="button"
                            onClick={() => void onMcpAction(s.id, "disconnect")}
                            className="rounded border border-border px-2 py-1 hover:bg-accent"
                          >
                            Disconnect
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteMcpServer(s.id)}
                            aria-label={`Delete MCP server ${s.name}`}
                            className="rounded border border-border p-1 text-destructive hover:bg-destructive/10"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      {s.lastError && <p className="text-[11px] text-amber-400">{s.lastError}</p>}

                      {serverTools.length > 0 && (
                        <div className="space-y-1 border-t border-border/60 pt-2">
                          <div className="text-[11px] font-medium text-muted-foreground">
                            Discovered Tools (require explicit authorization)
                          </div>
                          {serverTools.map((tool) => {
                            const inChat = selectedMcpToolIds.includes(tool.namespacedToolId);
                            return (
                              <div key={tool.id} className="flex flex-wrap items-center justify-between gap-2 py-1">
                                <div>
                                  <span className="font-mono text-[11px]">{tool.namespacedToolId}</span>
                                  <span className="ml-2 text-[11px] text-muted-foreground">{tool.description}</span>
                                </div>
                                <div className="flex gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void onMcpAction(
                                        s.id,
                                        tool.authorized ? "revoke_tool" : "grant_tool",
                                        tool.namespacedToolId
                                      )
                                    }
                                    className={`rounded border px-2 py-0.5 text-[11px] ${
                                      tool.authorized
                                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                                        : "border-border text-muted-foreground"
                                    }`}
                                  >
                                    {tool.authorized ? "Authorized" : "Authorize"}
                                  </button>
                                  {tool.authorized && s.status === "CONNECTED" && (
                                    <button
                                      type="button"
                                      onClick={() => onToggleMcpToolInChat(tool.namespacedToolId)}
                                      className={`rounded border px-2 py-0.5 text-[11px] ${
                                        inChat ? "border-primary bg-primary/15" : "border-border"
                                      }`}
                                    >
                                      {inChat ? "Active in Chat" : "Use in Chat"}
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            </>
          )}

          {tab === "activity" && (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Pending External Action Approvals</h3>
                {pendingApprovals.length === 0 ? (
                  <p className="rounded-lg border border-border p-3 text-xs text-muted-foreground">
                    No pending external action approvals.
                  </p>
                ) : (
                  pendingApprovals.map((app) => (
                    <div key={app.id} className="space-y-1.5 rounded-xl border border-border p-3.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-medium">{app.requestedAction}</span>
                        <span className="rounded border border-border px-1.5 py-0.5 text-[10px]">
                          {app.riskClass}
                        </span>
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Destination: {app.destination || "external"} · Resource: {app.affectedResource || "n/a"} · Side effect: {app.expectedSideEffect}
                      </div>
                      <pre className="overflow-x-auto rounded bg-muted/50 p-2 text-[11px]">
                        {JSON.stringify(app.argumentsJson, null, 2)}
                      </pre>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => void onDecideApproval(app.id, "approve")}
                          className="inline-flex items-center gap-1 rounded bg-primary px-2.5 py-1 text-xs text-primary-foreground"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          <span>Approve Single Use</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDecideApproval(app.id, "deny")}
                          className="rounded border border-border px-2.5 py-1 text-xs text-destructive hover:bg-destructive/10"
                        >
                          Deny
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold">Integration Activity Log</h3>
                {activity.map((ev) => (
                  <div key={ev.id} className="flex items-center justify-between rounded-lg border border-border px-3 py-2 text-xs">
                    <div>
                      <span className="font-medium">{ev.actionType}</span>
                      <span className="ml-2 text-muted-foreground">{ev.summary}</span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                      <Check className="h-3 w-3" />
                      <span>{new Date(ev.createdAt).toLocaleTimeString()}</span>
                    </div>
                  </div>
                ))}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
