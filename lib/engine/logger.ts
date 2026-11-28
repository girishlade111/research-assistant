import { getEngineEnvConfig } from "./config";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SECRET_KEYS = new Set([
  "apikey",
  "api_key",
  "authorization",
  "cookie",
  "set-cookie",
  "secret",
  "token",
  "password",
  "nvidiaKey",
  "openrouterKey",
  "accessSecret",
]);

export function redactString(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .replace(/nvapi-[A-Za-z0-9\-_]+/gi, "nvapi-[REDACTED]")
    .replace(/sk-or-v1-[A-Za-z0-9\-_]+/gi, "sk-or-v1-[REDACTED]")
    .replace(/sk-[A-Za-z0-9]{16,}/gi, "sk-[REDACTED]");
}

export function redactObject(value: unknown, depth: number = 0): unknown {
  if (depth > 5) return "[TRUNCATED]";
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.slice(0, 25).map((item) => redactObject(item, depth + 1));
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
      normalized.includes("authorization")
    ) {
      out[k] = "[REDACTED]";
    } else {
      out[k] = redactObject(v, depth + 1);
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
  const entry = {
    ts: new Date().toISOString(),
    level,
    msg: redactString(message),
    ...(meta ? { meta: redactObject(meta) } : {}),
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
