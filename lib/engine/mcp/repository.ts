import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor, ToolExecutionContext } from "../../core/contracts";
import type {
  IntegrationLifecycleState,
  IntegrationScope,
  McpDiscoveredToolRecord,
  McpPromptRecord,
  McpResourceRecord,
  McpServerRecord,
} from "../../core/integrations";
import { ResearchError } from "../errors";
import { getApplicationEventBus } from "../events/bus";
import { getIntegrationDbHandle, SqliteIntegrationCredentialStore } from "../integrations/credentials";
import { validateIntegrationEndpointUrl } from "../integrations/http";
import { sha256Hex } from "../knowledge/chunker";
import { assertPermission } from "../security/authz";
import { canonicalJson } from "../tools/executor";
import { defaultToolRegistry } from "../tools/registry";
import { RemoteMcpClient } from "./client";

interface McpServerRow {
  id: string;
  owner_scope: string;
  owner_actor_id: string;
  scope: IntegrationScope;
  workspace_id: string | null;
  project_id: string | null;
  name: string;
  description: string;
  endpoint_url: string;
  transport: McpServerRecord["transport"];
  auth_type: McpServerRecord["authType"];
  auth_header_name: string | null;
  allowed_headers_json: string;
  enabled: number;
  status: IntegrationLifecycleState;
  protocol_version: string | null;
  server_info_json: string | null;
  negotiated_capabilities_json: string;
  has_credential: number;
  credential_hint: string | null;
  last_error: string | null;
  last_connected_at: string | null;
  created_at: string;
  updated_at: string;
}

interface DiscoveredToolRow {
  id: string;
  owner_scope: string;
  integration_id: string;
  source_kind: string;
  server_name: string;
  original_tool_name: string;
  namespaced_tool_id: string;
  description: string;
  input_schema_json: string;
  output_schema_json: string | null;
  risk_class: McpDiscoveredToolRecord["riskClass"];
  required_permission: McpDiscoveredToolRecord["requiredPermission"];
  authorized: number;
  available: number;
  schema_fingerprint: string;
  created_at: string;
  updated_at: string;
}

function rowToMcpServer(row: McpServerRow, counts: { tools: number; resources: number; prompts: number }): McpServerRecord {
  return {
    id: row.id,
    ownerScope: row.owner_scope,
    ownerActorId: row.owner_actor_id,
    scope: row.scope,
    ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    name: row.name,
    description: row.description,
    endpointUrl: row.endpoint_url,
    transport: row.transport,
    authType: row.auth_type,
    ...(row.auth_header_name ? { authHeaderName: row.auth_header_name } : {}),
    allowedHeaders: JSON.parse(row.allowed_headers_json) as string[],
    enabled: row.enabled === 1,
    status: row.status,
    ...(row.protocol_version ? { protocolVersion: row.protocol_version } : {}),
    ...(row.server_info_json ? { serverInfo: JSON.parse(row.server_info_json) } : {}),
    negotiatedCapabilities: JSON.parse(row.negotiated_capabilities_json),
    toolCount: counts.tools,
    resourceCount: counts.resources,
    promptCount: counts.prompts,
    hasCredential: row.has_credential === 1,
    ...(row.credential_hint ? { credentialHint: row.credential_hint } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    ...(row.last_connected_at ? { lastConnectedAt: row.last_connected_at } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToDiscoveredTool(row: DiscoveredToolRow): McpDiscoveredToolRecord {
  return {
    id: row.id,
    integrationInstanceId: row.integration_id,
    serverName: row.server_name,
    originalToolName: row.original_tool_name,
    namespacedToolId: row.namespaced_tool_id,
    description: row.description,
    inputSchema: JSON.parse(row.input_schema_json) as Record<string, unknown>,
    ...(row.output_schema_json ? { outputSchema: JSON.parse(row.output_schema_json) } : {}),
    riskClass: row.risk_class,
    requiredPermission: row.required_permission,
    authorized: row.authorized === 1,
    available: row.available === 1,
    schemaFingerprint: row.schema_fingerprint,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function buildMcpNamespacedToolId(serverId: string, toolName: string): string {
  const safeName = toolName.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 64);
  return `mcp.${serverId.slice(-8)}.${safeName}`;
}

export class SqliteMcpRepository {
  private readonly db: DatabaseSync;
  private readonly credStore: SqliteIntegrationCredentialStore;
  private readonly resourceCache = new Map<string, McpResourceRecord[]>();
  private readonly promptCache = new Map<string, McpPromptRecord[]>();

  constructor(db?: DatabaseSync) {
    this.db = getIntegrationDbHandle(db);
    this.credStore = new SqliteIntegrationCredentialStore(this.db);
  }

  listServers(
    actor: AuthenticatedActor,
    filters?: { scope?: IntegrationScope; projectId?: string; workspaceId?: string }
  ): McpServerRecord[] {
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

    const rows = this.db
      .prepare(`SELECT * FROM mcp_servers WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC`)
      .all(...args) as unknown as McpServerRow[];

    return rows.map((row) => rowToMcpServer(row, this.getCounts(actor, row.id)));
  }

  getServer(actor: AuthenticatedActor, serverId: string): McpServerRecord | null {
    const row = this.db
      .prepare("SELECT * FROM mcp_servers WHERE owner_scope = ? AND id = ?")
      .get(actor.ownerScope, serverId) as unknown as McpServerRow | undefined;
    return row ? rowToMcpServer(row, this.getCounts(actor, row.id)) : null;
  }

  private getCounts(actor: AuthenticatedActor, serverId: string) {
    const toolCountRow = this.db
      .prepare("SELECT COUNT(*) c FROM discovered_integration_tools WHERE owner_scope = ? AND integration_id = ?")
      .get(actor.ownerScope, serverId) as { c: number };
    return {
      tools: Number(toolCountRow?.c ?? 0),
      resources: this.resourceCache.get(serverId)?.length ?? 0,
      prompts: this.promptCache.get(serverId)?.length ?? 0,
    };
  }

  async createServer(
    actor: AuthenticatedActor,
    input: {
      scope: IntegrationScope;
      workspaceId?: string;
      projectId?: string;
      name: string;
      description?: string;
      endpointUrl: string;
      transport: McpServerRecord["transport"];
      authType: McpServerRecord["authType"];
      authHeaderName?: string;
      credential?: string;
      allowedHeaders?: string[];
      enabled?: boolean;
    }
  ): Promise<McpServerRecord> {
    if (input.transport === "stdio_unsupported") {
      throw new ResearchError(
        "Local stdio MCP execution is unsupported in this runtime; provide a remote Streamable HTTP or SSE URL",
        "invalid_request",
        { statusCode: 400 }
      );
    }
    await validateIntegrationEndpointUrl(input.endpointUrl);

    const id = `mcp_${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    let hasCredential = false;
    let credentialHint: string | null = null;
    if (input.credential?.trim()) {
      const saved = this.credStore.saveSecret(actor, {
        targetKind: "mcp_server",
        targetId: id,
        credentialType: input.authType === "api_key_header" ? "api_key" : "bearer_token",
        plaintext: input.credential.trim(),
      });
      hasCredential = true;
      credentialHint = saved.keyHint;
    }

    const status: IntegrationLifecycleState =
      input.enabled === false
        ? "DISABLED"
        : input.authType !== "none" && !hasCredential
          ? "NOT_CONFIGURED"
          : "CONFIGURED";

    this.db
      .prepare(
        `INSERT INTO mcp_servers (
          id, owner_scope, owner_actor_id, scope, workspace_id, project_id, name, description,
          endpoint_url, transport, auth_type, auth_header_name, allowed_headers_json,
          enabled, status, has_credential, credential_hint, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        actor.actorId,
        input.scope,
        input.workspaceId ?? null,
        input.projectId ?? null,
        input.name,
        input.description ?? "",
        input.endpointUrl,
        input.transport,
        input.authType,
        input.authHeaderName ?? null,
        JSON.stringify(input.allowedHeaders ?? []),
        input.enabled === false ? 0 : 1,
        status,
        hasCredential ? 1 : 0,
        credentialHint,
        now,
        now
      );

    this.recordActivity(actor, {
      mcpServerId: id,
      actionType: "mcp.server_created",
      status: "ok",
      summary: `Configured remote MCP server "${input.name}"`,
    });
    return this.getServer(actor, id)!;
  }

  importRemoteConfig(
    actor: AuthenticatedActor,
    configJson: Record<string, unknown>,
    scope: IntegrationScope,
    workspaceId?: string,
    projectId?: string
  ) {
    if ("command" in configJson || "args" in configJson) {
      throw new ResearchError(
        "Imported MCP config uses local stdio command/args which are disabled for security; configure a remote Streamable HTTP url instead",
        "invalid_request",
        { statusCode: 400 }
      );
    }
    const url = typeof configJson.url === "string" ? configJson.url : typeof configJson.endpointUrl === "string" ? configJson.endpointUrl : "";
    if (!url) {
      throw new ResearchError("Remote MCP config must include url", "invalid_request", { statusCode: 400 });
    }
    const name = typeof configJson.name === "string" ? configJson.name : new URL(url).hostname;
    const transport =
      configJson.transport === "sse" ? "sse" : ("streamable_http" as McpServerRecord["transport"]);
    return this.createServer(actor, {
      scope,
      workspaceId,
      projectId,
      name,
      description: typeof configJson.description === "string" ? configJson.description : "Imported remote MCP server",
      endpointUrl: url,
      transport,
      authType: "none",
      enabled: true,
    });
  }

  async updateServer(
    actor: AuthenticatedActor,
    serverId: string,
    patch: {
      name?: string;
      description?: string;
      endpointUrl?: string;
      transport?: McpServerRecord["transport"];
      authType?: McpServerRecord["authType"];
      authHeaderName?: string;
      credential?: string;
      clearCredential?: boolean;
      allowedHeaders?: string[];
      enabled?: boolean;
    }
  ): Promise<McpServerRecord> {
    const existing = this.getServer(actor, serverId);
    if (!existing) {
      throw new ResearchError("MCP server not found", "invalid_request", { statusCode: 404 });
    }
    if (patch.transport === "stdio_unsupported") {
      throw new ResearchError("Local stdio MCP servers are disabled", "invalid_request", { statusCode: 400 });
    }
    if (patch.endpointUrl) {
      await validateIntegrationEndpointUrl(patch.endpointUrl);
    }

    const authType = patch.authType ?? existing.authType;
    let hasCredential = existing.hasCredential;
    let credentialHint = existing.credentialHint ?? null;
    if (patch.clearCredential) {
      this.credStore.deleteTargetSecrets(actor, "mcp_server", serverId);
      hasCredential = false;
      credentialHint = null;
    } else if (patch.credential?.trim()) {
      const saved = this.credStore.saveSecret(actor, {
        targetKind: "mcp_server",
        targetId: serverId,
        credentialType: authType === "api_key_header" ? "api_key" : "bearer_token",
        plaintext: patch.credential.trim(),
      });
      hasCredential = true;
      credentialHint = saved.keyHint;
    }

    const enabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    const status: IntegrationLifecycleState = !enabled
      ? "DISABLED"
      : authType !== "none" && !hasCredential
        ? "NOT_CONFIGURED"
        : existing.status === "DISABLED"
          ? "CONFIGURED"
          : existing.status;

    this.db
      .prepare(
        `UPDATE mcp_servers
         SET name = ?, description = ?, endpoint_url = ?, transport = ?, auth_type = ?,
             auth_header_name = ?, allowed_headers_json = ?, enabled = ?, status = ?,
             has_credential = ?, credential_hint = ?, updated_at = ?
         WHERE owner_scope = ? AND id = ?`
      )
      .run(
        patch.name ?? existing.name,
        patch.description ?? existing.description,
        patch.endpointUrl ?? existing.endpointUrl,
        patch.transport ?? existing.transport,
        authType,
        patch.authHeaderName !== undefined ? patch.authHeaderName : existing.authHeaderName ?? null,
        JSON.stringify(patch.allowedHeaders ?? existing.allowedHeaders),
        enabled ? 1 : 0,
        status,
        hasCredential ? 1 : 0,
        credentialHint,
        new Date().toISOString(),
        actor.ownerScope,
        serverId
      );

    const updated = this.getServer(actor, serverId)!;
    this.syncMcpToolsWithRegistry(actor, serverId);
    return updated;
  }

  private buildClient(actor: AuthenticatedActor, server: McpServerRecord): RemoteMcpClient {
    let authHeader: { name: string; value: string } | undefined;
    if (server.authType !== "none" && server.hasCredential) {
      const credType = server.authType === "api_key_header" ? "api_key" : "bearer_token";
      const secret = this.credStore.getSecret(actor, {
        targetKind: "mcp_server",
        targetId: server.id,
        credentialType: credType,
      });
      if (secret) {
        authHeader =
          server.authType === "api_key_header"
            ? { name: server.authHeaderName || "X-API-Key", value: secret.plaintext }
            : { name: "Authorization", value: `Bearer ${secret.plaintext}` };
      }
    }
    return new RemoteMcpClient({
      endpointUrl: server.endpointUrl,
      transport: server.transport,
      authHeader,
      allowedHeaders: server.allowedHeaders,
    });
  }

  async connectAndDiscover(
    actor: AuthenticatedActor,
    serverId: string,
    signal?: AbortSignal
  ): Promise<{
    server: McpServerRecord;
    tools: McpDiscoveredToolRecord[];
    resources: McpResourceRecord[];
    prompts: McpPromptRecord[];
  }> {
    const server = this.getServer(actor, serverId);
    if (!server) {
      throw new ResearchError("MCP server not found", "invalid_request", { statusCode: 404 });
    }
    if (!server.enabled) {
      throw new ResearchError("MCP server is disabled", "invalid_request", { statusCode: 400 });
    }
    if (server.authType !== "none" && !server.hasCredential) {
      throw new ResearchError("MCP server requires authentication credentials before connecting", "provider_auth", {
        statusCode: 400,
      });
    }

    const client = this.buildClient(actor, server);
    const now = new Date().toISOString();

    try {
      const init = await client.initialize(signal);
      const rawTools = init.capabilities.tools ? await client.listTools(signal) : [];
      const resources = init.capabilities.resources ? await client.listResources(signal) : [];
      const prompts = init.capabilities.prompts ? await client.listPrompts(signal) : [];

      this.resourceCache.set(serverId, resources);
      this.promptCache.set(serverId, prompts);

      this.db
        .prepare(
          `UPDATE mcp_servers
           SET status = 'CONNECTED', protocol_version = ?, server_info_json = ?,
               negotiated_capabilities_json = ?, last_error = NULL, last_connected_at = ?, updated_at = ?
           WHERE owner_scope = ? AND id = ?`
        )
        .run(
          init.protocolVersion,
          init.serverInfo ? JSON.stringify(init.serverInfo) : null,
          JSON.stringify(init.capabilities),
          now,
          now,
          actor.ownerScope,
          serverId
        );

      const seenIds = new Set<string>();
      for (const rawTool of rawTools) {
        const namespacedId = buildMcpNamespacedToolId(serverId, rawTool.name);
        seenIds.add(namespacedId);
        const fingerprint = sha256Hex(
          canonicalJson({
            name: rawTool.name,
            description: rawTool.description ?? "",
            inputSchema: rawTool.inputSchema,
          })
        );

        const existing = this.db
          .prepare(
            `SELECT id, authorized, schema_fingerprint FROM discovered_integration_tools
             WHERE owner_scope = ? AND integration_id = ? AND namespaced_tool_id = ?`
          )
          .get(actor.ownerScope, serverId, namespacedId) as
          | { id: string; authorized: number; schema_fingerprint: string }
          | undefined;

        // Revalidate / revoke authorization if tool schema changed since last grant!
        const schemaChanged = Boolean(existing && existing.schema_fingerprint !== fingerprint);
        const keepAuthorized = existing && !schemaChanged ? existing.authorized === 1 : false;
        if (schemaChanged) {
          this.db
            .prepare(
              `UPDATE integration_permission_grants SET granted = 0, updated_at = ?
               WHERE owner_scope = ? AND integration_id = ? AND tool_or_action_id = ?`
            )
            .run(now, actor.ownerScope, serverId, namespacedId);
        }

        const grantRow = this.db
          .prepare(
            `SELECT granted FROM integration_permission_grants
             WHERE owner_scope = ? AND integration_id = ? AND tool_or_action_id = ?`
          )
          .get(actor.ownerScope, serverId, namespacedId) as { granted: number } | undefined;

        const isAuthorized = keepAuthorized || grantRow?.granted === 1;

        this.db
          .prepare(
            `INSERT INTO discovered_integration_tools (
              id, owner_scope, integration_id, source_kind, server_name, original_tool_name,
              namespaced_tool_id, description, input_schema_json, output_schema_json,
              risk_class, required_permission, authorized, available, schema_fingerprint,
              created_at, updated_at
            ) VALUES (?, ?, ?, 'mcp', ?, ?, ?, ?, ?, ?, 'EXTERNAL_WRITE', 'tools:invoke', ?, 1, ?, ?, ?)
            ON CONFLICT(owner_scope, integration_id, namespaced_tool_id)
            DO UPDATE SET
              server_name = excluded.server_name,
              description = excluded.description,
              input_schema_json = excluded.input_schema_json,
              output_schema_json = excluded.output_schema_json,
              authorized = excluded.authorized,
              available = 1,
              schema_fingerprint = excluded.schema_fingerprint,
              updated_at = excluded.updated_at`
          )
          .run(
            existing?.id ?? `mcpt_${randomUUID().slice(0, 12)}`,
            actor.ownerScope,
            serverId,
            server.name,
            rawTool.name,
            namespacedId,
            rawTool.description ?? "",
            JSON.stringify(rawTool.inputSchema),
            rawTool.outputSchema ? JSON.stringify(rawTool.outputSchema) : null,
            isAuthorized ? 1 : 0,
            fingerprint,
            now,
            now
          );
      }

      // Remove tools no longer advertised by server
      const allDiscovered = this.listDiscoveredTools(actor, serverId);
      for (const tool of allDiscovered) {
        if (!seenIds.has(tool.namespacedToolId)) {
          defaultToolRegistry.unregister(tool.namespacedToolId);
          this.db
            .prepare("DELETE FROM discovered_integration_tools WHERE owner_scope = ? AND id = ?")
            .run(actor.ownerScope, tool.id);
        }
      }

      this.syncMcpToolsWithRegistry(actor, serverId);
      const updated = this.getServer(actor, serverId)!;
      this.recordActivity(actor, {
        mcpServerId: serverId,
        actionType: "mcp.connected",
        status: "ok",
        summary: `Connected MCP server "${server.name}" (${rawTools.length} tools, ${resources.length} resources, ${prompts.length} prompts)`,
      });
      getApplicationEventBus().emit({
        eventType: "mcp.connected",
        resourceId: serverId,
        actorScope: actor.ownerScope,
        payload: { toolCount: rawTools.length, resourceCount: resources.length, promptCount: prompts.length },
      });

      return {
        server: updated,
        tools: this.listDiscoveredTools(actor, serverId),
        resources,
        prompts,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "MCP connection failed";
      this.db
        .prepare("UPDATE mcp_servers SET status = 'ERROR', last_error = ?, updated_at = ? WHERE owner_scope = ? AND id = ?")
        .run(msg, now, actor.ownerScope, serverId);
      this.disableServerTools(actor, serverId);
      throw err;
    }
  }

  listDiscoveredTools(actor: AuthenticatedActor, serverId?: string): McpDiscoveredToolRecord[] {
    const rows = serverId
      ? (this.db
          .prepare(
            "SELECT * FROM discovered_integration_tools WHERE owner_scope = ? AND integration_id = ? ORDER BY namespaced_tool_id ASC"
          )
          .all(actor.ownerScope, serverId) as unknown as DiscoveredToolRow[])
      : (this.db
          .prepare("SELECT * FROM discovered_integration_tools WHERE owner_scope = ? ORDER BY namespaced_tool_id ASC")
          .all(actor.ownerScope) as unknown as DiscoveredToolRow[]);
    return rows.map(rowToDiscoveredTool);
  }

  setToolAuthorization(
    actor: AuthenticatedActor,
    serverId: string,
    namespacedToolId: string,
    granted: boolean
  ): McpDiscoveredToolRecord {
    const server = this.getServer(actor, serverId);
    if (!server) {
      throw new ResearchError("MCP server not found", "invalid_request", { statusCode: 404 });
    }
    const row = this.db
      .prepare(
        "SELECT * FROM discovered_integration_tools WHERE owner_scope = ? AND integration_id = ? AND namespaced_tool_id = ?"
      )
      .get(actor.ownerScope, serverId, namespacedToolId) as unknown as DiscoveredToolRow | undefined;
    if (!row) {
      throw new ResearchError("Discovered MCP tool not found", "invalid_request", { statusCode: 404 });
    }
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO integration_permission_grants (
          id, owner_scope, integration_id, scope, workspace_id, project_id,
          tool_or_action_id, granted, granted_by_actor_id, schema_fingerprint, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_scope, integration_id, tool_or_action_id)
        DO UPDATE SET
          granted = excluded.granted,
          granted_by_actor_id = excluded.granted_by_actor_id,
          schema_fingerprint = excluded.schema_fingerprint,
          updated_at = excluded.updated_at`
      )
      .run(
        `iprm_${randomUUID().slice(0, 12)}`,
        actor.ownerScope,
        serverId,
        server.scope,
        server.workspaceId ?? null,
        server.projectId ?? null,
        namespacedToolId,
        granted ? 1 : 0,
        actor.actorId,
        row.schema_fingerprint,
        now,
        now
      );

    this.db
      .prepare("UPDATE discovered_integration_tools SET authorized = ?, updated_at = ? WHERE id = ?")
      .run(granted ? 1 : 0, now, row.id);

    this.syncMcpToolsWithRegistry(actor, serverId);
    this.recordActivity(actor, {
      mcpServerId: serverId,
      actionType: granted ? "mcp.tool_authorized" : "mcp.tool_revoked",
      status: granted ? "ok" : "revoked",
      summary: `${granted ? "Authorized" : "Revoked"} MCP tool "${namespacedToolId}"`,
    });

    return rowToDiscoveredTool(
      this.db
        .prepare("SELECT * FROM discovered_integration_tools WHERE id = ?")
        .get(row.id) as unknown as DiscoveredToolRow
    );
  }

  syncMcpToolsWithRegistry(actor: AuthenticatedActor, serverId: string): void {
    const server = this.getServer(actor, serverId);
    const tools = this.listDiscoveredTools(actor, serverId);
    if (!server || !server.enabled || server.status !== "CONNECTED") {
      for (const tool of tools) {
        defaultToolRegistry.unregister(tool.namespacedToolId);
      }
      return;
    }

    for (const tool of tools) {
      if (!tool.authorized || !tool.available) {
        defaultToolRegistry.unregister(tool.namespacedToolId);
        continue;
      }
      defaultToolRegistry.register({
        id: tool.namespacedToolId,
        name: `${server.name}: ${tool.originalToolName}`,
        description: tool.description || `Remote MCP tool ${tool.originalToolName}`,
        category: "mcp",
        riskClass: tool.riskClass,
        requiredPermissions: [tool.requiredPermission],
        requiredResources: [server.id],
        externalTransmission: true,
        sideEffect: "external_state",
        timeoutMs: 18_000,
        supportsCancellation: true,
        requiresApprovalByDefault: true,
        pluginId: server.id,
        inputSchema: tool.inputSchema,
        isAvailable: (ctx?: Partial<ToolExecutionContext>) => {
          const current = this.getServer(actor, server.id);
          if (!current || !current.enabled || current.status !== "CONNECTED") {
            return { available: false, reason: "MCP server disconnected or disabled" };
          }
          if (ctx?.projectId && current.scope === "PROJECT" && current.projectId !== ctx.projectId) {
            return { available: false, reason: "MCP server belongs to a different project scope" };
          }
          if (ctx?.permittedMcpServerIds && !ctx.permittedMcpServerIds.includes(current.id)) {
            return { available: false, reason: "Project policy does not permit this MCP server" };
          }
          return { available: true };
        },
        execute: async (input, ctx) => {
          assertPermission(ctx.actor, "tools:invoke");
          const currentServer = this.getServer(ctx.actor, server.id);
          if (!currentServer || !currentServer.enabled || currentServer.status !== "CONNECTED") {
            throw new ResearchError("MCP server is no longer connected", "worker_failure", { statusCode: 400 });
          }
          if (currentServer.scope === "PROJECT" && ctx.projectId && currentServer.projectId !== ctx.projectId) {
            throw new ResearchError("Cross-project MCP invocation denied", "unauthorized", { statusCode: 403 });
          }
          const latestTool = this.listDiscoveredTools(ctx.actor, server.id).find(
            (t) => t.namespacedToolId === tool.namespacedToolId
          );
          if (!latestTool?.authorized) {
            throw new ResearchError("MCP tool authorization was revoked", "unauthorized", { statusCode: 403 });
          }
          const client = this.buildClient(ctx.actor, currentServer);
          await client.initialize(ctx.signal);
          return client.callTool(tool.originalToolName, (input as Record<string, unknown>) ?? {}, ctx.signal);
        },
      });
    }
  }

  private disableServerTools(actor: AuthenticatedActor, serverId: string): void {
    const tools = this.listDiscoveredTools(actor, serverId);
    for (const tool of tools) {
      defaultToolRegistry.unregister(tool.namespacedToolId);
    }
    this.db
      .prepare("UPDATE discovered_integration_tools SET available = 0 WHERE owner_scope = ? AND integration_id = ?")
      .run(actor.ownerScope, serverId);
  }

  async disconnectServer(actor: AuthenticatedActor, serverId: string): Promise<McpServerRecord> {
    const server = this.getServer(actor, serverId);
    if (!server) {
      throw new ResearchError("MCP server not found", "invalid_request", { statusCode: 404 });
    }
    try {
      await this.buildClient(actor, server).disconnect();
    } catch {
      // ignore remote teardown failure
    }
    this.disableServerTools(actor, serverId);
    this.resourceCache.delete(serverId);
    this.promptCache.delete(serverId);

    this.db
      .prepare("UPDATE mcp_servers SET status = 'DISCONNECTED', updated_at = ? WHERE owner_scope = ? AND id = ?")
      .run(new Date().toISOString(), actor.ownerScope, serverId);

    this.recordActivity(actor, {
      mcpServerId: serverId,
      actionType: "mcp.disconnected",
      status: "ok",
      summary: `Disconnected MCP server "${server.name}" and disabled discovered tools`,
    });
    return this.getServer(actor, serverId)!;
  }

  async readResource(
    actor: AuthenticatedActor,
    serverId: string,
    uri: string,
    projectId?: string
  ) {
    const server = this.getServer(actor, serverId);
    if (!server || !server.enabled || server.status !== "CONNECTED") {
      throw new ResearchError("Connected MCP server required", "invalid_request", { statusCode: 400 });
    }
    if (server.scope === "PROJECT" && projectId && server.projectId !== projectId) {
      throw new ResearchError("Cross-project MCP resource access denied", "unauthorized", { statusCode: 403 });
    }
    const client = this.buildClient(actor, server);
    await client.initialize();
    return client.readResource(uri);
  }

  async getPrompt(actor: AuthenticatedActor, serverId: string, name: string, args: Record<string, string> = {}) {
    const server = this.getServer(actor, serverId);
    if (!server || !server.enabled || server.status !== "CONNECTED") {
      throw new ResearchError("Connected MCP server required", "invalid_request", { statusCode: 400 });
    }
    const client = this.buildClient(actor, server);
    await client.initialize();
    return client.getPrompt(name, args);
  }

  listCachedResources(serverId: string): McpResourceRecord[] {
    return this.resourceCache.get(serverId) ?? [];
  }

  listCachedPrompts(serverId: string): McpPromptRecord[] {
    return this.promptCache.get(serverId) ?? [];
  }

  async deleteServer(actor: AuthenticatedActor, serverId: string): Promise<boolean> {
    const server = this.getServer(actor, serverId);
    if (!server) return false;
    this.disableServerTools(actor, serverId);
    this.credStore.deleteTargetSecrets(actor, "mcp_server", serverId);
    const info = this.db
      .prepare("DELETE FROM mcp_servers WHERE owner_scope = ? AND id = ?")
      .run(actor.ownerScope, serverId);
    this.db
      .prepare("DELETE FROM discovered_integration_tools WHERE owner_scope = ? AND integration_id = ?")
      .run(actor.ownerScope, serverId);
    this.db
      .prepare("DELETE FROM integration_permission_grants WHERE owner_scope = ? AND integration_id = ?")
      .run(actor.ownerScope, serverId);
    return Number(info.changes ?? 0) > 0;
  }

  private recordActivity(
    actor: AuthenticatedActor,
    entry: { mcpServerId: string; actionType: string; status: "ok" | "error" | "revoked"; summary: string }
  ): void {
    this.db
      .prepare(
        `INSERT INTO integration_activity (id, owner_scope, mcp_server_id, action_type, status, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `iact_${randomUUID().slice(0, 12)}`,
        actor.ownerScope,
        entry.mcpServerId,
        entry.actionType,
        entry.status,
        entry.summary,
        new Date().toISOString()
      );
  }
}
