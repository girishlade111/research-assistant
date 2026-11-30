import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AuthenticatedActor,
  PlatformPermission,
  ToolExecutionContext,
} from "../../core/contracts";
import type {
  IntegrationLifecycleState,
  IntegrationScope,
  InstalledPluginRecord,
  PluginExportBundle,
  PluginHttpOperationSpec,
  PluginManifestContract,
  PluginVersionRecord,
} from "../../core/integrations";
import { ResearchError } from "../errors";
import { getApplicationEventBus } from "../events/bus";
import { getIntegrationDbHandle, SqliteIntegrationCredentialStore } from "../integrations/credentials";
import { executeValidatedIntegrationFetch } from "../integrations/http";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { searchKnowledge } from "../knowledge/search";
import { assertPermission } from "../security/authz";
import { defaultToolRegistry } from "../tools/registry";
import {
  BUILTIN_PLUGIN_MANIFESTS,
  executeDeclarativePluginOperation,
  validatePluginManifestObject,
} from "./catalog";

interface InstalledPluginRow {
  id: string;
  plugin_id: string;
  owner_scope: string;
  owner_actor_id: string;
  scope: IntegrationScope;
  workspace_id: string | null;
  project_id: string | null;
  category: InstalledPluginRecord["category"];
  name: string;
  description: string;
  version: string;
  is_builtin: number;
  enabled: number;
  favorite: number;
  status: IntegrationLifecycleState;
  manifest_json: string;
  config_json: string;
  granted_permissions_json: string;
  has_credential: number;
  credential_hint: string | null;
  last_error: string | null;
  last_checked_at: string | null;
  created_at: string;
  updated_at: string;
}

function rowToInstalledPlugin(row: InstalledPluginRow): InstalledPluginRecord {
  return {
    id: row.id,
    pluginId: row.plugin_id,
    ownerScope: row.owner_scope,
    ownerActorId: row.owner_actor_id,
    scope: row.scope,
    ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    category: row.category,
    name: row.name,
    description: row.description,
    version: row.version,
    isBuiltin: row.is_builtin === 1,
    enabled: row.enabled === 1,
    favorite: row.favorite === 1,
    status: row.status,
    manifest: JSON.parse(row.manifest_json) as PluginManifestContract,
    config: JSON.parse(row.config_json) as Record<string, string | number | boolean>,
    grantedPermissions: JSON.parse(row.granted_permissions_json) as PlatformPermission[],
    hasCredential: row.has_credential === 1,
    ...(row.credential_hint ? { credentialHint: row.credential_hint } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    ...(row.last_checked_at ? { lastCheckedAt: row.last_checked_at } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function buildPluginToolId(installedPluginId: string, operationId: string): string {
  return `plugin.${installedPluginId.slice(-8)}.${operationId}`;
}

export class SqlitePluginRepository {
  private readonly db: DatabaseSync;
  private readonly credStore: SqliteIntegrationCredentialStore;

  constructor(db?: DatabaseSync) {
    this.db = getIntegrationDbHandle(db);
    this.credStore = new SqliteIntegrationCredentialStore(this.db);
  }

  listCatalog(params?: { search?: string; category?: string }): PluginManifestContract[] {
    let items = [...BUILTIN_PLUGIN_MANIFESTS];
    if (params?.category && params.category !== "all") {
      items = items.filter((p) => p.category === params.category);
    }
    if (params?.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      items = items.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.pluginId.toLowerCase().includes(q)
      );
    }
    return items;
  }

  listInstalled(
    actor: AuthenticatedActor,
    filters?: { scope?: IntegrationScope; projectId?: string; workspaceId?: string; category?: string }
  ): InstalledPluginRecord[] {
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
      .prepare(
        `SELECT * FROM installed_plugins WHERE ${clauses.join(" AND ")} ORDER BY favorite DESC, updated_at DESC`
      )
      .all(...args) as unknown as InstalledPluginRow[];

    let records = rows.map(rowToInstalledPlugin);
    if (filters?.category && filters.category !== "all") {
      records = records.filter((r) => r.manifest.category === filters.category);
    }
    return records;
  }

  getInstalled(actor: AuthenticatedActor, installedId: string): InstalledPluginRecord | null {
    const row = this.db
      .prepare("SELECT * FROM installed_plugins WHERE owner_scope = ? AND id = ?")
      .get(actor.ownerScope, installedId) as unknown as InstalledPluginRow | undefined;
    return row ? rowToInstalledPlugin(row) : null;
  }

  installFromManifest(
    actor: AuthenticatedActor,
    params: {
      manifest: PluginManifestContract;
      scope: IntegrationScope;
      workspaceId?: string;
      projectId?: string;
      isBuiltin?: boolean;
      config?: Record<string, string | number | boolean>;
      credential?: string;
      grantedPermissions?: PlatformPermission[];
      enabled?: boolean;
      category?: InstalledPluginRecord["category"];
      changeNote?: string;
    }
  ): InstalledPluginRecord {
    const manifest = validatePluginManifestObject(params.manifest);
    const id = `instp_${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    let hasCredential = false;
    let credentialHint: string | null = null;
    if (params.credential?.trim()) {
      const saved = this.credStore.saveSecret(actor, {
        targetKind: "plugin",
        targetId: id,
        credentialType:
          manifest.authRequirements.method === "api_key_header" ? "api_key" : "bearer_token",
        plaintext: params.credential.trim(),
      });
      hasCredential = true;
      credentialHint = saved.keyHint;
    }

    const needsCred =
      manifest.authRequirements.method !== "none" && manifest.authRequirements.method !== "oauth2";
    const status: IntegrationLifecycleState =
      params.enabled === false
        ? "DISABLED"
        : needsCred && !hasCredential
          ? "NOT_CONFIGURED"
          : "CONFIGURED";

    const grantedPermissions =
      params.grantedPermissions?.filter((p) => actor.permissions.includes(p)) ??
      manifest.requestedPermissions.filter((p) => actor.permissions.includes(p));

    const category =
      params.category ?? (manifest.builtinAdapterId || params.isBuiltin ? "PLUGIN" : "CUSTOM_HTTP_CONNECTOR");

    this.db.exec("BEGIN IMMEDIATE");
    try {
      this.db
        .prepare(
          `INSERT INTO installed_plugins (
            id, plugin_id, owner_scope, owner_actor_id, scope, workspace_id, project_id,
            category, name, description, version, is_builtin, enabled, favorite, status,
            manifest_json, config_json, granted_permissions_json, has_credential, credential_hint,
            created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          manifest.pluginId,
          actor.ownerScope,
          actor.actorId,
          params.scope,
          params.workspaceId ?? null,
          params.projectId ?? null,
          category,
          manifest.name,
          manifest.description,
          manifest.version,
          params.isBuiltin ? 1 : 0,
          params.enabled === false ? 0 : 1,
          status,
          JSON.stringify(manifest),
          JSON.stringify(params.config ?? {}),
          JSON.stringify(grantedPermissions),
          hasCredential ? 1 : 0,
          credentialHint,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO plugin_versions (id, installed_plugin_id, owner_scope, version, manifest_json, change_note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `pver_${randomUUID().slice(0, 12)}`,
          id,
          actor.ownerScope,
          manifest.version,
          JSON.stringify(manifest),
          params.changeNote ?? "Initial install",
          now
        );

      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      throw err;
    }

    const installed = this.getInstalled(actor, id)!;
    this.syncPluginToolsToRegistry(actor, installed);
    this.recordActivity(actor, {
      integrationId: id,
      actionType: "plugin.installed",
      status: "ok",
      summary: `Installed plugin "${installed.name}" v${installed.version}`,
    });
    getApplicationEventBus().emit({
      eventType: "plugin.installed",
      resourceId: id,
      actorScope: actor.ownerScope,
      payload: { pluginId: installed.pluginId, version: installed.version, scope: installed.scope },
    });
    return installed;
  }

  installBuiltin(
    actor: AuthenticatedActor,
    params: {
      pluginId: string;
      scope: IntegrationScope;
      workspaceId?: string;
      projectId?: string;
      config?: Record<string, string | number | boolean>;
      credential?: string;
      grantedPermissions?: PlatformPermission[];
      enabled?: boolean;
    }
  ): InstalledPluginRecord {
    const manifest = BUILTIN_PLUGIN_MANIFESTS.find((p) => p.pluginId === params.pluginId);
    if (!manifest) {
      throw new ResearchError(`Built-in plugin "${params.pluginId}" not found in catalog`, "invalid_request", {
        statusCode: 404,
      });
    }
    return this.installFromManifest(actor, {
      manifest,
      scope: params.scope,
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      isBuiltin: true,
      config: params.config,
      credential: params.credential,
      grantedPermissions: params.grantedPermissions,
      enabled: params.enabled,
      category: "PLUGIN",
      changeNote: "Installed from built-in catalog",
    });
  }

  updateInstalled(
    actor: AuthenticatedActor,
    installedId: string,
    patch: {
      enabled?: boolean;
      favorite?: boolean;
      version?: string;
      manifest?: PluginManifestContract;
      config?: Record<string, string | number | boolean>;
      credential?: string;
      clearCredential?: boolean;
      grantedPermissions?: PlatformPermission[];
      changeNote?: string;
    }
  ): InstalledPluginRecord {
    const existing = this.getInstalled(actor, installedId);
    if (!existing) {
      throw new ResearchError("Installed plugin not found", "invalid_request", { statusCode: 404 });
    }

    const now = new Date().toISOString();
    let hasCredential = existing.hasCredential;
    let credentialHint = existing.credentialHint ?? null;

    if (patch.clearCredential) {
      this.credStore.deleteTargetSecrets(actor, "plugin", installedId);
      hasCredential = false;
      credentialHint = null;
    } else if (patch.credential?.trim()) {
      const saved = this.credStore.saveSecret(actor, {
        targetKind: "plugin",
        targetId: installedId,
        credentialType:
          existing.manifest.authRequirements.method === "api_key_header" ? "api_key" : "bearer_token",
        plaintext: patch.credential.trim(),
      });
      hasCredential = true;
      credentialHint = saved.keyHint;
    }

    const enabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;
    const manifest = patch.manifest ? validatePluginManifestObject(patch.manifest) : existing.manifest;
    const version = patch.version ?? manifest.version;
    const config = patch.config ? { ...existing.config, ...patch.config } : existing.config;
    const grantedPermissions = patch.grantedPermissions
      ? patch.grantedPermissions.filter((p) => actor.permissions.includes(p))
      : existing.grantedPermissions;

    const needsCred =
      manifest.authRequirements.method !== "none" && manifest.authRequirements.method !== "oauth2";
    const status: IntegrationLifecycleState = !enabled
      ? "DISABLED"
      : needsCred && !hasCredential
        ? "NOT_CONFIGURED"
        : existing.status === "CONNECTED" && !patch.clearCredential
          ? "CONNECTED"
          : "CONFIGURED";

    this.db
      .prepare(
        `UPDATE installed_plugins
         SET enabled = ?, favorite = ?, version = ?, status = ?, manifest_json = ?,
             config_json = ?, granted_permissions_json = ?, has_credential = ?, credential_hint = ?,
             updated_at = ?
         WHERE owner_scope = ? AND id = ?`
      )
      .run(
        enabled ? 1 : 0,
        (patch.favorite !== undefined ? patch.favorite : existing.favorite) ? 1 : 0,
        version,
        status,
        JSON.stringify(manifest),
        JSON.stringify(config),
        JSON.stringify(grantedPermissions),
        hasCredential ? 1 : 0,
        credentialHint,
        now,
        actor.ownerScope,
        installedId
      );

    if (version !== existing.version || patch.manifest) {
      this.db
        .prepare(
          `INSERT OR REPLACE INTO plugin_versions (id, installed_plugin_id, owner_scope, version, manifest_json, change_note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `pver_${randomUUID().slice(0, 12)}`,
          installedId,
          actor.ownerScope,
          version,
          JSON.stringify(manifest),
          patch.changeNote ?? `Updated to v${version}`,
          now
        );
    }

    const updated = this.getInstalled(actor, installedId)!;
    this.syncPluginToolsToRegistry(actor, updated);
    this.recordActivity(actor, {
      integrationId: installedId,
      actionType: enabled ? "plugin.updated" : "plugin.disabled",
      status: "ok",
      summary: `Updated plugin "${updated.name}" (${updated.status})`,
    });
    return updated;
  }

  async testConnection(actor: AuthenticatedActor, installedId: string): Promise<InstalledPluginRecord> {
    const plugin = this.getInstalled(actor, installedId);
    if (!plugin) {
      throw new ResearchError("Installed plugin not found", "invalid_request", { statusCode: 404 });
    }
    const now = new Date().toISOString();
    if (!plugin.enabled) {
      throw new ResearchError("Plugin is disabled", "invalid_request", { statusCode: 400 });
    }

    let status: IntegrationLifecycleState = "CONNECTED";
    let lastError: string | null = null;
    try {
      if (plugin.manifest.baseUrl) {
        await executeValidatedIntegrationFetch(plugin.manifest.baseUrl, {
          method: "GET",
          timeoutMs: 8000,
        });
      }
    } catch (err) {
      status = "ERROR";
      lastError = err instanceof Error ? err.message : "Plugin endpoint check failed";
    }

    this.db
      .prepare(
        `UPDATE installed_plugins SET status = ?, last_error = ?, last_checked_at = ?, updated_at = ?
         WHERE owner_scope = ? AND id = ?`
      )
      .run(status, lastError, now, now, actor.ownerScope, installedId);

    const updated = this.getInstalled(actor, installedId)!;
    this.syncPluginToolsToRegistry(actor, updated);
    return updated;
  }

  listVersions(actor: AuthenticatedActor, installedId: string): PluginVersionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM plugin_versions WHERE owner_scope = ? AND installed_plugin_id = ? ORDER BY created_at DESC`
      )
      .all(actor.ownerScope, installedId) as Array<{
      id: string;
      installed_plugin_id: string;
      owner_scope: string;
      version: string;
      manifest_json: string;
      change_note: string | null;
      created_at: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      installedPluginId: r.installed_plugin_id,
      ownerScope: r.owner_scope,
      version: r.version,
      manifest: JSON.parse(r.manifest_json) as PluginManifestContract,
      ...(r.change_note ? { changeNote: r.change_note } : {}),
      createdAt: r.created_at,
    }));
  }

  exportBundle(actor: AuthenticatedActor, installedId: string): PluginExportBundle {
    const plugin = this.getInstalled(actor, installedId);
    if (!plugin) {
      throw new ResearchError("Installed plugin not found", "invalid_request", { statusCode: 404 });
    }
    const secretKeys = new Set(plugin.manifest.configSchema.filter((f) => f.secret).map((f) => f.key));
    const nonSecretConfig: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(plugin.config)) {
      if (!secretKeys.has(k) && !/token|key|secret|password|auth/i.test(k)) {
        nonSecretConfig[k] = v;
      }
    }
    return {
      format: "resagent-plugin-v1",
      exportedAt: new Date().toISOString(),
      manifest: plugin.manifest,
      nonSecretConfig,
    };
  }

  removeInstalled(actor: AuthenticatedActor, installedId: string): boolean {
    const plugin = this.getInstalled(actor, installedId);
    if (!plugin) return false;

    this.unregisterPluginTools(plugin);
    this.credStore.deleteTargetSecrets(actor, "plugin", installedId);
    const info = this.db
      .prepare("DELETE FROM installed_plugins WHERE owner_scope = ? AND id = ?")
      .run(actor.ownerScope, installedId);
    if (Number(info.changes ?? 0) > 0) {
      this.recordActivity(actor, {
        integrationId: installedId,
        actionType: "plugin.removed",
        status: "ok",
        summary: `Removed plugin "${plugin.name}"`,
      });
    }
    return Number(info.changes ?? 0) > 0;
  }

  syncPluginToolsToRegistry(actor: AuthenticatedActor, plugin: InstalledPluginRecord): void {
    this.unregisterPluginTools(plugin);
    if (!plugin.enabled || plugin.status === "DISABLED" || plugin.status === "ARCHIVED") {
      return;
    }

    const grantedSet = new Set(plugin.grantedPermissions);
    const hasToolsPerm = grantedSet.has("tools:invoke");

    if (plugin.manifest.builtinAdapterId === "kb_search") {
      defaultToolRegistry.registerPluginTool(
        {
          pluginId: plugin.id,
          integrationName: plugin.name,
          authRequired: false,
          tool: {
            id: buildPluginToolId(plugin.id, "knowledge_search"),
            name: `${plugin.name}: Knowledge Search`,
            description: "Search authorized knowledge bases through Knowledge Corpus Bridge plugin.",
            category: "knowledge",
            riskClass: "READ_ONLY",
            requiredPermissions: ["tools:invoke"],
            requiredResources: ["knowledge_bases"],
            externalTransmission: false,
            sideEffect: "none",
            timeoutMs: 10_000,
            supportsCancellation: true,
            requiresApprovalByDefault: false,
            availability: hasToolsPerm ? "AVAILABLE" : "UNAVAILABLE",
            availabilityReason: hasToolsPerm ? undefined : "tools:invoke not granted to plugin",
            inputSchema: {
              type: "object",
              properties: { query: { type: "string" }, topK: { type: "number" } },
              required: ["query"],
            },
            sourceType: "plugin",
            pluginId: plugin.id,
          },
        },
        async (input, ctx: ToolExecutionContext) => {
          const args = input as { query: string; topK?: number };
          const kbs = new SqliteKnowledgeRepository(this.db).listKnowledgeBases(ctx.actor, {
            projectId: ctx.projectId ?? plugin.projectId,
          });
          return searchKnowledge(ctx.actor, {
            query: args.query,
            kbIds: kbs.map((k) => k.id),
            topK: args.topK ?? 5,
            strategy: "keyword",
          });
        }
      );
      return;
    }

    const ops: PluginHttpOperationSpec[] = plugin.manifest.httpOperations ?? [];
    for (const op of ops) {
      const toolId = buildPluginToolId(plugin.id, op.id);
      const isAvailable =
        hasToolsPerm &&
        (plugin.manifest.authRequirements.method === "none" || plugin.hasCredential);
      defaultToolRegistry.registerPluginTool(
        {
          pluginId: plugin.id,
          integrationName: plugin.name,
          authRequired: plugin.manifest.authRequirements.method !== "none",
          destinationDomain: plugin.manifest.baseUrl,
          tool: {
            id: toolId,
            name: `${plugin.name}: ${op.name}`,
            description: op.description,
            category: "connectors",
            riskClass: op.riskClass,
            requiredPermissions: ["tools:invoke"],
            requiredResources: [plugin.manifest.baseUrl || plugin.pluginId],
            externalTransmission: true,
            sideEffect: op.sideEffect,
            timeoutMs: op.timeoutMs,
            supportsCancellation: true,
            // Unknown or mutating plugin operations default to requiring approval unless explicitly marked safe READ
            requiresApprovalByDefault:
              op.requiresApprovalByDefault ||
              op.method !== "GET" ||
              op.riskClass === "EXTERNAL_WRITE" ||
              op.riskClass === "DESTRUCTIVE",
            availability: isAvailable ? "AVAILABLE" : "NOT_CONFIGURED",
            availabilityReason: isAvailable ? undefined : "Missing credentials or plugin permission grant",
            inputSchema: op.inputSchema,
            sourceType: "plugin",
            pluginId: plugin.id,
          },
        },
        async (input, ctx) => {
          assertPermission(ctx.actor, "tools:invoke");
          const credType =
            plugin.manifest.authRequirements.method === "api_key_header" ? "api_key" : "bearer_token";
          const secret = plugin.hasCredential
            ? this.credStore.getSecret(ctx.actor, {
                targetKind: "plugin",
                targetId: plugin.id,
                credentialType: credType,
              })?.plaintext
            : undefined;
          return executeDeclarativePluginOperation({
            manifest: plugin.manifest,
            operation: op,
            args: (input as Record<string, unknown>) ?? {},
            secretToken: secret,
            signal: ctx.signal,
          });
        }
      );
    }
  }

  private unregisterPluginTools(plugin: InstalledPluginRecord): void {
    defaultToolRegistry.unregister(buildPluginToolId(plugin.id, "knowledge_search"));
    for (const op of plugin.manifest.httpOperations ?? []) {
      defaultToolRegistry.unregister(buildPluginToolId(plugin.id, op.id));
    }
  }

  private recordActivity(
    actor: AuthenticatedActor,
    entry: { integrationId: string; actionType: string; status: "ok" | "error"; summary: string }
  ): void {
    this.db
      .prepare(
        `INSERT INTO integration_activity (id, owner_scope, integration_id, action_type, status, summary, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `iact_${randomUUID().slice(0, 12)}`,
        actor.ownerScope,
        entry.integrationId,
        entry.actionType,
        entry.status,
        entry.summary,
        new Date().toISOString()
      );
  }
}
