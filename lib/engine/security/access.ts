import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";

const SESSION_COOKIE_NAME = "resagent_session";
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 30;

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionId(sessionId: string, secret: string): string {
  const sig = crypto
    .createHmac("sha256", secret)
    .update(sessionId)
    .digest("hex");
  return `${sessionId}.${sig}`;
}

function verifySignedSession(token: string, secret: string): string | null {
  const dotIdx = token.lastIndexOf(".");
  if (dotIdx <= 0) return null;
  const sessionId = token.slice(0, dotIdx);
  const expected = signSessionId(sessionId, secret);
  return timingSafeEqualStr(token, expected) ? sessionId : null;
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) result[k] = decodeURIComponent(v);
  }
  return result;
}

function getClientIp(req: Request): string {
  const { trustProxyHeaders } = getEngineEnvConfig();
  if (trustProxyHeaders) {
    const forwarded = req.headers.get("x-forwarded-for");
    if (forwarded) return forwarded.split(",")[0].trim() || "direct";
    const realIp = req.headers.get("x-real-ip");
    if (realIp) return realIp.trim() || "direct";
  }
  return "direct";
}

function isLocalhostHost(hostHeader: string | null): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.split(":")[0].toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

export function validateSameOrigin(req: Request): boolean {
  const secFetchSite = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite === "cross-site") {
    return false;
  }
  const origin = req.headers.get("origin");
  if (!origin) return true; // Non-browser / direct API clients with Bearer auth
  const host = req.headers.get("host");
  if (!host) return false;
  try {
    const originHost = new URL(origin).host;
    return originHost.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export interface AccessContext {
  sessionId: string;
  authenticated: boolean;
  isLocalDevMode: boolean;
  setCookieHeader?: string;
}

/**
 * Enforces single-operator session authentication and fail-closed production access control.
 * - Production: requires RESEARCH_ACCESS_SECRET; accepts Bearer token or HMAC-signed HttpOnly session cookie.
 * - Local development: allows trusted localhost access when RESEARCH_DEV_ALLOW_UNAUTHENTICATED=true,
 *   still issuing an HMAC-signed session cookie for ownership isolation.
 */
export function authenticateRequest(req: Request): AccessContext {
  const env = getEngineEnvConfig();
  const isProd = process.env.NODE_ENV === "production";
  const secret = env.accessSecret;

  if (isProd && !secret) {
    throw new ResearchError(
      "Server misconfiguration: RESEARCH_ACCESS_SECRET is required in production",
      "unauthorized",
      { statusCode: 503, retryable: false }
    );
  }

  const effectiveSecret = secret || "resagent-local-dev-ephemeral-secret";
  const authHeader = req.headers.get("authorization");

  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (secret && timingSafeEqualStr(token, secret)) {
      const sessionId = `op_${crypto.createHash("sha256").update(token).digest("hex").slice(0, 16)}`;
      return { sessionId, authenticated: true, isLocalDevMode: false };
    }
    const verifiedSession = verifySignedSession(token, effectiveSecret);
    if (verifiedSession) {
      return { sessionId: verifiedSession, authenticated: true, isLocalDevMode: false };
    }
    throw new ResearchError("Invalid authorization token", "unauthorized", {
      statusCode: 401,
      retryable: false,
    });
  }

  const cookies = parseCookies(req.headers.get("cookie"));
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const verified = verifySignedSession(cookieToken, effectiveSecret);
    if (verified) {
      return { sessionId: verified, authenticated: true, isLocalDevMode: false };
    }
  }

  const host = req.headers.get("host");
  const canUseLocalDev =
    !isProd &&
    env.devAllowUnauthenticated &&
    (isLocalhostHost(host) || !host);

  if (!canUseLocalDev) {
    throw new ResearchError("Authentication required", "unauthorized", {
      statusCode: 401,
      retryable: false,
    });
  }

  // Issue a deterministic-per-new-browser HttpOnly session cookie for ownership scoping
  const newSessionId = `dev_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  const signed = signSessionId(newSessionId, effectiveSecret);
  const secureFlag = isProd ? "; Secure" : "";
  const setCookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    signed
  )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000${secureFlag}`;

  return {
    sessionId: newSessionId,
    authenticated: true,
    isLocalDevMode: true,
    setCookieHeader,
  };
}

export function enforceRateLimit(req: Request, keySuffix: string = "global"): void {
  const ip = getClientIp(req);
  const key = `${ip}:${keySuffix}`;
  const now = Date.now();
  const isAuthAttempt = keySuffix === "auth_login";
  const maxReqs = isAuthAttempt ? 10 : MAX_REQUESTS_PER_WINDOW;
  const lockoutMs = isAuthAttempt ? 5 * 60_000 : 0;

  try {
    const repo = getResearchRepository() as unknown as {
      checkAndIncrementRateLimit?: (
        k: string,
        nowMs: number,
        winMs: number,
        max: number,
        lockMs: number
      ) => { allowed: boolean; count: number; retryAfterMs: number };
    };
    if (typeof repo?.checkAndIncrementRateLimit === "function") {
      const verdict = repo.checkAndIncrementRateLimit(key, now, RATE_WINDOW_MS, maxReqs, lockoutMs);
      if (!verdict.allowed) {
        throw new ResearchError("Rate limit exceeded; please slow down", "rate_limited", {
          statusCode: 429,
          retryAfterMs: verdict.retryAfterMs,
          retryable: true,
        });
      }
      return;
    }
  } catch (err) {
    if (err instanceof ResearchError) throw err;
    // Fall back to in-memory bucket if DB handle is unavailable
  }

  const bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return;
  }

  if (bucket.count >= maxReqs) {
    throw new ResearchError("Rate limit exceeded; please slow down", "rate_limited", {
      statusCode: 429,
      retryAfterMs: Math.max(1000, bucket.resetAt - now),
      retryable: true,
    });
  }

  bucket.count += 1;
}

export function attachSessionCookie(res: NextResponse | Response, access: AccessContext): void {
  if (access.setCookieHeader) {
    res.headers.append("Set-Cookie", access.setCookieHeader);
  }
}

export function resetRateLimitBucketsForTest(): void {
  rateBuckets.clear();
}

export function createOperatorSessionCookieHeader(secretAttempt: string): {
  valid: boolean;
  setCookieHeader?: string;
} {
  const env = getEngineEnvConfig();
  const isProd = process.env.NODE_ENV === "production";
  const configured = env.accessSecret;

  if (!configured) {
    return { valid: false };
  }
  if (!timingSafeEqualStr(secretAttempt.trim(), configured)) {
    return { valid: false };
  }

  const sessionId = `op_${crypto.createHash("sha256").update(configured).digest("hex").slice(0, 16)}`;
  const signed = signSessionId(sessionId, configured);
  const secureFlag = isProd ? "; Secure" : "";
  const setCookieHeader = `${SESSION_COOKIE_NAME}=${encodeURIComponent(
    signed
  )}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${secureFlag}`;

  return { valid: true, setCookieHeader };
}

export function clearOperatorSessionCookieHeader(): string {
  const isProd = process.env.NODE_ENV === "production";
  const secureFlag = isProd ? "; Secure" : "";
  return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
}
