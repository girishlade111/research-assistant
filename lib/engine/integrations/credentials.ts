import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import {
  decryptCredential,
  encryptCredential,
  isCredentialEncryptionConfigured,
} from "../security/secrets";

export function getIntegrationDbHandle(db?: DatabaseSync): DatabaseSync {
  if (db) return db;
  const repo = getResearchRepository() as unknown as {
    getDatabaseHandle?: () => DatabaseSync;
  };
  if (typeof repo?.getDatabaseHandle !== "function") {
    throw new ResearchError("SQLite repository unavailable", "persistence_failure");
  }
  return repo.getDatabaseHandle();
}

export type CredentialTargetKind = "plugin" | "mcp_server" | "connector";
export type IntegrationCredentialType = "api_key" | "bearer_token" | "oauth_access" | "oauth_refresh";

function aadProviderId(targetKind: CredentialTargetKind, targetId: string, credentialType: IntegrationCredentialType): string {
  return `integration:${targetKind}:${targetId}:${credentialType}`;
}

export class SqliteIntegrationCredentialStore {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getIntegrationDbHandle(db);
  }

  isEncryptionReady(): boolean {
    return isCredentialEncryptionConfigured();
  }

  saveSecret(
    actor: AuthenticatedActor,
    params: {
      targetKind: CredentialTargetKind;
      targetId: string;
      credentialType: IntegrationCredentialType;
      plaintext: string;
      expiresAt?: string | null;
    }
  ): { keyHint: string; keyVersion: string } {
    const providerId = aadProviderId(params.targetKind, params.targetId, params.credentialType);
    const { envelopeJson, keyVersion, keyHint } = encryptCredential(params.plaintext, {
      ownerScope: actor.ownerScope,
      providerId,
    });
    const now = new Date().toISOString();
    const id = `icred_${randomUUID().slice(0, 12)}`;
    this.db
      .prepare(
        `INSERT INTO integration_credentials (
          id, owner_scope, owner_actor_id, target_kind, target_id, credential_type,
          encrypted_envelope, key_version, key_hint, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_scope, target_kind, target_id, credential_type)
        DO UPDATE SET
          encrypted_envelope = excluded.encrypted_envelope,
          key_version = excluded.key_version,
          key_hint = excluded.key_hint,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at`
      )
      .run(
        id,
        actor.ownerScope,
        actor.actorId,
        params.targetKind,
        params.targetId,
        params.credentialType,
        envelopeJson,
        keyVersion,
        keyHint,
        params.expiresAt ?? null,
        now,
        now
      );
    return { keyHint, keyVersion };
  }

  getSecret(
    actor: AuthenticatedActor,
    params: {
      targetKind: CredentialTargetKind;
      targetId: string;
      credentialType: IntegrationCredentialType;
    }
  ): { plaintext: string; keyHint: string; expiresAt?: string } | null {
    const row = this.db
      .prepare(
        `SELECT encrypted_envelope, key_hint, expires_at
         FROM integration_credentials
         WHERE owner_scope = ? AND target_kind = ? AND target_id = ? AND credential_type = ?`
      )
      .get(actor.ownerScope, params.targetKind, params.targetId, params.credentialType) as
      | { encrypted_envelope: string; key_hint: string; expires_at: string | null }
      | undefined;

    if (!row) return null;
    const providerId = aadProviderId(params.targetKind, params.targetId, params.credentialType);
    const plaintext = decryptCredential(row.encrypted_envelope, {
      ownerScope: actor.ownerScope,
      providerId,
    });
    return {
      plaintext,
      keyHint: row.key_hint,
      ...(row.expires_at ? { expiresAt: row.expires_at } : {}),
    };
  }

  deleteTargetSecrets(
    actor: AuthenticatedActor,
    targetKind: CredentialTargetKind,
    targetId: string
  ): number {
    const info = this.db
      .prepare(
        `DELETE FROM integration_credentials
         WHERE owner_scope = ? AND target_kind = ? AND target_id = ?`
      )
      .run(actor.ownerScope, targetKind, targetId);
    return Number(info.changes ?? 0);
  }
}
