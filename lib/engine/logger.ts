import { AsyncLocalStorage } from "node:async_hooks";
import { getEngineEnvConfig } from "./config";

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogCorrelationContext {
  requestId?: string;
  actorScope?: string;
  conversationId?: string;
  messageId?: string;
  researchId?: string;
  operation?: string;
  outcome?: "ok" | "error" | "cancelled";
  stage?: string;
  provider?: string;
  model?: string;
}

const correlationStorage = new AsyncLocalStorage<LogCorrelationContext>();

export function withLogContext<T>(
  ctx: LogCorrelationContext,
  fn: () => T
): T {
  const parent = correlationStorage.getStore() ?? {};
  return correlationStorage.run({ ...parent, ...ctx }, fn);
}

export function getLogContext(): LogCorrelationContext {
  return correlationStorage.getStore() ?? {};
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SECRET_KEYS = new Set([
  "apikey",
  "api_key",
  "encryptedapikey",
  "encrypted_api_key",
  "x-api-key",
  "x-goog-api-key",
  "authorization",
  "cookie",
  "set-cookie",
  "secret",
  "token",
  "password",
  "nvidiaKey",
  "openrouterKey",
  "providerkeys",
  "accessSecret",
]);

const CONTENT_KEYS = new Set([
  "exactquote",
  "rawcontent",
  "attachmentcontent",
  "prompt",
  "query",
  "searchquery",
  "userquery",
  "quote",
  "passage",
  "markdown",
  "evidence",
  "snippet",
]);

export function redactString(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/nvapi-[A-Za-z0-9\-_]+/gi, "nvapi-[REDACTED]")
    .replace(/sk-or-v1-[A-Za-z0-9\-_]+/gi, "sk-or-v1-[REDACTED]")
    .replace(/sk-ant-[A-Za-z0-9\-_]+/gi, "sk-ant-[REDACTED]")
    .replace(/gsk_[A-Za-z0-9\-_]{12,}/gi, "gsk_[REDACTED]")
    .replace(/hf_[A-Za-z0-9\-_]{12,}/gi, "hf_[REDACTED]")
    .replace(/xai-[A-Za-z0-9\-_]{12,}/gi, "xai-[REDACTED]")
    .replace(/AIza[A-Za-z0-9\-_]{16,}/g, "AIza[REDACTED]")
    .replace(/sk-[A-Za-z0-9\-_]{16,}/gi, "sk-[REDACTED]");
}

export function redactObject(value: unknown, depth: number = 0, level: LogLevel = "info"): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => redactObject(item, depth + 1, level));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    const normalized = k.toLowerCase();
    if (
      SECRET_KEYS.has(k) ||
      SECRET_KEYS.has(normalized) ||
      normalized.includes("secret") ||
      normalized.includes("apikey") ||
      normalized.includes("api_key") ||
      normalized.includes("token") ||
      normalized.includes("authorization") ||
      normalized.includes("cookie") ||
      normalized.includes("credential") ||
      normalized.includes("passphrase") ||
      normalized.includes("privatekey")
    ) {
      out[k] = "[REDACTED]";
    } else if (level !== "debug" && CONTENT_KEYS.has(normalized)) {
      out[k] =
        typeof v === "string"
          ? `[REDACTED_CONTENT len=${v.length}]`
          : "[REDACTED_CONTENT]";
    } else {
      out[k] = redactObject(v, depth + 1, level);
    }
  }
  return out;
}

function shouldLog(level: LogLevel): boolean {
  const configured = getEngineEnvConfig().logLevel;
  return LEVEL_RANK[level] >= LEVEL_RANK[configured];
}

export function logEvent(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>
): void {
  if (!shouldLog(level)) return;
  const ctx = getLogContext();
  const mergedMeta =
    Object.keys(ctx).length > 0 || meta
      ? { ...ctx, ...(meta ?? {}) }
      : undefined;

  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redactString(message),
    ...(mergedMeta ? { meta: redactObject(mergedMeta, 0, level) } : {}),
  };
  const serialized = JSON.stringify(entry);
  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
}

export const logDebug = (msg: string, meta?: Record<string, unknown>) => logEvent("debug", msg, meta);
export const logInfo = (msg: string, meta?: Record<string, unknown>) => logEvent("info", msg, meta);
export const logWarn = (msg: string, meta?: Record<string, unknown>) => logEvent("warn", msg, meta);
export const logError = (msg: string, meta?: Record<string, unknown>) => logEvent("error", msg, meta);
