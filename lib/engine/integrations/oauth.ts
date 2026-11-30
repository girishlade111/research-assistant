import crypto, { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  ConnectorProviderKey,
  OAuthAuthorizationSessionRecord,
} from "../../core/integrations";
import { ResearchError } from "../errors";
import { sha256Hex } from "../knowledge/chunker";
import { decryptCredential, encryptCredential } from "../security/secrets";
import { getIntegrationDbHandle, SqliteIntegrationCredentialStore } from "./credentials";
import { executeValidatedIntegrationFetch } from "./http";

export interface OAuthProviderSpec {
  providerKey: ConnectorProviderKey;
  authorizationEndpoint: string;
  tokenEndpoint: string;
  revocationEndpoint?: string;
  clientIdEnvVar: string;
  clientSecretEnvVar: string;
  defaultScopes: string[];
  writeScopes: string[];
  supportsPkce: boolean;
  supportsRefreshToken: boolean;
}

export const OAUTH_PROVIDER_SPECS: Partial<Record<ConnectorProviderKey, OAuthProviderSpec>> = {
  google_drive: {
    providerKey: "google_drive",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    revocationEndpoint: "https://oauth2.googleapis.com/revoke",
    clientIdEnvVar: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_OAUTH_CLIENT_SECRET",
    defaultScopes: ["https://www.googleapis.com/auth/drive.readonly"],
    writeScopes: ["https://www.googleapis.com/auth/drive.file"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  google_docs: {
    providerKey: "google_docs",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    revocationEndpoint: "https://oauth2.googleapis.com/revoke",
    clientIdEnvVar: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_OAUTH_CLIENT_SECRET",
    defaultScopes: [
      "https://www.googleapis.com/auth/documents.readonly",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
    writeScopes: ["https://www.googleapis.com/auth/documents"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  google_sheets: {
    providerKey: "google_sheets",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    revocationEndpoint: "https://oauth2.googleapis.com/revoke",
    clientIdEnvVar: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_OAUTH_CLIENT_SECRET",
    defaultScopes: [
      "https://www.googleapis.com/auth/spreadsheets.readonly",
      "https://www.googleapis.com/auth/drive.readonly",
    ],
    writeScopes: ["https://www.googleapis.com/auth/spreadsheets"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  gmail: {
    providerKey: "gmail",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    revocationEndpoint: "https://oauth2.googleapis.com/revoke",
    clientIdEnvVar: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_OAUTH_CLIENT_SECRET",
    defaultScopes: ["https://www.googleapis.com/auth/gmail.readonly"],
    writeScopes: ["https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.send"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  google_calendar: {
    providerKey: "google_calendar",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    revocationEndpoint: "https://oauth2.googleapis.com/revoke",
    clientIdEnvVar: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_OAUTH_CLIENT_SECRET",
    defaultScopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    writeScopes: ["https://www.googleapis.com/auth/calendar.events"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  google_slides: {
    providerKey: "google_slides",
    authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenEndpoint: "https://oauth2.googleapis.com/token",
    revocationEndpoint: "https://oauth2.googleapis.com/revoke",
    clientIdEnvVar: "GOOGLE_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "GOOGLE_OAUTH_CLIENT_SECRET",
    defaultScopes: ["https://www.googleapis.com/auth/presentations.readonly"],
    writeScopes: ["https://www.googleapis.com/auth/presentations"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  microsoft_onedrive: {
    providerKey: "microsoft_onedrive",
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientIdEnvVar: "MICROSOFT_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "MICROSOFT_OAUTH_CLIENT_SECRET",
    defaultScopes: ["Files.Read", "User.Read", "offline_access"],
    writeScopes: ["Files.ReadWrite"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  microsoft_sharepoint: {
    providerKey: "microsoft_sharepoint",
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientIdEnvVar: "MICROSOFT_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "MICROSOFT_OAUTH_CLIENT_SECRET",
    defaultScopes: ["Sites.Read.All", "User.Read", "offline_access"],
    writeScopes: ["Sites.ReadWrite.All"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  microsoft_outlook_mail: {
    providerKey: "microsoft_outlook_mail",
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientIdEnvVar: "MICROSOFT_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "MICROSOFT_OAUTH_CLIENT_SECRET",
    defaultScopes: ["Mail.Read", "User.Read", "offline_access"],
    writeScopes: ["Mail.Send", "Mail.ReadWrite"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  microsoft_outlook_calendar: {
    providerKey: "microsoft_outlook_calendar",
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientIdEnvVar: "MICROSOFT_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "MICROSOFT_OAUTH_CLIENT_SECRET",
    defaultScopes: ["Calendars.Read", "User.Read", "offline_access"],
    writeScopes: ["Calendars.ReadWrite"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  microsoft_word: {
    providerKey: "microsoft_word",
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientIdEnvVar: "MICROSOFT_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "MICROSOFT_OAUTH_CLIENT_SECRET",
    defaultScopes: ["Files.Read", "User.Read", "offline_access"],
    writeScopes: ["Files.ReadWrite"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  microsoft_excel: {
    providerKey: "microsoft_excel",
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientIdEnvVar: "MICROSOFT_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "MICROSOFT_OAUTH_CLIENT_SECRET",
    defaultScopes: ["Files.Read", "User.Read", "offline_access"],
    writeScopes: ["Files.ReadWrite"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  microsoft_teams: {
    providerKey: "microsoft_teams",
    authorizationEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    tokenEndpoint: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    clientIdEnvVar: "MICROSOFT_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "MICROSOFT_OAUTH_CLIENT_SECRET",
    defaultScopes: ["Channel.ReadBasic.All", "Team.ReadBasic.All", "User.Read", "offline_access"],
    writeScopes: ["ChannelMessage.Send"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  notion: {
    providerKey: "notion",
    authorizationEndpoint: "https://api.notion.com/v1/oauth/authorize",
    tokenEndpoint: "https://api.notion.com/v1/oauth/token",
    clientIdEnvVar: "NOTION_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "NOTION_OAUTH_CLIENT_SECRET",
    defaultScopes: [],
    writeScopes: [],
    supportsPkce: false,
    supportsRefreshToken: false,
  },
  github: {
    providerKey: "github",
    authorizationEndpoint: "https://github.com/login/oauth/authorize",
    tokenEndpoint: "https://github.com/login/oauth/access_token",
    clientIdEnvVar: "GITHUB_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "GITHUB_OAUTH_CLIENT_SECRET",
    defaultScopes: ["read:user", "public_repo"],
    writeScopes: ["repo"],
    supportsPkce: true,
    supportsRefreshToken: true,
  },
  slack: {
    providerKey: "slack",
    authorizationEndpoint: "https://slack.com/oauth/v2/authorize",
    tokenEndpoint: "https://slack.com/api/oauth.v2.access",
    revocationEndpoint: "https://slack.com/api/auth.revoke",
    clientIdEnvVar: "SLACK_OAUTH_CLIENT_ID",
    clientSecretEnvVar: "SLACK_OAUTH_CLIENT_SECRET",
    defaultScopes: ["channels:read", "channels:history", "users:read"],
    writeScopes: ["chat:write"],
    supportsPkce: false,
    supportsRefreshToken: true,
  },
};

// In-process per-connector refresh mutex preventing concurrent unsafe token refresh races
const refreshLocks = new Map<string, Promise<string>>();

export class OAuthAuthorizationService {
  private readonly db: DatabaseSync;
  private readonly credStore: SqliteIntegrationCredentialStore;

  constructor(db?: DatabaseSync, credStore?: SqliteIntegrationCredentialStore) {
    this.db = getIntegrationDbHandle(db);
    this.credStore = credStore ?? new SqliteIntegrationCredentialStore(this.db);
  }

  isProviderEnvConfigured(providerKey: ConnectorProviderKey): boolean {
    const spec = OAUTH_PROVIDER_SPECS[providerKey];
    if (!spec) return false;
    return Boolean(process.env[spec.clientIdEnvVar]?.trim());
  }

  validateRedirectUri(redirectUri: string, requestOrigin: string): string {
    let parsed: URL;
    try {
      parsed = new URL(redirectUri);
    } catch {
      throw new ResearchError("Invalid OAuth redirectUri", "invalid_request", { statusCode: 400 });
    }
    if (parsed.origin !== requestOrigin) {
      throw new ResearchError("OAuth redirectUri must match application origin", "unauthorized", {
        statusCode: 400,
      });
    }
    if (parsed.pathname !== "/api/connectors/oauth/callback") {
      throw new ResearchError("Invalid OAuth callback path", "invalid_request", { statusCode: 400 });
    }
    return parsed.toString();
  }

  initiateAuthorization(
    actor: AuthenticatedActor,
    params: {
      providerKey: ConnectorProviderKey;
      connectorInstanceId: string;
      requestOrigin: string;
      redirectUri?: string;
      requestedScopes?: string[];
    }
  ): {
    session: OAuthAuthorizationSessionRecord;
    authorizationUrl: string;
    state: string;
    envConfigured: boolean;
  } {
    const spec = OAUTH_PROVIDER_SPECS[params.providerKey];
    if (!spec) {
      throw new ResearchError(`OAuth not supported for provider ${params.providerKey}`, "invalid_request", {
        statusCode: 400,
      });
    }
    const clientId = process.env[spec.clientIdEnvVar]?.trim() || "MISSING_OAUTH_CLIENT_ID";
    const envConfigured = Boolean(process.env[spec.clientIdEnvVar]?.trim());

    const redirectUri = this.validateRedirectUri(
      params.redirectUri ?? `${params.requestOrigin}/api/connectors/oauth/callback`,
      params.requestOrigin
    );

    const allowedScopePool = new Set([...spec.defaultScopes, ...spec.writeScopes]);
    const requestedScopes =
      params.requestedScopes && params.requestedScopes.length > 0
        ? params.requestedScopes.filter((s) => allowedScopePool.has(s))
        : [...spec.defaultScopes];

    const state = crypto.randomBytes(24).toString("base64url");
    const stateHash = sha256Hex(state);
    const nonce = crypto.randomBytes(16).toString("base64url");
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = crypto
      .createHash("sha256")
      .update(codeVerifier, "utf8")
      .digest("base64url");

    const sessionId = `oauth_${randomUUID().slice(0, 12)}`;
    const { envelopeJson: codeVerifierEncrypted } = encryptCredential(codeVerifier, {
      ownerScope: actor.ownerScope,
      providerId: `oauth_session:${sessionId}`,
    });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + 10 * 60_000).toISOString();
    this.db
      .prepare(
        `INSERT INTO oauth_authorization_sessions (
          id, owner_scope, owner_actor_id, provider_key, connector_instance_id,
          state_hash, code_verifier_encrypted, nonce_hash, redirect_uri,
          requested_scopes_json, status, expires_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`
      )
      .run(
        sessionId,
        actor.ownerScope,
        actor.actorId,
        params.providerKey,
        params.connectorInstanceId,
        stateHash,
        codeVerifierEncrypted,
        sha256Hex(nonce),
        redirectUri,
        JSON.stringify(requestedScopes),
        expiresAt,
        now.toISOString()
      );

    const authUrl = new URL(spec.authorizationEndpoint);
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("state", state);
    if (requestedScopes.length > 0) {
      authUrl.searchParams.set("scope", requestedScopes.join(" "));
    }
    if (spec.supportsPkce) {
      authUrl.searchParams.set("code_challenge", codeChallenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
    }
    if (params.providerKey.startsWith("google_") || params.providerKey === "gmail") {
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent");
    }

    return {
      session: {
        id: sessionId,
        ownerScope: actor.ownerScope,
        ownerActorId: actor.actorId,
        providerKey: params.providerKey,
        connectorInstanceId: params.connectorInstanceId,
        redirectUri,
        requestedScopes,
        codeChallengeMethod: "S256",
        status: "PENDING",
        expiresAt,
        createdAt: now.toISOString(),
      },
      authorizationUrl: authUrl.toString(),
      state,
      envConfigured,
    };
  }

  async completeCallback(
    actor: AuthenticatedActor,
    params: {
      state: string;
      code: string;
      expectedOrigin: string;
      providerKey?: ConnectorProviderKey;
    }
  ): Promise<{
    connectorInstanceId: string;
    providerKey: ConnectorProviderKey;
    grantedScopes: string[];
    tokenExpiresAt?: string;
  }> {
    if (!params.state || !params.code) {
      throw new ResearchError("OAuth state and code are required", "invalid_request", { statusCode: 400 });
    }
    const stateHash = sha256Hex(params.state);
    const row = this.db
      .prepare(
        `SELECT id, owner_scope, owner_actor_id, provider_key, connector_instance_id,
                code_verifier_encrypted, redirect_uri, requested_scopes_json, status, expires_at
         FROM oauth_authorization_sessions WHERE state_hash = ?`
      )
      .get(stateHash) as
      | {
          id: string;
          owner_scope: string;
          owner_actor_id: string;
          provider_key: ConnectorProviderKey;
          connector_instance_id: string;
          code_verifier_encrypted: string;
          redirect_uri: string;
          requested_scopes_json: string;
          status: string;
          expires_at: string;
        }
      | undefined;

    if (!row) {
      throw new ResearchError("Invalid or unknown OAuth state", "unauthorized", { statusCode: 400 });
    }
    if (row.owner_scope !== actor.ownerScope || row.owner_actor_id !== actor.actorId) {
      throw new ResearchError("OAuth state belongs to a different actor", "unauthorized", { statusCode: 403 });
    }
    if (params.providerKey && params.providerKey !== row.provider_key) {
      throw new ResearchError("OAuth provider mix-up rejected", "unauthorized", { statusCode: 400 });
    }
    if (row.status !== "PENDING") {
      throw new ResearchError("OAuth state replay rejected", "unauthorized", { statusCode: 409 });
    }
    if (Date.parse(row.expires_at) <= Date.now()) {
      this.db
        .prepare("UPDATE oauth_authorization_sessions SET status = 'EXPIRED' WHERE id = ?")
        .run(row.id);
      throw new ResearchError("OAuth authorization session expired", "unauthorized", { statusCode: 400 });
    }
    this.validateRedirectUri(row.redirect_uri, params.expectedOrigin);

    // Atomically mark session COMPLETED before token exchange so state cannot be replayed
    const updateInfo = this.db
      .prepare(
        `UPDATE oauth_authorization_sessions
         SET status = 'COMPLETED', completed_at = ?
         WHERE id = ? AND status = 'PENDING'`
      )
      .run(new Date().toISOString(), row.id);
    if (Number(updateInfo.changes ?? 0) === 0) {
      throw new ResearchError("OAuth state already consumed", "unauthorized", { statusCode: 409 });
    }

    const spec = OAUTH_PROVIDER_SPECS[row.provider_key];
    if (!spec) {
      throw new ResearchError("Unsupported OAuth provider", "invalid_request", { statusCode: 400 });
    }
    const clientId = process.env[spec.clientIdEnvVar]?.trim();
    const clientSecret = process.env[spec.clientSecretEnvVar]?.trim();
    if (!clientId || !clientSecret) {
      throw new ResearchError(
        `OAuth server credentials missing (${spec.clientIdEnvVar} / ${spec.clientSecretEnvVar})`,
        "provider_auth",
        { statusCode: 503, providerCode: "MISSING_CONFIGURATION" }
      );
    }

    const codeVerifier = decryptCredential(row.code_verifier_encrypted, {
      ownerScope: actor.ownerScope,
      providerId: `oauth_session:${row.id}`,
    });

    const form = new URLSearchParams({
      grant_type: "authorization_code",
      code: params.code,
      redirect_uri: row.redirect_uri,
      client_id: clientId,
      client_secret: clientSecret,
    });
    if (spec.supportsPkce) {
      form.set("code_verifier", codeVerifier);
    }

    const res = await executeValidatedIntegrationFetch(spec.tokenEndpoint, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: form.toString(),
    });

    if (res.status < 200 || res.status >= 300) {
      throw new ResearchError(`OAuth token exchange failed (${res.status})`, "provider_auth", {
        statusCode: 502,
      });
    }

    const tokenJson = JSON.parse(res.text) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };
    if (!tokenJson.access_token) {
      throw new ResearchError("OAuth token response missing access_token", "provider_auth", {
        statusCode: 502,
      });
    }

    const expiresAt = tokenJson.expires_in
      ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString()
      : undefined;

    const requestedScopes = JSON.parse(row.requested_scopes_json) as string[];
    const grantedScopes = tokenJson.scope
      ? tokenJson.scope.split(/[\s,]+/).filter(Boolean)
      : requestedScopes;

    const saved = this.credStore.saveSecret(actor, {
      targetKind: "connector",
      targetId: row.connector_instance_id,
      credentialType: "oauth_access",
      plaintext: tokenJson.access_token,
      expiresAt,
    });
    if (tokenJson.refresh_token) {
      this.credStore.saveSecret(actor, {
        targetKind: "connector",
        targetId: row.connector_instance_id,
        credentialType: "oauth_refresh",
        plaintext: tokenJson.refresh_token,
      });
    }

    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE connector_instances
         SET status = 'CONNECTED',
             has_credential = 1,
             credential_hint = ?,
             granted_scopes_json = ?,
             token_expires_at = ?,
             last_error = NULL,
             last_error_code = NULL,
             last_success_at = ?,
             updated_at = ?
         WHERE owner_scope = ? AND id = ?`
      )
      .run(
        saved.keyHint,
        JSON.stringify(grantedScopes),
        expiresAt ?? null,
        now,
        now,
        actor.ownerScope,
        row.connector_instance_id
      );

    return {
      connectorInstanceId: row.connector_instance_id,
      providerKey: row.provider_key,
      grantedScopes,
      tokenExpiresAt: expiresAt,
    };
  }

  async refreshAccessToken(
    actor: AuthenticatedActor,
    connectorInstanceId: string,
    providerKey: ConnectorProviderKey
  ): Promise<string> {
    const lockKey = `${actor.ownerScope}:${connectorInstanceId}`;
    const existing = refreshLocks.get(lockKey);
    if (existing) return existing;

    const runRefresh = (async () => {
      const spec = OAUTH_PROVIDER_SPECS[providerKey];
      if (!spec?.supportsRefreshToken) {
        throw new ResearchError("Token refresh not supported for provider", "provider_auth", {
          statusCode: 400,
        });
      }
      const refreshSecret = this.credStore.getSecret(actor, {
        targetKind: "connector",
        targetId: connectorInstanceId,
        credentialType: "oauth_refresh",
      });
      if (!refreshSecret) {
        throw new ResearchError("No refresh token stored; reauthorization required", "provider_auth", {
          statusCode: 401,
        });
      }
      const clientId = process.env[spec.clientIdEnvVar]?.trim();
      const clientSecret = process.env[spec.clientSecretEnvVar]?.trim();
      if (!clientId || !clientSecret) {
        throw new ResearchError("OAuth client credentials missing on server", "provider_auth", {
          statusCode: 503,
        });
      }
      const form = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshSecret.plaintext,
        client_id: clientId,
        client_secret: clientSecret,
      });
      const res = await executeValidatedIntegrationFetch(spec.tokenEndpoint, {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form.toString(),
      });
      if (res.status < 200 || res.status >= 300) {
        this.db
          .prepare(
            `UPDATE connector_instances SET status = 'AUTH_EXPIRED', last_error_code = 'AUTH_EXPIRED', updated_at = ? WHERE owner_scope = ? AND id = ?`
          )
          .run(new Date().toISOString(), actor.ownerScope, connectorInstanceId);
        throw new ResearchError("OAuth token refresh failed; reauthorization required", "provider_auth", {
          statusCode: 401,
        });
      }
      const data = JSON.parse(res.text) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!data.access_token) {
        throw new ResearchError("Refresh response missing access_token", "provider_auth", { statusCode: 502 });
      }
      const expiresAt = data.expires_in
        ? new Date(Date.now() + data.expires_in * 1000).toISOString()
        : undefined;
      const saved = this.credStore.saveSecret(actor, {
        targetKind: "connector",
        targetId: connectorInstanceId,
        credentialType: "oauth_access",
        plaintext: data.access_token,
        expiresAt,
      });
      if (data.refresh_token) {
        this.credStore.saveSecret(actor, {
          targetKind: "connector",
          targetId: connectorInstanceId,
          credentialType: "oauth_refresh",
          plaintext: data.refresh_token,
        });
      }
      const now = new Date().toISOString();
      this.db
        .prepare(
          `UPDATE connector_instances
           SET status = 'CONNECTED', credential_hint = ?, token_expires_at = ?, last_error = NULL, last_error_code = NULL, updated_at = ?
           WHERE owner_scope = ? AND id = ?`
        )
        .run(saved.keyHint, expiresAt ?? null, now, actor.ownerScope, connectorInstanceId);
      return data.access_token;
    })();

    refreshLocks.set(lockKey, runRefresh);
    try {
      return await runRefresh;
    } finally {
      refreshLocks.delete(lockKey);
    }
  }

  async revokeAndDisconnect(
    actor: AuthenticatedActor,
    connectorInstanceId: string,
    providerKey: ConnectorProviderKey
  ): Promise<void> {
    const spec = OAUTH_PROVIDER_SPECS[providerKey];
    const accessSecret = this.credStore.getSecret(actor, {
      targetKind: "connector",
      targetId: connectorInstanceId,
      credentialType: "oauth_access",
    });

    if (spec?.revocationEndpoint && accessSecret && process.env[spec.clientIdEnvVar]?.trim()) {
      try {
        await executeValidatedIntegrationFetch(
          `${spec.revocationEndpoint}?token=${encodeURIComponent(accessSecret.plaintext)}`,
          { method: "POST" }
        );
      } catch {
        // Best-effort remote revocation; local deletion & disconnect always succeed
      }
    }

    this.credStore.deleteTargetSecrets(actor, "connector", connectorInstanceId);
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE connector_instances
         SET status = 'DISCONNECTED', has_credential = 0, credential_hint = NULL, token_expires_at = NULL, updated_at = ?
         WHERE owner_scope = ? AND id = ?`
      )
      .run(now, actor.ownerScope, connectorInstanceId);
  }
}
