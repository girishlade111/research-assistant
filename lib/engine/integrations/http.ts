import type { IntegrationErrorCode } from "../../core/integrations";
import { ResearchError } from "../errors";
import { isUnsafeIpAddress, validateOutboundUrl } from "../fetch/url-security";

export interface IntegrationHttpRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  /** Optional synthetic/test transport override; real network still checks SSRF before calling */
  fetchFn?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BYTES = 1_024 * 1024;

export type IntegrationTransportOverride = (
  url: string,
  init: RequestInit
) => Promise<Response>;

const globalTransportOverrideKey = "__resagent_integration_transport_override__";
const g = globalThis as Record<string, unknown>;

export function setIntegrationTransportOverrideForTest(
  fn: IntegrationTransportOverride | null
): void {
  g[globalTransportOverrideKey] = fn;
}

export function getIntegrationTransportOverride(): IntegrationTransportOverride | null {
  return (g[globalTransportOverrideKey] as IntegrationTransportOverride | null) ?? null;
}

const BLOCKED_CUSTOM_HEADERS = new Set([
  "host",
  "connection",
  "content-length",
  "transfer-encoding",
  "cookie",
  "set-cookie",
  "proxy-authorization",
  "x-forwarded-for",
  "x-forwarded-host",
]);

export function sanitizeAllowedHeaders(
  headerNames: string[],
  providedHeaders?: Record<string, string>
): Record<string, string> {
  const allowSet = new Set(
    headerNames
      .map((h) => h.trim().toLowerCase())
      .filter((h) => h.length > 0 && !BLOCKED_CUSTOM_HEADERS.has(h) && /^[a-z0-9-]+$/.test(h))
  );
  const out: Record<string, string> = {};
  if (!providedHeaders) return out;
  for (const [k, v] of Object.entries(providedHeaders)) {
    const lower = k.toLowerCase();
    if (allowSet.has(lower)) {
      out[k] = v;
    }
  }
  return out;
}

export function classifyHttpStatusToIntegrationError(status: number): IntegrationErrorCode {
  if (status === 401) return "AUTH_REQUIRED";
  if (status === 403) return "INSUFFICIENT_SCOPE";
  if (status === 404) return "RESOURCE_NOT_FOUND";
  if (status === 429) return "RATE_LIMITED";
  if (status >= 500) return "PROVIDER_UNAVAILABLE";
  return "INVALID_RESPONSE";
}

export function validateIntegrationBaseUrlSync(rawUrl: string): URL {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new ResearchError("Base URL is required", "unsafe_url", { statusCode: 400, retryable: false });
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ResearchError("Malformed integration URL", "unsafe_url", { statusCode: 400, retryable: false });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new ResearchError(`Blocked URL scheme: ${parsed.protocol}`, "unsafe_url", { statusCode: 400 });
  }
  if (parsed.username || parsed.password) {
    throw new ResearchError("URL credentials rejected", "unsafe_url", { statusCode: 400 });
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost") ||
    isUnsafeIpAddress(host)
  ) {
    // Allow synthetic public domain names (e.g., api.example.com); block numeric private/metadata IPs
    if (host === "localhost" || host.endsWith(".local") || host.endsWith(".internal") || /^[0-9a-f.:]+$/i.test(host)) {
      throw new ResearchError(`Blocked unsafe host: ${host}`, "unsafe_url", { statusCode: 400 });
    }
  }
  return parsed;
}

export async function validateIntegrationEndpointUrl(rawUrl: string): Promise<URL> {
  const skipDnsResolution = Boolean(getIntegrationTransportOverride());
  const validated = await validateOutboundUrl(rawUrl, { skipDnsResolution });
  const parsed = new URL(validated.normalizedUrl);
  if (process.env.NODE_ENV === "production" && parsed.protocol !== "https:" && !skipDnsResolution) {
    throw new ResearchError("Integration endpoints must use https:// in production", "unsafe_url", {
      statusCode: 400,
      retryable: false,
    });
  }
  return parsed;
}

export async function executeValidatedIntegrationFetch(
  targetUrl: string,
  options: IntegrationHttpRequestOptions = {}
): Promise<{ status: number; headers: Headers; text: string }> {
  const validated = await validateIntegrationEndpointUrl(targetUrl);
  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, 500), 30_000);
  const maxBytes = Math.min(Math.max(options.maxResponseBytes ?? DEFAULT_MAX_BYTES, 1024), 4_000_000);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onParentAbort, { once: true });

  const transport = options.fetchFn ?? getIntegrationTransportOverride() ?? fetch;

  try {
    let currentUrl = validated.toString();
    let res: Response | null = null;

    // Never forward credentials silently across redirects: validate every hop with manual redirect mode
    for (let hop = 0; hop <= 2; hop++) {
      res = await transport(currentUrl, {
        method: options.method ?? "GET",
        headers: options.headers,
        body: options.body,
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) break;
        const resolvedRedirect = new URL(loc, currentUrl);
        if (resolvedRedirect.origin !== validated.origin) {
          throw new ResearchError(
            "Cross-origin redirect rejected to prevent credential leakage",
            "unsafe_url",
            { statusCode: 400, retryable: false }
          );
        }
        await validateIntegrationEndpointUrl(resolvedRedirect.toString());
        currentUrl = resolvedRedirect.toString();
        continue;
      }
      break;
    }

    if (!res) {
      throw new ResearchError("No response from integration endpoint", "worker_failure", {
        statusCode: 502,
      });
    }

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new ResearchError(
        `Integration response exceeded ${maxBytes} byte limit`,
        "invalid_extracted_content",
        { statusCode: 502, retryable: false }
      );
    }

    return {
      status: res.status,
      headers: res.headers,
      text: buf.toString("utf8"),
    };
  } catch (err) {
    if (err instanceof ResearchError) throw err;
    if (options.signal?.aborted) {
      throw new ResearchError("Integration request cancelled", "research_cancelled", { statusCode: 499 });
    }
    if (controller.signal.aborted) {
      throw new ResearchError(`Integration request timed out after ${timeoutMs}ms`, "provider_timeout", {
        statusCode: 504,
      });
    }
    throw new ResearchError(
      err instanceof Error ? err.message : "Integration network failure",
      "worker_failure",
      { statusCode: 502 }
    );
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onParentAbort);
  }
}
