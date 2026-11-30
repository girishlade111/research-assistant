import type { PlatformPermission } from "./contracts";
import type { ToolRiskClass } from "./tools";

export const INTEGRATION_SCOPES = ["PERSONAL", "WORKSPACE", "PROJECT"] as const;
export type IntegrationScope = (typeof INTEGRATION_SCOPES)[number];

export const INTEGRATION_CATEGORIES = [
  "PLUGIN",
  "MCP_SERVER",
  "OAUTH_CONNECTOR",
  "API_KEY_CONNECTOR",
  "CUSTOM_HTTP_CONNECTOR",
  "BUILTIN_INTEGRATION",
] as const;
export type IntegrationCategory = (typeof INTEGRATION_CATEGORIES)[number];

export const INTEGRATION_LIFECYCLE_STATES = [
  "NOT_CONFIGURED",
  "CONFIGURED",
  "CONNECTING",
  "CONNECTED",
  "DEGRADED",
  "DISCONNECTED",
  "DISABLED",
  "AUTH_EXPIRED",
  "ERROR",
  "ARCHIVED",
] as const;
export type IntegrationLifecycleState = (typeof INTEGRATION_LIFECYCLE_STATES)[number];

export const INTEGRATION_ERROR_CODES = [
  "NOT_CONFIGURED",
  "AUTH_REQUIRED",
  "AUTH_EXPIRED",
  "INSUFFICIENT_SCOPE",
  "PERMISSION_DENIED",
  "RESOURCE_NOT_FOUND",
  "RATE_LIMITED",
  "PROVIDER_UNAVAILABLE",
  "INVALID_RESPONSE",
  "CONNECTION_TIMEOUT",
  "NETWORK_ERROR",
  "UNSUPPORTED_OPERATION",
  "APPROVAL_REQUIRED",
  "BUDGET_EXHAUSTED",
] as const;
export type IntegrationErrorCode = (typeof INTEGRATION_ERROR_CODES)[number];

export const CONNECTOR_PROVIDER_KEYS = [
  // Google Workspace
  "google_drive",
  "google_docs",
  "google_sheets",
  "gmail",
  "google_calendar",
  "google_slides",
  // Microsoft 365
  "microsoft_onedrive",
  "microsoft_sharepoint",
  "microsoft_outlook_mail",
  "microsoft_outlook_calendar",
  "microsoft_word",
  "microsoft_excel",
  "microsoft_teams",
  // Core SaaS / Dev / Knowledge
  "notion",
  "github",
  "slack",
  "openai_resources",
  "custom_http",
] as const;
export type ConnectorProviderKey = (typeof CONNECTOR_PROVIDER_KEYS)[number];

export const PLANNED_CONNECTOR_KEYS = [
  "dropbox",
  "box",
  "confluence",
  "jira",
  "linear",
  "airtable",
  "obsidian_import",
  "rss_atom",
  "webhook_receiver",
] as const;
export type PlannedConnectorKey = (typeof PLANNED_CONNECTOR_KEYS)[number];

export const PLUGIN_AUTH_METHODS = ["none", "api_key_header", "bearer_token", "oauth2"] as const;
export type PluginAuthMethod = (typeof PLUGIN_AUTH_METHODS)[number];

export interface PluginConfigFieldSpec {
  key: string;
  label: string;
  type: "string" | "number" | "boolean" | "enum";
  required?: boolean;
  secret?: boolean;
  description?: string;
  options?: string[];
  defaultValue?: string | number | boolean;
}

export interface PluginHttpOperationSpec {
  id: string;
  name: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Relative path appended strictly onto the validated manifest baseUrl */
  pathTemplate: string;
  inputSchema: Record<string, unknown>;
  bodySchema?: Record<string, unknown>;
  responseExtractPath?: string;
  riskClass: ToolRiskClass;
  sideEffect: "none" | "local_state" | "external_state";
  requiresApprovalByDefault: boolean;
  timeoutMs: number;
  maxResponseBytes: number;
}

export interface PluginManifestContract {
  manifestVersion: "resagent-plugin-v1";
  pluginId: string;
  name: string;
  description: string;
  version: string;
  author: {
    name: string;
    url?: string;
  };
  category:
    | "research"
    | "productivity"
    | "knowledge"
    | "development"
    | "documents"
    | "communication"
    | "custom";
  icon: string;
  requiredAppVersion: string;
  scopeSupport: IntegrationScope[];
  configSchema: PluginConfigFieldSpec[];
  authRequirements: {
    method: PluginAuthMethod;
    headerName?: string;
    oauthProviderKey?: ConnectorProviderKey;
    requiredScopes?: string[];
  };
  requestedPermissions: PlatformPermission[];
  resourceCapabilities: Array<"browse" | "search" | "read" | "write" | "sync" | "knowledge_import">;
  networkDestinations: string[];
  baseUrl?: string;
  sideEffectClassifications: ToolRiskClass[];
  executionLimits: {
    timeoutMs: number;
    maxResponseBytes: number;
    maxCallsPerExecution: number;
  };
  dependencies: string[];
  compatibility: {
    minSchemaVersion: number;
    requiresDocker?: boolean;
    supportedTransports?: string[];
  };
  builtinAdapterId?: string;
  httpOperations?: PluginHttpOperationSpec[];
}

export interface InstalledPluginRecord {
  id: string;
  pluginId: string;
  ownerScope: string;
  ownerActorId: string;
  scope: IntegrationScope;
  workspaceId?: string;
  projectId?: string;
  category: IntegrationCategory;
  name: string;
  description: string;
  version: string;
  isBuiltin: boolean;
  enabled: boolean;
  favorite: boolean;
  status: IntegrationLifecycleState;
  manifest: PluginManifestContract;
  config: Record<string, string | number | boolean>;
  grantedPermissions: PlatformPermission[];
  hasCredential: boolean;
  credentialHint?: string;
  lastError?: string;
  lastCheckedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface PluginVersionRecord {
  id: string;
  installedPluginId: string;
  ownerScope: string;
  version: string;
  manifest: PluginManifestContract;
  changeNote?: string;
  createdAt: string;
}

export interface PluginExportBundle {
  format: "resagent-plugin-v1";
  exportedAt: string;
  manifest: PluginManifestContract;
  nonSecretConfig: Record<string, string | number | boolean>;
}

// ── MCP Contracts ──────────────────────────────────────────────

export const MCP_TRANSPORTS = ["streamable_http", "sse", "stdio_unsupported"] as const;
export type McpTransportType = (typeof MCP_TRANSPORTS)[number];

export const MCP_AUTH_TYPES = ["none", "bearer", "api_key_header", "oauth2"] as const;
export type McpAuthType = (typeof MCP_AUTH_TYPES)[number];

export interface McpServerRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  scope: IntegrationScope;
  workspaceId?: string;
  projectId?: string;
  name: string;
  description: string;
  endpointUrl: string;
  transport: McpTransportType;
  authType: McpAuthType;
  authHeaderName?: string;
  allowedHeaders: string[];
  enabled: boolean;
  status: IntegrationLifecycleState;
  protocolVersion?: string;
  serverInfo?: { name?: string; version?: string };
  negotiatedCapabilities: {
    tools: boolean;
    resources: boolean;
    prompts: boolean;
    logging: boolean;
  };
  toolCount: number;
  resourceCount: number;
  promptCount: number;
  hasCredential: boolean;
  credentialHint?: string;
  lastError?: string;
  lastConnectedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpDiscoveredToolRecord {
  id: string;
  integrationInstanceId: string;
  serverName: string;
  originalToolName: string;
  namespacedToolId: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  riskClass: ToolRiskClass;
  requiredPermission: PlatformPermission;
  authorized: boolean;
  available: boolean;
  schemaFingerprint: string;
  createdAt: string;
  updatedAt: string;
}

export interface McpResourceRecord {
  uri: string;
  name: string;
  title?: string;
  description?: string;
  mimeType?: string;
  sizeBytes?: number;
  isTemplate?: boolean;
}

export interface McpPromptRecord {
  name: string;
  title?: string;
  description?: string;
  arguments: Array<{
    name: string;
    description?: string;
    required?: boolean;
  }>;
}

// ── Connectors & OAuth Contracts ───────────────────────────────

export interface ConnectorCatalogEntry {
  providerKey: ConnectorProviderKey | PlannedConnectorKey;
  name: string;
  family: "google_workspace" | "microsoft_365" | "productivity" | "developer" | "ai" | "custom" | "planned";
  description: string;
  authMode: "oauth2" | "api_key" | "bearer" | "none" | "planned";
  implemented: boolean;
  plannedPhase?: number;
  oauthConfiguredByEnv?: boolean;
  defaultScopes: string[];
  optionalWriteScopes: string[];
  supportedOperations: string[];
  unsupportedNotes?: string[];
}

export interface OAuthAuthorizationSessionRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  providerKey: ConnectorProviderKey;
  connectorInstanceId: string;
  redirectUri: string;
  requestedScopes: string[];
  codeChallengeMethod: "S256";
  status: "PENDING" | "COMPLETED" | "EXPIRED" | "REJECTED";
  expiresAt: string;
  createdAt: string;
}

export interface ConnectorInstanceRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  scope: IntegrationScope;
  workspaceId?: string;
  projectId?: string;
  providerKey: ConnectorProviderKey;
  category: IntegrationCategory;
  name: string;
  accountLabel?: string;
  externalAccountId?: string;
  baseUrl?: string;
  allowedPaths?: string[];
  authMode: "oauth2" | "api_key" | "bearer" | "none";
  grantedScopes: string[];
  enabled: boolean;
  status: IntegrationLifecycleState;
  hasCredential: boolean;
  credentialHint?: string;
  tokenExpiresAt?: string;
  lastError?: string;
  lastErrorCode?: IntegrationErrorCode;
  lastSuccessAt?: string;
  lastSyncedAt?: string;
  syncCursor?: string;
  capabilities: string[];
  metadata: Record<string, string | number | boolean | null>;
  createdAt: string;
  updatedAt: string;
}

export interface ExternalResourceRef {
  connectorInstanceId: string;
  providerKey: ConnectorProviderKey | "mcp";
  externalResourceId: string;
  resourceType:
    | "file"
    | "folder"
    | "document"
    | "spreadsheet"
    | "presentation"
    | "email"
    | "calendar_event"
    | "page"
    | "database"
    | "repository"
    | "issue"
    | "pull_request"
    | "channel"
    | "message"
    | "api_file"
    | "vector_store"
    | "mcp_resource";
  title: string;
  url?: string;
  mimeType?: string;
  revision?: string;
  modifiedAt?: string;
  retrievedAt: string;
  accessScope: IntegrationScope;
  parentId?: string;
  isFolder?: boolean;
  sizeBytes?: number;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ExternalResourceContent {
  resource: ExternalResourceRef;
  textContent: string;
  contentHash: string;
  truncated: boolean;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ExternalResourceListResult {
  items: ExternalResourceRef[];
  nextCursor: string | null;
}

export interface ConnectorPermissionGrantRecord {
  id: string;
  ownerScope: string;
  integrationId: string;
  scope: IntegrationScope;
  workspaceId?: string;
  projectId?: string;
  toolOrActionId: string;
  granted: boolean;
  grantedByActorId: string;
  schemaFingerprint?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorSyncJobRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  connectorInstanceId: string;
  kbId: string;
  projectId?: string;
  mode: "manual_selected" | "folder" | "incremental";
  status: "QUEUED" | "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED" | "CANCELLED";
  cursorBefore?: string;
  cursorAfter?: string;
  itemsProcessed: number;
  itemsIndexed: number;
  itemsUnchanged: number;
  itemsDeleted: number;
  itemsErrored: number;
  errorMessage?: string;
  startedAt?: string;
  completedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConnectorSyncItemRecord {
  id: string;
  syncJobId: string;
  connectorInstanceId: string;
  kbId: string;
  externalResourceId: string;
  knowledgeDocumentId?: string;
  revision?: string;
  contentHash?: string;
  status: "INDEXED" | "UNCHANGED" | "DELETED_AT_SOURCE" | "REVOKED" | "PROVIDER_ERROR";
  errorMessage?: string;
  updatedAt: string;
}

export interface IntegrationActivityRecord {
  id: string;
  ownerScope: string;
  integrationId?: string;
  connectorInstanceId?: string;
  mcpServerId?: string;
  actionType: string;
  status: "ok" | "error" | "approval_required" | "revoked";
  durationMs?: number;
  summary: string;
  safeMetadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

// ── Phase 8 Automation Extension Hooks ─────────────────────────

export interface ScheduledSyncContract {
  connectorInstanceId: string;
  kbId: string;
  cronExpression?: string;
  enabled: boolean;
}

export interface ScheduledAutomationHook {
  hookId: string;
  targetType: "connector_sync" | "artifact_export" | "report_delivery" | "webhook";
  requiresApproval: boolean;
}
