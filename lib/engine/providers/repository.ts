import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AuthenticatedActor,
  ProviderConfigStatus,
  ProviderConfigView,
} from "../../core/contracts";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission, assertResourceOwnership } from "../security/authz";
import {
  decryptCredential,
  encryptCredential,
  isCredentialEncryptionConfigured,
  maskApiKey,
} from "../security/secrets";
import { logEvent } from "../logger";
import {
  PROVIDER_DESCRIPTORS,
  getEnvApiKeyForProvider,
  getEnvBaseUrlForProvider,
  validateProviderBaseUrl,
} from "./endpoints";
import { SUPPORTED_PROVIDER_IDS, type ApiKeys, type ProviderId } from "../types";

export interface ResolvedProviderCredentials {
  providerId: ProviderId;
  enabled: boolean;
  apiKey?: string;
  baseUrl?: string;
  source: "byok" | "env" | "none";
}

function safeParseCustomModels(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

export class SqliteProviderConfigRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    if (db) {
      this.db = db;
    } else {
      const repo = getResearchRepository() as unknown as {
        getDatabaseHandle?: () => DatabaseSync;
      };
      if (typeof repo?.getDatabaseHandle !== "function") {
        throw new ResearchError("SQLite repository unavailable", "persistence_failure");
      }
      this.db = repo.getDatabaseHandle();
    }
  }

  private getRow(ownerScope: string, providerId: ProviderId): Record<string, unknown> | undefined {
    return this.db
      .prepare("SELECT * FROM provider_configs WHERE owner_scope = ? AND provider_id = ?")
      .get(ownerScope, providerId) as Record<string, unknown> | undefined;
  }

  listProviders(actor: AuthenticatedActor): ProviderConfigView[] {
    assertPermission(actor, "settings:read");
    const rows = this.db
      .prepare("SELECT * FROM provider_configs WHERE owner_scope = ?")
      .all(actor.ownerScope) as Array<Record<string, unknown>>;
    const byProvider = new Map<string, Record<string, unknown>>();
    for (const r of rows) {
      byProvider.set(String(r.provider_id), r);
    }
    const encryptionReady = isCredentialEncryptionConfigured();

    return SUPPORTED_PROVIDER_IDS.map((providerId) => {
      const descriptor = PROVIDER_DESCRIPTORS[providerId];
      const row = byProvider.get(providerId);
      const envKey = getEnvApiKeyForProvider(providerId);
      const envBaseUrl = getEnvBaseUrlForProvider(providerId);
      const envConfigured = descriptor.requiresApiKey ? Boolean(envKey) : Boolean(envBaseUrl);
      const hasStoredKey = Boolean(row?.encrypted_api_key);
      const storedBaseUrl = row?.base_url ? String(row.base_url) : undefined;
      const enabled = row ? Boolean(row.enabled) : true;
      const isDefault = row ? Boolean(row.is_default) : false;

      const hasUsableCredential = descriptor.requiresApiKey
        ? hasStoredKey || envConfigured
        : Boolean(storedBaseUrl || envBaseUrl);

      let status: ProviderConfigStatus = "not_configured";
      if (!enabled) {
        status = "disabled";
      } else if (hasStoredKey && !encryptionReady) {
        status = "encryption_required";
      } else if (hasUsableCredential) {
        status = "configured";
      }

      return {
        id: row?.id ? String(row.id) : `prov_${providerId}`,
        providerId,
        displayName: row?.display_name ? String(row.display_name) : descriptor.displayName,
        baseUrl: storedBaseUrl ?? (descriptor.supportsCustomBaseUrl ? envBaseUrl : descriptor.defaultBaseUrl),
        enabled,
        isDefault,
        hasStoredKey,
        envConfigured,
        keyHint: row?.key_hint ? String(row.key_hint) : envKey ? maskApiKey(envKey) : undefined,
        encryptionReady,
        status,
        customModels: safeParseCustomModels(row?.custom_models_json),
        lastTestStatus: row?.last_test_status
          ? (String(row.last_test_status) as "passed" | "failed" | "untested")
          : "untested",
        lastTestAt: row?.last_test_at ? String(row.last_test_at) : undefined,
        lastTestError: row?.last_test_error ? String(row.last_test_error) : undefined,
        updatedAt: row?.updated_at ? String(row.updated_at) : new Date(0).toISOString(),
      };
    });
  }

  async upsertProviderConfig(
    actor: AuthenticatedActor,
    input: {
      providerId: ProviderId;
      displayName?: string;
      baseUrl?: string | null;
      apiKey?: string;
      clearApiKey?: boolean;
      enabled?: boolean;
      isDefault?: boolean;
      customModels?: string[];
    }
  ): Promise<ProviderConfigView> {
    assertPermission(actor, "settings:write");
    const descriptor = PROVIDER_DESCRIPTORS[input.providerId];
    const existing = this.getRow(actor.ownerScope, input.providerId);
    const now = new Date().toISOString();

    let validatedBaseUrl: string | null = existing?.base_url ? String(existing.base_url) : null;
    if (input.baseUrl === null) {
      validatedBaseUrl = null;
    } else if (input.baseUrl !== undefined) {
      validatedBaseUrl = input.baseUrl.trim()
        ? await validateProviderBaseUrl(input.providerId, input.baseUrl)
        : null;
    }

    let encryptedApiKey = existing?.encrypted_api_key ? String(existing.encrypted_api_key) : null;
    let keyHint = existing?.key_hint ? String(existing.key_hint) : null;
    let keyVersion = existing?.encryption_key_version
      ? String(existing.encryption_key_version)
      : null;

    if (input.clearApiKey) {
      encryptedApiKey = null;
      keyHint = null;
      keyVersion = null;
    } else if (input.apiKey && input.apiKey.trim().length > 0) {
      const sealed = encryptCredential(input.apiKey.trim(), {
        ownerScope: actor.ownerScope,
        providerId: input.providerId,
      });
      encryptedApiKey = sealed.envelopeJson;
      keyHint = sealed.keyHint;
      keyVersion = sealed.keyVersion;
    }

    const id = existing?.id
      ? String(existing.id)
      : `pcfg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const displayName =
      input.displayName?.trim() ||
      (existing?.display_name ? String(existing.display_name) : descriptor.displayName);
    const enabled = input.enabled !== undefined ? input.enabled : existing ? Boolean(existing.enabled) : true;
    const isDefault =
      input.isDefault !== undefined ? input.isDefault : existing ? Boolean(existing.is_default) : false;
    const customModels =
      input.customModels !== undefined
        ? Array.from(new Set(input.customModels.map((m) => m.trim()).filter(Boolean)))
        : safeParseCustomModels(existing?.custom_models_json);

    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (isDefault) {
        this.db
          .prepare("UPDATE provider_configs SET is_default = 0 WHERE owner_scope = ?")
          .run(actor.ownerScope);
      }

      if (existing) {
        this.db
          .prepare(
            `UPDATE provider_configs
             SET display_name = ?, base_url = ?, enabled = ?, is_default = ?,
                 encrypted_api_key = ?, key_hint = ?, encryption_key_version = ?,
                 custom_models_json = ?, updated_at = ?
             WHERE owner_scope = ? AND provider_id = ?`
          )
          .run(
            displayName,
            validatedBaseUrl,
            enabled ? 1 : 0,
            isDefault ? 1 : 0,
            encryptedApiKey,
            keyHint,
            keyVersion,
            JSON.stringify(customModels),
            now,
            actor.ownerScope,
            input.providerId
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO provider_configs (
              id, owner_scope, provider_id, display_name, base_url, enabled, is_default,
              encrypted_api_key, key_hint, encryption_key_version, custom_models_json,
              last_test_status, last_test_at, last_test_error, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untested', NULL, NULL, ?, ?)`
          )
          .run(
            id,
            actor.ownerScope,
            input.providerId,
            displayName,
            validatedBaseUrl,
            enabled ? 1 : 0,
            isDefault ? 1 : 0,
            encryptedApiKey,
            keyHint,
            keyVersion,
            JSON.stringify(customModels),
            now,
            now
          );
      }
      this.db.exec("COMMIT");
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore
      }
      throw err;
    }

    logEvent("info", "provider_config_updated", {
      actorScope: actor.ownerScope,
      provider: input.providerId,
      operation: "provider_upsert",
      outcome: "ok",
    });

    const all = this.listProviders(actor);
    return all.find((p) => p.providerId === input.providerId)!;
  }

  deleteProviderConfig(actor: AuthenticatedActor, providerId: ProviderId): boolean {
    assertPermission(actor, "settings:write");
    const row = this.getRow(actor.ownerScope, providerId);
    if (!row) return false;
    assertResourceOwnership(actor, { ownerScope: String(row.owner_scope) }, "provider_config");
    const info = this.db
      .prepare("DELETE FROM provider_configs WHERE owner_scope = ? AND provider_id = ?")
      .run(actor.ownerScope, providerId);
    return Number(info.changes ?? 0) > 0;
  }

  recordConnectionTestResult(
    actor: AuthenticatedActor,
    providerId: ProviderId,
    result: { ok: boolean; error?: string }
  ): void {
    assertPermission(actor, "settings:write");
    const now = new Date().toISOString();
    const existing = this.getRow(actor.ownerScope, providerId);
    if (existing) {
      this.db
        .prepare(
          `UPDATE provider_configs
           SET last_test_status = ?, last_test_at = ?, last_test_error = ?, updated_at = ?
           WHERE owner_scope = ? AND provider_id = ?`
        )
        .run(
          result.ok ? "passed" : "failed",
          now,
          result.ok ? null : (result.error ?? "Connection test failed").slice(0, 300),
          now,
          actor.ownerScope,
          providerId
        );
      return;
    }
    const descriptor = PROVIDER_DESCRIPTORS[providerId];
    this.db
      .prepare(
        `INSERT INTO provider_configs (
          id, owner_scope, provider_id, display_name, base_url, enabled, is_default,
          encrypted_api_key, key_hint, encryption_key_version, custom_models_json,
          last_test_status, last_test_at, last_test_error, created_at, updated_at
        ) VALUES (?, ?, ?, ?, NULL, 1, 0, NULL, NULL, NULL, '[]', ?, ?, ?, ?, ?)`
      )
      .run(
        `pcfg_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`,
        actor.ownerScope,
        providerId,
        descriptor.displayName,
        result.ok ? "passed" : "failed",
        now,
        result.ok ? null : (result.error ?? "Connection test failed").slice(0, 300),
        now,
        now
      );
  }

  /**
   * Server-internal only: decrypts stored BYOK credentials and merges with environment credentials
   * into an ephemeral ApiKeys object used only during server-side execution.
   */
  resolveExecutionApiKeys(actor: AuthenticatedActor): ApiKeys {
    const providerKeys: Partial<Record<ProviderId, string>> = {};
    const providerBaseUrls: Partial<Record<ProviderId, string>> = {};

    const rows = this.db
      .prepare("SELECT * FROM provider_configs WHERE owner_scope = ?")
      .all(actor.ownerScope) as Array<Record<string, unknown>>;
    const byProvider = new Map<string, Record<string, unknown>>();
    for (const r of rows) {
      byProvider.set(String(r.provider_id), r);
    }

    for (const providerId of SUPPORTED_PROVIDER_IDS) {
      const descriptor = PROVIDER_DESCRIPTORS[providerId];
      const row = byProvider.get(providerId);
      if (row && !row.enabled) {
        continue;
      }

      if (row?.base_url) {
        providerBaseUrls[providerId] = String(row.base_url);
      } else {
        const envBase = getEnvBaseUrlForProvider(providerId);
        if (envBase) providerBaseUrls[providerId] = envBase;
      }

      let resolvedKey: string | undefined;
      if (row?.encrypted_api_key) {
        if (isCredentialEncryptionConfigured()) {
          resolvedKey = decryptCredential(String(row.encrypted_api_key), {
            ownerScope: actor.ownerScope,
            providerId,
          });
        }
      } else {
        resolvedKey = getEnvApiKeyForProvider(providerId);
      }

      if (resolvedKey) {
        providerKeys[providerId] = resolvedKey;
      } else if (!descriptor.requiresApiKey && providerBaseUrls[providerId]) {
        // Keyless local OpenAI-compatible runtime explicitly allowlisted by server config
        providerKeys[providerId] = "";
      }
    }

    return {
      nvidiaKey: providerKeys.nvidia,
      openrouterKey: providerKeys.openrouter,
      providerKeys,
      providerBaseUrls,
    };
  }
}

export function getProviderConfigRepository(): SqliteProviderConfigRepository {
  return new SqliteProviderConfigRepository();
}
