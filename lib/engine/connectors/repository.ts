import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor, CapabilityStatus, IntegrationAdapter } from "../../core/contracts";
import type {
  ConnectorCatalogEntry,
  ConnectorInstanceRecord,
  ConnectorProviderKey,
  ExternalResourceContent,
  ExternalResourceListResult,
  ExternalResourceRef,
  IntegrationActivityRecord,
  IntegrationErrorCode,
  IntegrationLifecycleState,
  IntegrationScope,
} from "../../core/integrations";
import { ResearchError } from "../errors";
import { getApplicationEventBus } from "../events/bus";
import { getIntegrationDbHandle, SqliteIntegrationCredentialStore } from "../integrations/credentials";
import {
  classifyHttpStatusToIntegrationError,
  executeValidatedIntegrationFetch,
  validateIntegrationBaseUrlSync,
} from "../integrations/http";
import { OAuthAuthorizationService } from "../integrations/oauth";
import {
  listConnectorResourcesAdapter,
  readConnectorResourceAdapter,
  testConnectorAdapter,
} from "./adapters";
import { CONNECTOR_CATALOG } from "./catalog";

interface ConnectorRow {
  id: string;
  owner_scope: string;
  owner_actor_id: string;
  scope: IntegrationScope;
  workspace_id: string | null;
  project_id: string | null;
  provider_key: ConnectorProviderKey;
  category: ConnectorInstanceRecord["category"];
  name: string;
  account_label: string | null;
  external_account_id: string | null;
  base_url: string | null;
  allowed_paths_json: string;
  auth_mode: ConnectorInstanceRecord["authMode"];
  granted_scopes_json: string;
  enabled: number;
  status: IntegrationLifecycleState;
  has_credential: number;
  credential_hint: string | null;
  token_expires_at: string | null;
  last_error: string | null;
  last_error_code: IntegrationErrorCode | null;
  last_success_at: string | null;
  last_synced_at: string | null;
  sync_cursor: string | null;
  capabilities_json: string;
  metadata_json: string;
  created_at: string;
  updated_at: string;
}

function rowToConnector(row: ConnectorRow): ConnectorInstanceRecord {
  return {
    id: row.id,
    ownerScope: row.owner_scope,
    ownerActorId: row.owner_actor_id,
    scope: row.scope,
    ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    providerKey: row.provider_key,
    category: row.category,
    name: row.name,
    ...(row.account_label ? { accountLabel: row.account_label } : {}),
    ...(row.external_account_id ? { externalAccountId: row.external_account_id } : {}),
    ...(row.base_url ? { baseUrl: row.base_url } : {}),
    allowedPaths: JSON.parse(row.allowed_paths_json) as string[],
    authMode: row.auth_mode,
    grantedScopes: JSON.parse(row.granted_scopes_json) as string[],
    enabled: row.enabled === 1,
    status: row.status,
    hasCredential: row.has_credential === 1,
    ...(row.credential_hint ? { credentialHint: row.credential_hint } : {}),
    ...(row.token_expires_at ? { tokenExpiresAt: row.token_expires_at } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    ...(row.last_error_code ? { lastErrorCode: row.last_error_code } : {}),
    ...(row.last_success_at ? { lastSuccessAt: row.last_success_at } : {}),
    ...(row.last_synced_at ? { lastSyncedAt: row.last_synced_at } : {}),
    ...(row.sync_cursor ? { syncCursor: row.sync_cursor } : {}),
    capabilities: JSON.parse(row.capabilities_json) as string[],
    metadata: JSON.parse(row.metadata_json) as Record<string, string | number | boolean | null>,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class SqliteConnectorRepository {
  private readonly db: DatabaseSync;
  readonly credStore: SqliteIntegrationCredentialStore;
  readonly oauthService: OAuthAuthorizationService;

  constructor(db?: DatabaseSync) {
    this.db = getIntegrationDbHandle(db);
    this.credStore = new SqliteIntegrationCredentialStore(this.db);
    this.oauthService = new OAuthAuthorizationService(this.db, this.credStore);
  }

  listCatalog(): ConnectorCatalogEntry[] {
    return CONNECTOR_CATALOG;
  }

  asIntegrationAdapter(actor: AuthenticatedActor, connectorId: string): IntegrationAdapter | null {
    const conn = this.getConnector(actor, connectorId);
    if (!conn) return null;
    const entry = CONNECTOR_CATALOG.find((c) => c.providerKey === conn.providerKey);
    return {
      id: conn.id,
      name: conn.name,
      capabilities: conn.capabilities,
      authRequired: conn.authMode !== "none",
      allowedActions: entry?.supportedOperations ?? [],
      requiredPermissions: ["tools:invoke"],
      checkHealth: async () => ({
        status: (conn.status === "CONNECTED" ? "AVAILABLE" : conn.status === "NOT_CONFIGURED" ? "NOT_CONFIGURED" : "DEGRADED") as CapabilityStatus,
        detail: conn.lastError ?? conn.status,
      }),
    };
  }

  listConnectors(
    actor: AuthenticatedActor,
    filters?: {
      scope?: IntegrationScope;
      projectId?: string;
      workspaceId?: string;
      providerKey?: ConnectorProviderKey;
    }
  ): ConnectorInstanceRecord[] {
    const clauses = ["owner_scope = ?", "status != 'ARCHIVED'"];
    const args: Array<string> = [actor.ownerScope];
    if (filters?.scope) {
      clauses.push("scope = ?");
      args.push(filters.scope);
    }
    if (filters?.projectId) {
      clauses.push("(project_id = ? OR scope IN ('PERSONAL', 'WORKSPACE'))");
      args.push(filters.projectId);
    }
    if (filters?.workspaceId) {
      clauses.push("(workspace_id = ? OR scope = 'PERSONAL')");
      args.push(filters.workspaceId);
    }
    if (filters?.providerKey) {
      clauses.push("provider_key = ?");
      args.push(filters.providerKey);
    }
    const rows = this.db
      .prepare(`SELECT * FROM connector_instances WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC`)
      .all(...args) as unknown as ConnectorRow[];
    return rows.map(rowToConnector);
  }

  getConnector(actor: AuthenticatedActor, connectorId: string): ConnectorInstanceRecord | null {
    const row = this.db
      .prepare("SELECT * FROM connector_instances WHERE owner_scope = ? AND id = ?")
      .get(actor.ownerScope, connectorId) as unknown as ConnectorRow | undefined;
    return row ? rowToConnector(row) : null;
  }

  assertConnectorInScope(
    actor: AuthenticatedActor,
    connectorId: string,
    context?: { projectId?: string; workspaceId?: string; allowedConnectorIds?: string[] }
  ): ConnectorInstanceRecord {
    const conn = this.getConnector(actor, connectorId);
    if (!conn) {
      throw new ResearchError("Connector instance not found or unauthorized", "unauthorized", {
        statusCode: 404,
      });
    }
    if (conn.scope === "PROJECT" && context?.projectId && conn.projectId !== context.projectId) {
      throw new ResearchError(
        `Connector "${conn.name}" is scoped to project ${conn.projectId} and cannot access project ${context.projectId}`,
        "unauthorized",
        { statusCode: 403 }
      );
    }
    if (conn.scope === "PROJECT" && !context?.projectId && conn.projectId) {
      // Allow direct management APIs without context.projectId, but enforce projectId match whenever provided
    }
    if (conn.scope === "WORKSPACE" && context?.workspaceId && conn.workspaceId !== context.workspaceId) {
      throw new ResearchError("Cross-workspace connector access denied", "unauthorized", { statusCode: 403 });
    }
    if (context?.allowedConnectorIds && !context.allowedConnectorIds.includes(conn.id)) {
      throw new ResearchError("Project policy restricts access to this connector", "unauthorized", {
        statusCode: 403,
      });
    }
    return conn;
  }

  createConnector(
    actor: AuthenticatedActor,
    input: {
      providerKey: ConnectorProviderKey;
      scope: IntegrationScope;
      workspaceId?: string;
      projectId?: string;
      name: string;
      accountLabel?: string;
      baseUrl?: string;
      allowedPaths?: string[];
      authMode?: ConnectorInstanceRecord["authMode"];
      credential?: string;
      refreshToken?: string;
      grantedScopes?: string[];
    }
  ): ConnectorInstanceRecord {
    const catalogEntry = CONNECTOR_CATALOG.find((c) => c.providerKey === input.providerKey);
    if (!catalogEntry || !catalogEntry.implemented) {
      throw new ResearchError(`Connector "${input.providerKey}" is not implemented`, "invalid_request", {
        statusCode: 400,
      });
    }
    if (input.scope === "PROJECT" && !input.projectId) {
      throw new ResearchError("projectId is required for PROJECT-scoped connectors", "invalid_request", {
        statusCode: 400,
      });
    }
    if (input.baseUrl) {
      validateIntegrationBaseUrlSync(input.baseUrl);
    }

    const id = `conn_${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const authMode: ConnectorInstanceRecord["authMode"] =
      input.authMode ??
      (catalogEntry.authMode === "oauth2" || catalogEntry.authMode === "api_key" || catalogEntry.authMode === "bearer"
        ? catalogEntry.authMode
        : "none");

    const category: ConnectorInstanceRecord["category"] =
      input.providerKey === "custom_http"
        ? "CUSTOM_HTTP_CONNECTOR"
        : authMode === "oauth2"
          ? "OAUTH_CONNECTOR"
          : "API_KEY_CONNECTOR";

    let hasCredential = false;
    let credentialHint: string | null = null;
    if (input.credential?.trim()) {
      const saved = this.credStore.saveSecret(actor, {
        targetKind: "connector",
        targetId: id,
        credentialType:
          authMode === "oauth2" ? "oauth_access" : authMode === "api_key" ? "api_key" : "bearer_token",
        plaintext: input.credential.trim(),
      });
      hasCredential = true;
      credentialHint = saved.keyHint;
    }
    if (input.refreshToken?.trim()) {
      this.credStore.saveSecret(actor, {
        targetKind: "connector",
        targetId: id,
        credentialType: "oauth_refresh",
        plaintext: input.refreshToken.trim(),
      });
    }

    // Never mark CONNECTED merely because credentials or config are stored! Wait for explicit verified test or OAuth exchange.
    const status: IntegrationLifecycleState =
      authMode === "none"
        ? "CONFIGURED"
        : hasCredential
          ? "CONFIGURED"
          : "NOT_CONFIGURED";

    const grantedScopes = input.grantedScopes ?? catalogEntry.defaultScopes;

    this.db
      .prepare(
        `INSERT INTO connector_instances (
          id, owner_scope, owner_actor_id, scope, workspace_id, project_id, provider_key, category,
          name, account_label, base_url, allowed_paths_json, auth_mode, granted_scopes_json,
          enabled, status, has_credential, credential_hint, capabilities_json, metadata_json,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        actor.actorId,
        input.scope,
        input.workspaceId ?? null,
        input.projectId ?? null,
        input.providerKey,
        category,
        input.name,
        input.accountLabel ?? null,
        input.baseUrl ?? null,
        JSON.stringify(input.allowedPaths ?? []),
        authMode,
        JSON.stringify(grantedScopes),
        status,
        hasCredential ? 1 : 0,
        credentialHint,
        JSON.stringify(catalogEntry.supportedOperations),
        JSON.stringify({}),
        now,
        now
      );

    this.recordActivity(actor, {
      connectorInstanceId: id,
      actionType: "connector.created",
      status: "ok",
      summary: `Created connector "${input.name}" (${input.providerKey}, status=${status})`,
    });
    return this.getConnector(actor, id)!;
  }

  updateConnector(
    actor: AuthenticatedActor,
    connectorId: string,
    patch: {
      name?: string;
      accountLabel?: string;
      enabled?: boolean;
      credential?: string;
      refreshToken?: string;
      grantedScopes?: string[];
    }
  ): ConnectorInstanceRecord {
    const existing = this.getConnector(actor, connectorId);
    if (!existing) {
      throw new ResearchError("Connector instance not found", "invalid_request", { statusCode: 404 });
    }
    const now = new Date().toISOString();
    let hasCredential = existing.hasCredential;
    let credentialHint = existing.credentialHint ?? null;
    let status = existing.status;

    if (patch.credential?.trim()) {
      const saved = this.credStore.saveSecret(actor, {
        targetKind: "connector",
        targetId: connectorId,
        credentialType:
          existing.authMode === "oauth2"
            ? "oauth_access"
            : existing.authMode === "api_key"
              ? "api_key"
              : "bearer_token",
        plaintext: patch.credential.trim(),
      });
      hasCredential = true;
      credentialHint = saved.keyHint;
      status = "CONFIGURED";
    }
    if (patch.refreshToken?.trim()) {
      this.credStore.saveSecret(actor, {
        targetKind: "connector",
        targetId: connectorId,
        credentialType: "oauth_refresh",
        plaintext: patch.refreshToken.trim(),
      });
    }

    const enabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    if (!enabled) status = "DISABLED";
    else if (status === "DISABLED") status = hasCredential ? "CONFIGURED" : "NOT_CONFIGURED";

    this.db
      .prepare(
        `UPDATE connector_instances
         SET name = ?, account_label = ?, enabled = ?, status = ?, has_credential = ?, credential_hint = ?,
             granted_scopes_json = ?, updated_at = ?
         WHERE owner_scope = ? AND id = ?`
      )
      .run(
        patch.name ?? existing.name,
        patch.accountLabel !== undefined ? patch.accountLabel : existing.accountLabel ?? null,
        enabled ? 1 : 0,
        status,
        hasCredential ? 1 : 0,
        credentialHint,
        JSON.stringify(patch.grantedScopes ?? existing.grantedScopes),
        now,
        actor.ownerScope,
        connectorId
      );

    return this.getConnector(actor, connectorId)!;
  }

  async resolveAccessToken(actor: AuthenticatedActor, conn: ConnectorInstanceRecord): Promise<string | undefined> {
    if (conn.authMode === "none") return undefined;
    const credType =
      conn.authMode === "oauth2"
        ? "oauth_access"
        : conn.authMode === "api_key"
          ? "api_key"
          : "bearer_token";
    const secret = this.credStore.getSecret(actor, {
      targetKind: "connector",
      targetId: conn.id,
      credentialType: credType,
    });
    if (!secret) {
      throw new ResearchError(`Connector "${conn.name}" is not authenticated`, "provider_auth", {
        statusCode: 401,
      });
    }
    if (conn.authMode === "oauth2" && conn.tokenExpiresAt) {
      const expiresMs = Date.parse(conn.tokenExpiresAt);
      if (Number.isFinite(expiresMs) && expiresMs - Date.now() < 60_000) {
        return this.oauthService.refreshAccessToken(actor, conn.id, conn.providerKey);
      }
    }
    return secret.plaintext;
  }

  async testConnection(
    actor: AuthenticatedActor,
    connectorId: string,
    signal?: AbortSignal
  ): Promise<ConnectorInstanceRecord> {
    const conn = this.getConnector(actor, connectorId);
    if (!conn) {
      throw new ResearchError("Connector instance not found", "invalid_request", { statusCode: 404 });
    }
    if (!conn.enabled) {
      throw new ResearchError("Connector is disabled", "invalid_request", { statusCode: 400 });
    }

    const started = Date.now();
    const now = new Date().toISOString();
    try {
      const token = await this.resolveAccessToken(actor, conn);
      const res = await testConnectorAdapter({ instance: conn, accessToken: token, signal });
      this.db
        .prepare(
          `UPDATE connector_instances
           SET status = 'CONNECTED', account_label = COALESCE(?, account_label), external_account_id = COALESCE(?, external_account_id),
               last_error = NULL, last_error_code = NULL, last_success_at = ?, updated_at = ?
           WHERE owner_scope = ? AND id = ?`
        )
        .run(
          res.accountLabel ?? null,
          res.externalAccountId ?? null,
          now,
          now,
          actor.ownerScope,
          connectorId
        );
      this.recordActivity(actor, {
        connectorInstanceId: connectorId,
        actionType: "connector.tested",
        status: "ok",
        durationMs: Date.now() - started,
        summary: res.detail,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Connector test failed";
      const code =
        err instanceof ResearchError && err.statusCode === 401
          ? "AUTH_EXPIRED"
          : err instanceof ResearchError && err.statusCode === 403
            ? "INSUFFICIENT_SCOPE"
            : "PROVIDER_UNAVAILABLE";
      const nextStatus: IntegrationLifecycleState = code === "AUTH_EXPIRED" ? "AUTH_EXPIRED" : "ERROR";
      this.db
        .prepare(
          `UPDATE connector_instances
           SET status = ?, last_error = ?, last_error_code = ?, updated_at = ?
           WHERE owner_scope = ? AND id = ?`
        )
        .run(nextStatus, msg, code, now, actor.ownerScope, connectorId);
      this.recordActivity(actor, {
        connectorInstanceId: connectorId,
        actionType: "connector.test_failed",
        status: "error",
        durationMs: Date.now() - started,
        summary: msg,
      });
    }
    return this.getConnector(actor, connectorId)!;
  }

  async browseResources(
    actor: AuthenticatedActor,
    connectorId: string,
    params: {
      cursor?: string;
      folderId?: string;
      query?: string;
      limit?: number;
      projectId?: string;
      allowedConnectorIds?: string[];
      signal?: AbortSignal;
    }
  ): Promise<ExternalResourceListResult> {
    const conn = this.assertConnectorInScope(actor, connectorId, {
      projectId: params.projectId,
      allowedConnectorIds: params.allowedConnectorIds,
    });
    if (!conn.enabled || conn.status === "DISCONNECTED" || conn.status === "ARCHIVED") {
      throw new ResearchError(`Connector "${conn.name}" is disconnected or disabled`, "invalid_request", {
        statusCode: 400,
      });
    }
    const token = await this.resolveAccessToken(actor, conn);
    const result = await listConnectorResourcesAdapter(
      { instance: conn, accessToken: token, signal: params.signal },
      params
    );

    const now = new Date().toISOString();
    for (const item of result.items) {
      this.upsertResourceRef(actor, item);
    }
    this.db
      .prepare("UPDATE connector_instances SET last_success_at = ?, updated_at = ? WHERE owner_scope = ? AND id = ?")
      .run(now, now, actor.ownerScope, connectorId);

    this.recordActivity(actor, {
      connectorInstanceId: connectorId,
      actionType: params.query ? "connector.search" : "connector.browse",
      status: "ok",
      summary: `Listed ${result.items.length} resource(s) from "${conn.name}"`,
    });
    return result;
  }

  async readResource(
    actor: AuthenticatedActor,
    connectorId: string,
    externalResourceId: string,
    context?: { projectId?: string; allowedConnectorIds?: string[]; signal?: AbortSignal }
  ): Promise<ExternalResourceContent> {
    const conn = this.assertConnectorInScope(actor, connectorId, context);
    if (!conn.enabled || conn.status === "DISCONNECTED" || conn.status === "ARCHIVED") {
      throw new ResearchError(`Connector "${conn.name}" is disconnected or disabled`, "unauthorized", {
        statusCode: 403,
      });
    }
    const token = await this.resolveAccessToken(actor, conn);
    const content = await readConnectorResourceAdapter(
      { instance: conn, accessToken: token, signal: context?.signal },
      externalResourceId
    );
    this.upsertResourceRef(actor, content.resource);
    this.recordActivity(actor, {
      connectorInstanceId: connectorId,
      actionType: "connector.read_resource",
      status: "ok",
      summary: `Retrieved resource "${content.resource.title}" (${externalResourceId})`,
    });
    return content;
  }

  async executeApprovedWriteOperation(
    actor: AuthenticatedActor,
    connectorId: string,
    params: {
      operation: string;
      payload: Record<string, unknown>;
      projectId?: string;
      signal?: AbortSignal;
    }
  ): Promise<{ executed: boolean; providerKey: ConnectorProviderKey; operation: string; response: unknown }> {
    const conn = this.assertConnectorInScope(actor, connectorId, { projectId: params.projectId });
    if (!conn.enabled || conn.status === "DISCONNECTED" || conn.status === "ARCHIVED") {
      throw new ResearchError(`Connector "${conn.name}" cannot perform writes while disconnected`, "unauthorized", {
        statusCode: 403,
      });
    }
    const token = await this.resolveAccessToken(actor, conn);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };

    let targetUrl = "";
    if (conn.providerKey === "slack" && params.operation === "post_message") {
      targetUrl = "https://slack.com/api/chat.postMessage";
    } else if (conn.providerKey === "notion" && params.operation === "create_page") {
      targetUrl = "https://api.notion.com/v1/pages";
      headers["Notion-Version"] = "2022-06-28";
    } else if (conn.providerKey === "github" && params.operation === "create_issue") {
      const owner = String(params.payload.owner ?? "");
      const repo = String(params.payload.repo ?? "");
      targetUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`;
      headers["Accept"] = "application/vnd.github+json";
      headers["X-GitHub-Api-Version"] = "2022-11-28";
      headers["User-Agent"] = "ResAgent/0.7";
    } else if (conn.providerKey === "gmail" && params.operation === "send_email") {
      targetUrl = "https://gmail.googleapis.com/gmail/v1/users/me/messages/send";
    } else if (conn.providerKey === "google_calendar" && params.operation === "create_event") {
      targetUrl = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
    } else {
      throw new ResearchError(
        `Write operation "${params.operation}" not supported by connector "${conn.providerKey}"`,
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const res = await executeValidatedIntegrationFetch(targetUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(params.payload),
      signal: params.signal,
    });
    if (res.status < 200 || res.status >= 300) {
      const code = classifyHttpStatusToIntegrationError(res.status);
      throw new ResearchError(`External write failed (${res.status}, ${code})`, "worker_failure", {
        statusCode: res.status >= 500 ? 502 : res.status,
      });
    }

    let responseData: unknown = res.text;
    try {
      responseData = JSON.parse(res.text);
    } catch {
      // ignore non-JSON body
    }

    this.recordActivity(actor, {
      connectorInstanceId: connectorId,
      actionType: `connector.write.${params.operation}`,
      status: "ok",
      summary: `Executed approved external write "${params.operation}" via "${conn.name}"`,
    });

    return {
      executed: true,
      providerKey: conn.providerKey,
      operation: params.operation,
      response: responseData,
    };
  }

  async disconnectAndRevoke(actor: AuthenticatedActor, connectorId: string): Promise<ConnectorInstanceRecord> {
    const conn = this.getConnector(actor, connectorId);
    if (!conn) {
      throw new ResearchError("Connector instance not found", "invalid_request", { statusCode: 404 });
    }
    if (conn.authMode === "oauth2") {
      await this.oauthService.revokeAndDisconnect(actor, connectorId, conn.providerKey);
    } else {
      this.credStore.deleteTargetSecrets(actor, "connector", connectorId);
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE connector_instances
           SET status = 'DISCONNECTED', has_credential = 0, credential_hint = NULL, updated_at = ?
           WHERE owner_scope = ? AND id = ?`
        )
        .run(now, actor.ownerScope, connectorId);
    }

    // Security requirement (Section 28 & 53): Prevent retrieved knowledge retrieval from bypassed revoked connectors!
    const syncRows = this.db
      .prepare(
        `SELECT knowledge_document_id FROM connector_sync_items
         WHERE owner_scope = ? AND connector_instance_id = ? AND knowledge_document_id IS NOT NULL`
      )
      .all(actor.ownerScope, connectorId) as Array<{ knowledge_document_id: string }>;

    const now = new Date().toISOString();
    for (const r of syncRows) {
      this.db
        .prepare(
          `UPDATE knowledge_documents
           SET extraction_status = 'BLOCKED', error_message = 'Connector access revoked or disconnected', updated_at = ?
           WHERE owner_scope = ? AND id = ?`
        )
        .run(now, actor.ownerScope, r.knowledge_document_id);
      // Clear cached FTS5 entries so keyword search also stops matching revoked content
      try {
        this.db.prepare("DELETE FROM knowledge_chunks_fts WHERE document_id = ?").run(r.knowledge_document_id);
      } catch {
        // FTS5 optional
      }
      this.db.prepare("DELETE FROM knowledge_chunks WHERE document_id = ?").run(r.knowledge_document_id);
      this.db.prepare("DELETE FROM knowledge_embeddings WHERE document_id = ?").run(r.knowledge_document_id);
    }
    this.db
      .prepare(
        `UPDATE connector_sync_items SET status = 'REVOKED', updated_at = ?
         WHERE owner_scope = ? AND connector_instance_id = ?`
      )
      .run(now, actor.ownerScope, connectorId);

    this.recordActivity(actor, {
      connectorInstanceId: connectorId,
      actionType: "connector.disconnected_and_revoked",
      status: "revoked",
      summary: `Disconnected "${conn.name}" and invalidated ${syncRows.length} indexed connector document(s)`,
    });
    getApplicationEventBus().emit({
      eventType: "connector.revoked",
      resourceId: connectorId,
      actorScope: actor.ownerScope,
      payload: { invalidatedDocuments: syncRows.length },
    });

    return this.getConnector(actor, connectorId)!;
  }

  deleteConnector(actor: AuthenticatedActor, connectorId: string): boolean {
    const conn = this.getConnector(actor, connectorId);
    if (!conn) return false;
    this.credStore.deleteTargetSecrets(actor, "connector", connectorId);
    const info = this.db
      .prepare("DELETE FROM connector_instances WHERE owner_scope = ? AND id = ?")
      .run(actor.ownerScope, connectorId);
    return Number(info.changes ?? 0) > 0;
  }

  listActivity(actor: AuthenticatedActor, limit = 40): IntegrationActivityRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM integration_activity WHERE owner_scope = ? ORDER BY created_at DESC LIMIT ?`
      )
      .all(actor.ownerScope, Math.min(Math.max(limit, 1), 100)) as Array<{
      id: string;
      owner_scope: string;
      integration_id: string | null;
      connector_instance_id: string | null;
      mcp_server_id: string | null;
      action_type: string;
      status: IntegrationActivityRecord["status"];
      duration_ms: number | null;
      summary: string;
      safe_metadata_json: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      ownerScope: r.owner_scope,
      ...(r.integration_id ? { integrationId: r.integration_id } : {}),
      ...(r.connector_instance_id ? { connectorInstanceId: r.connector_instance_id } : {}),
      ...(r.mcp_server_id ? { mcpServerId: r.mcp_server_id } : {}),
      actionType: r.action_type,
      status: r.status,
      ...(r.duration_ms !== null ? { durationMs: r.duration_ms } : {}),
      summary: r.summary,
      ...(r.safe_metadata_json ? { safeMetadata: JSON.parse(r.safe_metadata_json) } : {}),
      createdAt: r.created_at,
    }));
  }

  private upsertResourceRef(actor: AuthenticatedActor, ref: ExternalResourceRef): void {
    this.db
      .prepare(
        `INSERT INTO external_resource_refs (
          id, owner_scope, connector_instance_id, provider_key, external_resource_id,
          resource_type, title, url, mime_type, revision, modified_at, retrieved_at,
          access_scope, parent_id, size_bytes, metadata_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_scope, connector_instance_id, external_resource_id)
        DO UPDATE SET
          title = excluded.title,
          url = excluded.url,
          mime_type = excluded.mime_type,
          revision = excluded.revision,
          modified_at = excluded.modified_at,
          retrieved_at = excluded.retrieved_at,
          size_bytes = excluded.size_bytes,
          metadata_json = excluded.metadata_json`
      )
      .run(
        `eref_${randomUUID().slice(0, 12)}`,
        actor.ownerScope,
        ref.connectorInstanceId,
        ref.providerKey,
        ref.externalResourceId,
        ref.resourceType,
        ref.title,
        ref.url ?? null,
        ref.mimeType ?? null,
        ref.revision ?? null,
        ref.modifiedAt ?? null,
        ref.retrievedAt,
        ref.accessScope,
        ref.parentId ?? null,
        ref.sizeBytes ?? null,
        JSON.stringify(ref.metadata ?? {})
      );
  }

  recordActivity(
    actor: AuthenticatedActor,
    entry: {
      integrationId?: string;
      connectorInstanceId?: string;
      mcpServerId?: string;
      actionType: string;
      status: IntegrationActivityRecord["status"];
      durationMs?: number;
      summary: string;
    }
  ): void {
    this.db
      .prepare(
        `INSERT INTO integration_activity (
          id, owner_scope, integration_id, connector_instance_id, mcp_server_id,
          action_type, status, duration_ms, summary, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `iact_${randomUUID().slice(0, 12)}`,
        actor.ownerScope,
        entry.integrationId ?? null,
        entry.connectorInstanceId ?? null,
        entry.mcpServerId ?? null,
        entry.actionType,
        entry.status,
        entry.durationMs ?? null,
        entry.summary,
        new Date().toISOString()
      );
  }
}
