import crypto from "node:crypto";
import { ResearchError } from "../errors";

export const CURRENT_ENCRYPTION_VERSION = "v1";
const HKDF_INFO = Buffer.from("resagent-byok-credentials-v1", "utf8");

export interface EncryptedSecretEnvelope {
  v: 1;
  keyVersion: string;
  alg: "aes-256-gcm";
  iv: string;
  tag: string;
  ct: string;
}

function getConfiguredMasterSecret(): string | null {
  const raw =
    process.env.RESEARCH_ENCRYPTION_KEY?.trim() ||
    process.env.RESAGENT_CREDENTIALS_KEY?.trim() ||
    "";
  if (raw.length < 16) {
    return null;
  }
  return raw;
}

export function isCredentialEncryptionConfigured(): boolean {
  return getConfiguredMasterSecret() !== null;
}

function deriveEncryptionKey(masterSecret: string, keyVersion: string): Buffer {
  const salt = Buffer.from(`resagent-salt-${keyVersion}`, "utf8");
  const derived = crypto.hkdfSync(
    "sha256",
    Buffer.from(masterSecret, "utf8"),
    salt,
    HKDF_INFO,
    32
  );
  return Buffer.from(derived);
}

export function encryptCredential(
  plaintext: string,
  aadContext: { ownerScope: string; providerId: string }
): { envelopeJson: string; keyVersion: string; keyHint: string } {
  const masterSecret = getConfiguredMasterSecret();
  if (!masterSecret) {
    throw new ResearchError(
      "BYOK credential storage is unavailable: set RESEARCH_ENCRYPTION_KEY (at least 16 characters) on the server to encrypt API keys.",
      "provider_auth",
      {
        providerCode: "MISSING_CONFIGURATION",
        statusCode: 503,
        retryable: false,
      }
    );
  }

  const trimmed = plaintext.trim();
  if (!trimmed) {
    throw new ResearchError("API key cannot be empty", "invalid_request", {
      statusCode: 400,
      retryable: false,
    });
  }

  const keyVersion =
    process.env.RESEARCH_ENCRYPTION_KEY_VERSION?.trim() || CURRENT_ENCRYPTION_VERSION;
  const key = deriveEncryptionKey(masterSecret, keyVersion);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const aad = Buffer.from(`${aadContext.ownerScope}:${aadContext.providerId}`, "utf8");
  cipher.setAAD(aad);

  const encrypted = Buffer.concat([cipher.update(trimmed, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  const envelope: EncryptedSecretEnvelope = {
    v: 1,
    keyVersion,
    alg: "aes-256-gcm",
    iv: iv.toString("base64url"),
    tag: tag.toString("base64url"),
    ct: encrypted.toString("base64url"),
  };

  return {
    envelopeJson: JSON.stringify(envelope),
    keyVersion,
    keyHint: maskApiKey(trimmed),
  };
}

export function decryptCredential(
  envelopeJson: string,
  aadContext: { ownerScope: string; providerId: string }
): string {
  const masterSecret = getConfiguredMasterSecret();
  if (!masterSecret) {
    throw new ResearchError(
      "Cannot decrypt stored provider credentials: RESEARCH_ENCRYPTION_KEY is not configured.",
      "provider_auth",
      {
        providerCode: "MISSING_CONFIGURATION",
        statusCode: 503,
        retryable: false,
      }
    );
  }

  let envelope: EncryptedSecretEnvelope;
  try {
    envelope = JSON.parse(envelopeJson) as EncryptedSecretEnvelope;
  } catch {
    throw new ResearchError("Corrupted encrypted credential envelope", "persistence_failure", {
      statusCode: 500,
      retryable: false,
    });
  }

  if (envelope.v !== 1 || envelope.alg !== "aes-256-gcm" || !envelope.iv || !envelope.tag || !envelope.ct) {
    throw new ResearchError("Unsupported encrypted credential format", "persistence_failure", {
      statusCode: 500,
      retryable: false,
    });
  }

  const key = deriveEncryptionKey(masterSecret, envelope.keyVersion || CURRENT_ENCRYPTION_VERSION);
  const iv = Buffer.from(envelope.iv, "base64url");
  const tag = Buffer.from(envelope.tag, "base64url");
  const ct = Buffer.from(envelope.ct, "base64url");

  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    decipher.setAAD(Buffer.from(`${aadContext.ownerScope}:${aadContext.providerId}`, "utf8"));
    const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]);
    return decrypted.toString("utf8");
  } catch {
    throw new ResearchError(
      "Failed to authenticate stored provider credential",
      "provider_auth",
      {
        providerCode: "INVALID_CREDENTIALS",
        statusCode: 500,
        retryable: false,
      }
    );
  }
}

export function maskApiKey(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.length <= 6) return "****";
  return `...${trimmed.slice(-4)}`;
}
