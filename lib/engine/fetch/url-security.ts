import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

const ALLOWED_PROTOCOLS = new Set(["http:", "https:"]);
const ALLOWED_PORTS = new Set(["", "80", "443"]);
const MAX_URL_LENGTH = 2048;

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
  "instance-data",
  "kubernetes.default",
  "kubernetes.default.svc",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".local",
  ".internal",
  ".localhost",
  ".localdomain",
  ".arpa",
  ".home.arpa",
];

// ── IPv4 & IPv6 Address Classification ─────────────────────────

function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    num = ((num << 8) | octet) >>> 0;
  }
  return num;
}

function inCidr4(ipNum: number, base: string, prefixLen: number): boolean {
  const baseNum = parseIpv4ToUint32(base);
  if (baseNum === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipNum & mask) === (baseNum & mask);
}

export function isUnsafeIpv4(ip: string): boolean {
  const num = parseIpv4ToUint32(ip);
  if (num === null) return true;

  return (
    inCidr4(num, "0.0.0.0", 8) || // "This" network
    inCidr4(num, "10.0.0.0", 8) || // RFC1918
    inCidr4(num, "100.64.0.0", 10) || // CGNAT
    inCidr4(num, "127.0.0.0", 8) || // Loopback
    inCidr4(num, "169.254.0.0", 16) || // Link-local & cloud metadata
    inCidr4(num, "172.16.0.0", 12) || // RFC1918
    inCidr4(num, "192.0.0.0", 24) || // IETF protocol assignments
    inCidr4(num, "192.0.2.0", 24) || // TEST-NET-1
    inCidr4(num, "192.88.99.0", 24) || // 6to4 relay anycast
    inCidr4(num, "192.168.0.0", 16) || // RFC1918
    inCidr4(num, "198.18.0.0", 15) || // Benchmark
    inCidr4(num, "198.51.100.0", 24) || // TEST-NET-2
    inCidr4(num, "203.0.113.0", 24) || // TEST-NET-3
    inCidr4(num, "224.0.0.0", 4) || // Multicast
    inCidr4(num, "240.0.0.0", 4) // Reserved / Broadcast
  );
}

function expandIpv6(rawIp: string): number[] | null {
  const zoneIdx = rawIp.indexOf("%");
  const ip = (zoneIdx >= 0 ? rawIp.slice(0, zoneIdx) : rawIp).toLowerCase();

  // Handle embedded IPv4 suffix e.g. ::ffff:127.0.0.1
  let working = ip;
  const lastColon = working.lastIndexOf(":");
  if (lastColon >= 0 && working.slice(lastColon + 1).includes(".")) {
    const v4Part = working.slice(lastColon + 1);
    const v4Num = parseIpv4ToUint32(v4Part);
    if (v4Num === null) return null;
    const hi = ((v4Num >>> 16) & 0xffff).toString(16);
    const lo = (v4Num & 0xffff).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = working.split("::");
  if (halves.length > 2) return null;

  const parseHextets = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(":");
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(Number.parseInt(p, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseHextets(halves[0]);
    if (!groups || groups.length !== 8) return null;
    return groups;
  }

  const left = parseHextets(halves[0]);
  const right = parseHextets(halves[1]);
  if (!left || !right || left.length + right.length >= 8) return null;
  const missing = 8 - (left.length + right.length);
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function isUnsafeIpv6(ip: string): boolean {
  const groups = expandIpv6(ip);
  if (!groups) return true;

  // :: (unspecified) or ::1 (loopback)
  const isAllZeroPrefix = groups.slice(0, 7).every((g) => g === 0);
  if (isAllZeroPrefix && (groups[7] === 0 || groups[7] === 1)) return true;

  // IPv4-mapped IPv6 ::ffff:0:0/96 or IPv4-compatible ::/96
  const isV4Mapped =
    groups.slice(0, 5).every((g) => g === 0) &&
    (groups[5] === 0xffff || groups[5] === 0);
  if (isV4Mapped) {
    const v4 = `${(groups[6] >>> 8) & 0xff}.${groups[6] & 0xff}.${(groups[7] >>> 8) & 0xff}.${groups[7] & 0xff}`;
    return isUnsafeIpv4(v4);
  }

  // 6to4 2002::/16 carrying private IPv4 in groups[1..2]
  if (groups[0] === 0x2002) {
    const v4 = `${(groups[1] >>> 8) & 0xff}.${groups[1] & 0xff}.${(groups[2] >>> 8) & 0xff}.${groups[2] & 0xff}`;
    if (isUnsafeIpv4(v4)) return true;
  }

  // Unique Local Address fc00::/7
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  // Link-local fe80::/10
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  // Site-local deprecated fec0::/10
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((groups[0] & 0xff00) === 0xff00) return true;
  // Documentation 2001:db8::/32
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;

  return false;
}

export function isUnsafeIpAddress(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 4) return isUnsafeIpv4(ip);
  if (family === 6) return isUnsafeIpv6(ip);
  // Also catch bracketed IPv6 passed directly
  if (ip.startsWith("[") && ip.endsWith("]")) {
    return isUnsafeIpAddress(ip.slice(1, -1));
  }
  return true;
}

// ── URL Validation & Normalization ─────────────────────────────

export interface ValidatedUrlResult {
  normalizedUrl: string;
  hostname: string;
  port: string;
  protocol: "http:" | "https:";
  resolvedAddresses: string[];
}

function defaultDnsLookup(hostname: string) {
  return dns.lookup(hostname, { all: true, verbatim: true });
}

/**
 * Validates URL syntax, scheme, credentials, port, hostname, and resolved IPs.
 * Rejects private, loopback, link-local, metadata, multicast, and unsafe IPv6 targets.
 */
export async function validateOutboundUrl(
  rawUrl: string,
  options?: {
    skipDnsResolution?: boolean;
    dnsLookup?: DnsLookupFn;
  }
): Promise<ValidatedUrlResult> {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw new ResearchError("URL is required", "unsafe_url", { retryable: false });
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > MAX_URL_LENGTH) {
    throw new ResearchError("URL exceeds maximum length", "unsafe_url", { retryable: false });
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ResearchError("Malformed URL", "unsafe_url", { retryable: false });
  }

  if (!ALLOWED_PROTOCOLS.has(parsed.protocol)) {
    throw new ResearchError(`Blocked URL scheme: ${parsed.protocol}`, "unsafe_url", {
      retryable: false,
    });
  }

  if (parsed.username || parsed.password) {
    throw new ResearchError("URL credentials are not allowed", "unsafe_url", {
      retryable: false,
    });
  }

  if (!ALLOWED_PORTS.has(parsed.port)) {
    throw new ResearchError(`Blocked URL port: ${parsed.port}`, "unsafe_url", {
      retryable: false,
    });
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!hostname) {
    throw new ResearchError("Missing hostname", "unsafe_url", { retryable: false });
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    BLOCKED_HOSTNAME_SUFFIXES.some((s) => hostname.endsWith(s))
  ) {
    throw new ResearchError(`Blocked internal hostname: ${hostname}`, "unsafe_url", {
      retryable: false,
    });
  }

  // Reject integer / hex / octal IP tricks (e.g., http://2130706433 or http://0x7f000001)
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(hostname)) {
    throw new ResearchError("Non-canonical numeric hostname rejected", "unsafe_url", {
      retryable: false,
    });
  }

  const bareHost = hostname.startsWith("[") && hostname.endsWith("]")
    ? hostname.slice(1, -1)
    : hostname;

  if (net.isIP(bareHost)) {
    if (isUnsafeIpAddress(bareHost)) {
      throw new ResearchError(`Blocked unsafe IP address: ${bareHost}`, "unsafe_url", {
        retryable: false,
      });
    }
    return {
      normalizedUrl: parsed.toString(),
      hostname: bareHost,
      port: parsed.port || (parsed.protocol === "https:" ? "443" : "80"),
      protocol: parsed.protocol as "http:" | "https:",
      resolvedAddresses: [bareHost],
    };
  }

  if (options?.skipDnsResolution) {
    return {
      normalizedUrl: parsed.toString(),
      hostname,
      port: parsed.port || (parsed.protocol === "https:" ? "443" : "80"),
      protocol: parsed.protocol as "http:" | "https:",
      resolvedAddresses: [],
    };
  }

  const lookup = options?.dnsLookup ?? defaultDnsLookup;
  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(hostname);
  } catch {
    throw new ResearchError(`DNS resolution failed for ${hostname}`, "unsafe_url", {
      retryable: false,
    });
  }

  if (!records || records.length === 0) {
    throw new ResearchError(`No DNS records for ${hostname}`, "unsafe_url", {
      retryable: false,
    });
  }

  const resolvedAddresses: string[] = [];
  for (const rec of records) {
    if (isUnsafeIpAddress(rec.address)) {
      throw new ResearchError(
        `DNS resolved ${hostname} to blocked address ${rec.address}`,
        "unsafe_url",
        { retryable: false }
      );
    }
    resolvedAddresses.push(rec.address);
  }

  return {
    normalizedUrl: parsed.toString(),
    hostname,
    port: parsed.port || (parsed.protocol === "https:" ? "443" : "80"),
    protocol: parsed.protocol as "http:" | "https:",
    resolvedAddresses,
  };
}

/**
 * Verifies that crawler egress enforcement is established before allowing arbitrary external URLs.
 * Fails closed when RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=true and no egress proxy is configured
 * (unless explicit local dev override RESEARCH_ALLOW_DIRECT_CRAWL_DEV=true is set).
 */
export function assertCrawlerEgressPolicy(): void {
  const env = getEngineEnvConfig();
  if (!env.crawlRequireEgressProxy) return;
  if (env.egressProxyUrl && env.egressProxyUrl.trim().length > 0) return;
  if (env.allowDirectCrawlDev && process.env.NODE_ENV !== "production") return;

  throw new ResearchError(
    "Crawler egress proxy enforcement is required (set RESEARCH_EGRESS_PROXY_URL or configure container egress policy)",
    "crawl_unavailable",
    { retryable: false }
  );
}

// ── Per-Domain Rate Limiter ────────────────────────────────────

const domainLastAccess = new Map<string, number>();

export async function enforceDomainRateLimit(
  domain: string,
  minIntervalMs: number = 750,
  signal?: AbortSignal
): Promise<void> {
  const key = domain.toLowerCase();
  const now = Date.now();
  const prev = domainLastAccess.get(key) ?? 0;
  const waitMs = prev + minIntervalMs - now;
  domainLastAccess.set(key, Math.max(now, prev + minIntervalMs));

  if (waitMs > 0) {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new ResearchError("Cancelled", "research_cancelled", { retryable: false }));
        return;
      }
      const timer = setTimeout(() => {
        cleanup();
        resolve();
      }, waitMs);
      const onAbort = () => {
        clearTimeout(timer);
        cleanup();
        reject(new ResearchError("Cancelled", "research_cancelled", { retryable: false }));
      };
      const cleanup = () => {
        signal?.removeEventListener("abort", onAbort);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

// ── robots.txt Compliance Cache ────────────────────────────────

interface RobotsCacheEntry {
  disallowedPrefixes: string[];
  expiresAt: number;
}

const robotsCache = new Map<string, RobotsCacheEntry>();
const ROBOTS_TTL_MS = 15 * 60 * 1000;

function parseRobotsDisallow(robotsText: string): string[] {
  const lines = robotsText.split(/\r?\n/);
  let appliesToUs = false;
  const disallowed: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.split("#")[0].trim();
    if (!line) continue;
    const colonIdx = line.indexOf(":");
    if (colonIdx < 0) continue;
    const field = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (field === "user-agent") {
      const ua = value.toLowerCase();
      appliesToUs = ua === "*" || ua.includes("resagent");
    } else if (appliesToUs && field === "disallow" && value) {
      disallowed.push(value);
    }
  }
  return disallowed;
}

export async function isAllowedByRobotsTxt(
  url: string,
  options?: {
    signal?: AbortSignal;
    fetchFn?: typeof fetch;
    dnsLookup?: DnsLookupFn;
    skipEgressPolicyCheck?: boolean;
  }
): Promise<boolean> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  const origin = parsed.origin;
  const now = Date.now();
  const cached = robotsCache.get(origin);
  if (cached && cached.expiresAt > now) {
    return !cached.disallowedPrefixes.some((prefix) => parsed.pathname.startsWith(prefix));
  }

  try {
    const res = await egressFetch(`${origin}/robots.txt`, {
      method: "GET",
      headers: { "User-Agent": "ResAgentBot/2.0 (+https://ladestack.in)" },
      timeoutMs: 4000,
      signal: options?.signal,
      fetchFn: options?.fetchFn,
      dnsLookup: options?.dnsLookup,
      skipEgressPolicyCheck: options?.skipEgressPolicyCheck,
    });

    if (!res.ok) {
      robotsCache.set(origin, { disallowedPrefixes: [], expiresAt: now + ROBOTS_TTL_MS });
      return true;
    }

    const text = (await res.text()).slice(0, 64_000);
    const disallowedPrefixes = parseRobotsDisallow(text);
    robotsCache.set(origin, { disallowedPrefixes, expiresAt: now + ROBOTS_TTL_MS });
    return !disallowedPrefixes.some((prefix) => parsed.pathname.startsWith(prefix));
  } catch (err) {
    if (err instanceof ResearchError && err.kind === "unsafe_url") {
      throw err;
    }
    return true;
  }
}

export interface EgressFetchOptions {
  method?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  signal?: AbortSignal;
  fetchFn?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  skipEgressPolicyCheck?: boolean;
}

export interface EgressResponse {
  ok: boolean;
  status: number;
  headers: Headers;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

/**
 * Performs an outbound HTTP/HTTPS GET/HEAD request gated by SSRF validation AND
 * routed through RESEARCH_EGRESS_PROXY_URL when configured (CONNECT tunnel for HTTPS,
 * proxy-form GET for HTTP). Never falls back to unproxied fetch when proxy enforcement is enabled.
 */
export async function egressFetch(
  targetUrl: string,
  options?: EgressFetchOptions
): Promise<EgressResponse> {
  if (!options?.skipEgressPolicyCheck) {
    assertCrawlerEgressPolicy();
  }
  await validateOutboundUrl(targetUrl, { dnsLookup: options?.dnsLookup });

  const env = getEngineEnvConfig();
  const timeoutMs = options?.timeoutMs ?? 15_000;
  const maxBytes = options?.maxBytes ?? 10 * 1024 * 1024;

  // Allow injected mock fetch in deterministic tests
  if (options?.fetchFn) {
    const tSignal = AbortSignal.timeout(timeoutMs);
    const sig =
      options.signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([tSignal, options.signal])
        : options.signal ?? tSignal;
    const res = await options.fetchFn(targetUrl, {
      method: options?.method ?? "GET",
      headers: options?.headers,
      redirect: "manual",
      signal: sig,
    });
    return {
      ok: res.ok,
      status: res.status,
      headers: res.headers,
      arrayBuffer: () => res.arrayBuffer(),
      text: () => res.text(),
    };
  }

  const proxyUrlStr = env.egressProxyUrl?.trim();
  if (!proxyUrlStr) {
    // Only reachable when RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=false or local dev override is explicitly enabled
    const tSignal = AbortSignal.timeout(timeoutMs);
    const sig =
      options?.signal && typeof AbortSignal.any === "function"
        ? AbortSignal.any([tSignal, options.signal])
        : options?.signal ?? tSignal;
    const res = await fetch(targetUrl, {
      method: options?.method ?? "GET",
      headers: options?.headers,
      redirect: "manual",
      signal: sig,
    });
    return {
      ok: res.ok,
      status: res.status,
      headers: res.headers,
      arrayBuffer: () => res.arrayBuffer(),
      text: () => res.text(),
    };
  }

  const proxyUrl = new URL(proxyUrlStr);
  const parsedTarget = new URL(targetUrl);
  const targetPort = Number(parsedTarget.port || (parsedTarget.protocol === "https:" ? 443 : 80));

  return new Promise<EgressResponse>((resolve, reject) => {
    if (options?.signal?.aborted) {
      reject(new ResearchError("Request cancelled", "research_cancelled", { retryable: false }));
      return;
    }

    const proxyPort = Number(proxyUrl.port || (proxyUrl.protocol === "https:" ? 443 : 3128));
    let settled = false;
    const finishErr = (err: unknown) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const readBody = (res: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      let total = 0;
      res.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          res.destroy();
          finishErr(
            new ResearchError("Response exceeded maximum byte limit", "invalid_extracted_content", {
              retryable: false,
            })
          );
          return;
        }
        chunks.push(chunk);
      });
      res.on("end", () => {
        if (settled) return;
        settled = true;
        const buf = Buffer.concat(chunks);
        const hdrs = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (typeof v === "string") hdrs.set(k, v);
          else if (Array.isArray(v)) hdrs.set(k, v.join(", "));
        }
        const status = res.statusCode ?? 500;
        resolve({
          ok: status >= 200 && status < 300,
          status,
          headers: hdrs,
          arrayBuffer: async () =>
            buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength),
          text: async () => buf.toString("utf8"),
        });
      });
      res.on("error", finishErr);
    };

    if (parsedTarget.protocol === "http:") {
      const req = http.request(
        {
          host: proxyUrl.hostname,
          port: proxyPort,
          method: options?.method ?? "GET",
          path: parsedTarget.toString(),
          headers: {
            ...(options?.headers ?? {}),
            Host: parsedTarget.host,
          },
          timeout: timeoutMs,
        },
        readBody
      );
      req.on("timeout", () => {
        req.destroy();
        finishErr(new ResearchError("Egress HTTP request timed out", "crawl_unavailable"));
      });
      req.on("error", finishErr);
      options?.signal?.addEventListener("abort", () => req.destroy(), { once: true });
      req.end();
      return;
    }

    // HTTPS via HTTP CONNECT tunnel through Squid egress proxy
    const connectReq = http.request({
      host: proxyUrl.hostname,
      port: proxyPort,
      method: "CONNECT",
      path: `${parsedTarget.hostname}:${targetPort}`,
      timeout: timeoutMs,
    });

    connectReq.on("connect", (connectRes, socket) => {
      if ((connectRes.statusCode ?? 500) !== 200) {
        socket.destroy();
        finishErr(
          new ResearchError(
            `Egress proxy rejected CONNECT (${connectRes.statusCode})`,
            "unsafe_url",
            { retryable: false }
          )
        );
        return;
      }

      const tlsSocket = tls.connect({
        socket,
        servername: parsedTarget.hostname,
      });

      const httpsReq = https.request(
        {
          host: parsedTarget.hostname,
          port: targetPort,
          path: `${parsedTarget.pathname}${parsedTarget.search}`,
          method: options?.method ?? "GET",
          headers: options?.headers,
          createConnection: () => tlsSocket,
          timeout: timeoutMs,
        },
        readBody
      );
      httpsReq.on("timeout", () => {
        httpsReq.destroy();
        finishErr(new ResearchError("Egress HTTPS request timed out", "crawl_unavailable"));
      });
      httpsReq.on("error", finishErr);
      options?.signal?.addEventListener("abort", () => httpsReq.destroy(), { once: true });
      httpsReq.end();
    });

    connectReq.on("timeout", () => {
      connectReq.destroy();
      finishErr(new ResearchError("Egress proxy CONNECT timed out", "crawl_unavailable"));
    });
    connectReq.on("error", finishErr);
    options?.signal?.addEventListener("abort", () => connectReq.destroy(), { once: true });
    connectReq.end();
  });
}

// ── Safe Markdown & Link Sanitizer ─────────────────────────────

export function sanitizeMarkdown(markdown: string): string {
  if (!markdown) return "";
  return (
    markdown
      // Strip raw HTML script/iframe/object/embed tags
      .replace(/<\s*(script|iframe|object|embed|style|form|input)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
      .replace(/<\s*(script|iframe|object|embed|meta|link)[^>]*\/?>/gi, "")
      // Neutralize unsafe markdown links [label](javascript:...) / data: / vbscript:
      .replace(
        /\[([^\]]*)\]\(\s*(?:javascript|vbscript|data|file)\s*:[^)]*\)/gi,
        "$1"
      )
      // Neutralize raw HTML event handlers
      .replace(/\son[a-z]+\s*=\s*(['"]).*?\1/gi, "")
  );
}
