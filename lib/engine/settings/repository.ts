import type { DatabaseSync } from "node:sqlite";
import type {
  AppSettings,
  AppSettingsPatch,
  AuthenticatedActor,
  PersistedSettingsEnvelope,
  SafeProviderMetadata,
  SettingsRepository,
} from "../../core/contracts";
import { DEFAULT_APP_SETTINGS, mergeAppSettings } from "../../core/validation";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { SqliteProviderConfigRepository } from "../providers/repository";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";
import { isCredentialEncryptionConfigured } from "../security/secrets";

function buildSafeProviderMetadata(
  db: DatabaseSync,
  actor: AuthenticatedActor
): SafeProviderMetadata {
  const env = getEngineEnvConfig();
  const providerRepo = new SqliteProviderConfigRepository(db);
  const views = providerRepo.listProviders(actor);
  const configuredProviders = views
    .filter((v) => v.status === "configured")
    .map((v) => v.providerId);

  return {
    openrouterConfigured: configuredProviders.includes("openrouter"),
    nvidiaConfigured: configuredProviders.includes("nvidia"),
    configuredProviders,
    byokEncryptionConfigured: isCredentialEncryptionConfigured(),
    // Security policy: paid fallback is strictly server-controlled and cannot be enabled by client settings.
    allowPaidModelFallback: env.allowPaidModelFallback,
    defaultTargetRuntime: "Node.js 24 LTS",
  };
}

export class SqliteSettingsRepository implements SettingsRepository {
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

  getSettings(actor: AuthenticatedActor): PersistedSettingsEnvelope {
    assertPermission(actor, "settings:read");
    const row = this.db
      .prepare("SELECT settings_json, updated_at FROM operator_settings WHERE owner_scope = ?")
      .get(actor.ownerScope) as { settings_json?: string; updated_at?: string } | undefined;

    let merged = DEFAULT_APP_SETTINGS;
    if (row?.settings_json) {
      try {
        const parsed = JSON.parse(row.settings_json) as Partial<AppSettings>;
        merged = mergeAppSettings(DEFAULT_APP_SETTINGS, parsed);
      } catch {
        merged = DEFAULT_APP_SETTINGS;
      }
    }

    return {
      ownerScope: actor.ownerScope,
      settings: merged,
      providerMetadata: buildSafeProviderMetadata(this.db, actor),
      updatedAt: row?.updated_at ?? new Date().toISOString(),
    };
  }

  updateSettings(
    actor: AuthenticatedActor,
    patch: AppSettingsPatch
  ): PersistedSettingsEnvelope {
    assertPermission(actor, "settings:write");
    const current = this.getSettings(actor);
    const next = mergeAppSettings(current.settings, patch);
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO operator_settings (owner_scope, settings_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(owner_scope) DO UPDATE SET
           settings_json = excluded.settings_json,
           updated_at = excluded.updated_at`
      )
      .run(actor.ownerScope, JSON.stringify(next), now);

    return {
      ownerScope: actor.ownerScope,
      settings: next,
      providerMetadata: buildSafeProviderMetadata(this.db, actor),
      updatedAt: now,
    };
  }
}

export function getSettingsRepository(): SqliteSettingsRepository {
  return new SqliteSettingsRepository();
}
