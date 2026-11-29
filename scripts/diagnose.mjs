import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIdx = line.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

async function probeHttp(url, timeoutMs = 2000) {
  const started = Date.now();
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return {
      reachable: true,
      ready: res.ok,
      statusCode: res.status,
      latencyMs: Date.now() - started,
      error: res.ok ? null : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      reachable: false,
      ready: false,
      statusCode: null,
      latencyMs: Date.now() - started,
      error: err?.cause?.code || err?.name || err?.message || "Connection failed",
    };
  }
}

async function probeTcp(urlStr, timeoutMs = 1500) {
  const started = Date.now();
  try {
    const parsed = new URL(urlStr);
    const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    const host = parsed.hostname;
    await new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port, timeout: timeoutMs }, () => {
        socket.end();
        resolve();
      });
      socket.on("timeout", () => {
        socket.destroy();
        reject(new Error("TCP_TIMEOUT"));
      });
      socket.on("error", reject);
    });
    return {
      reachable: true,
      ready: true,
      latencyMs: Date.now() - started,
      error: null,
    };
  } catch (err) {
    return {
      reachable: false,
      ready: false,
      latencyMs: Date.now() - started,
      error: err?.code || err?.message || "Connection failed",
    };
  }
}

function checkDatabase(dbPath) {
  const resolved = path.resolve(dbPath);
  if (!fs.existsSync(resolved)) {
    return {
      exists: false,
      ready: false,
      tables: 0,
      userVersion: null,
      nonTerminalRuns: 0,
      error: "Database file does not exist yet (will initialize on app start)",
    };
  }
  try {
    const db = new DatabaseSync(resolved, { readOnly: true });
    try {
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all();
      const versionRow = db.prepare("PRAGMA user_version").get();
      const staleRow = db
        .prepare(
          "SELECT count(*) AS c FROM research_runs WHERE state NOT IN ('COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED')"
        )
        .get();
      return {
        exists: true,
        ready: true,
        tables: tables.length,
        userVersion: Number(versionRow?.user_version ?? 0),
        nonTerminalRuns: Number(staleRow?.c ?? 0),
        error: null,
      };
    } finally {
      db.close();
    }
  } catch (err) {
    return {
      exists: true,
      ready: false,
      tables: 0,
      userVersion: null,
      nonTerminalRuns: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function findLocalBrowser() {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, "Google\\Chrome\\Application\\chrome.exe")
      : "",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/usr/bin/google-chrome",
  ].filter(Boolean);

  for (const c of candidates) {
    if (fs.existsSync(c)) return { found: true, kind: path.basename(c) };
  }
  return { found: false, kind: null };
}

function parseCliArgs(argv) {
  let strict = false;
  let capability = null;
  for (const arg of argv) {
    if (arg === "--strict") strict = true;
    else if (arg.startsWith("--capability=")) capability = arg.slice("--capability=".length).trim().toLowerCase();
  }
  return { strict, capability };
}

async function main() {
  const { strict, capability } = parseCliArgs(process.argv.slice(2));
  const root = process.cwd();
  loadEnvFile(path.join(root, ".env.local"));
  loadEnvFile(path.join(root, ".env"));

  const searxngUrl = (process.env.SEARXNG_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
  const crawl4aiUrl = (process.env.CRAWL4AI_URL || "http://127.0.0.1:11235").replace(/\/+$/, "");
  const proxyUrl = process.env.RESEARCH_EGRESS_PROXY_URL || "";
  const dbPath = process.env.RESEARCH_DATABASE_PATH || "./data/resagent.db";

  const nvidiaConfigured = Boolean(process.env.NVIDIA_API_KEY?.trim());
  const openrouterConfigured = Boolean(process.env.OPENROUTER_API_KEY?.trim());
  const anyProviderConfigured = nvidiaConfigured || openrouterConfigured;
  const accessSecretConfigured = Boolean(process.env.RESEARCH_ACCESS_SECRET?.trim());
  const allowPaidFallback = (process.env.RESEARCH_ALLOW_PAID_MODEL_FALLBACK || "false").toLowerCase() === "true";
  const crawlRequireEgressProxy = (process.env.RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY || "true").toLowerCase() === "true";

  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] || "0", 10);
  const nodeCompatible = nodeMajor >= 24 && nodeMajor < 27;

  const [searxng, crawl4ai, nextjs, egressProxy] = await Promise.all([
    probeHttp(`${searxngUrl}/search?q=health&format=json`, 2500),
    probeHttp(`${crawl4aiUrl}/health`, 2500),
    probeHttp("http://127.0.0.1:3000/api/health", 1500),
    proxyUrl ? probeTcp(proxyUrl, 1500) : Promise.resolve({ reachable: false, ready: false, error: "Not configured" }),
  ]);

  const sqlite = checkDatabase(dbPath);
  const browser = findLocalBrowser();
  const devAllowUnauth = (process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED || "false").toLowerCase() === "true";

  // Provider key presence is CONFIGURED / NOT_TESTED until an authorized live check verifies execution
  const openrouterStatus = openrouterConfigured ? "NOT_TESTED" : "UNAVAILABLE";
  const nvidiaStatus = nvidiaConfigured ? "NOT_TESTED" : "UNAVAILABLE";
  const egressStatus = !crawlRequireEgressProxy
    ? "NOT_REQUIRED"
    : !proxyUrl
      ? "UNAVAILABLE"
      : egressProxy.ready
        ? "READY"
        : "UNAVAILABLE";

  const dependencies = {
    nodeRuntime: nodeMajor === 24 ? "READY" : nodeCompatible ? "DEGRADED" : "UNAVAILABLE",
    appProcess: nextjs.ready ? "READY" : "UNAVAILABLE",
    authentication: accessSecretConfigured ? "CONFIGURED" : devAllowUnauth ? "DEGRADED" : "AUTH_REQUIRED",
    database: sqlite.ready ? "READY" : "UNAVAILABLE",
    openrouterProvider: openrouterStatus,
    nvidiaProvider: nvidiaStatus,
    searxng: searxng.ready ? "READY" : "UNAVAILABLE",
    crawl4ai: crawl4ai.ready ? "READY" : "UNAVAILABLE",
    squidEgressProxy: egressStatus,
    browser: browser.found ? "READY" : "UNAVAILABLE",
  };

  const capabilities = {
    applicationProcess: nextjs.ready,
    authentication: accessSecretConfigured || devAllowUnauth,
    database: sqlite.ready,
    normalChat: anyProviderConfigured,
    corpusMode: anyProviderConfigured,
    webSearch: anyProviderConfigured && searxng.ready,
    deepResearch:
      anyProviderConfigured &&
      sqlite.ready &&
      searxng.ready &&
      crawl4ai.ready &&
      (!crawlRequireEgressProxy || egressProxy.ready),
    researchPlanning: anyProviderConfigured,
    fileProcessing: true,
    reportExport: true,
    browserTesting: browser.found,
  };

  const capabilityStatusMap = {
    chat: capabilities.normalChat && dependencies.database === "READY",
    normal_chat: capabilities.normalChat && dependencies.database === "READY",
    corpus: capabilities.corpusMode && dependencies.database === "READY",
    planning: capabilities.researchPlanning,
    search: capabilities.webSearch,
    web_search: capabilities.webSearch,
    research: capabilities.deepResearch,
    deep_research: capabilities.deepResearch,
    attachments: capabilities.fileProcessing,
    export: capabilities.reportExport,
    browser: capabilities.browserTesting,
    all: capabilities.deepResearch && capabilities.normalChat && nodeCompatible,
  };

  const report = {
    timestamp: new Date().toISOString(),
    runtime: {
      node: process.version,
      targetLts: "v24",
      supportedRange: ">=24 <27",
      compatible: nodeCompatible,
      platform: process.platform,
    },
    configuration: {
      nvidiaKeyConfigured: nvidiaConfigured,
      openrouterKeyConfigured: openrouterConfigured,
      anyProviderConfigured,
      accessSecretConfigured,
      allowPaidModelFallback: allowPaidFallback,
      crawlRequireEgressProxy,
      egressProxyConfigured: Boolean(proxyUrl),
    },
    dependencies,
    services: {
      nextjsApp: { endpoint: "http://127.0.0.1:3000", ...nextjs },
      sqlite: { pathRedacted: path.basename(dbPath), ...sqlite },
      searxng: { endpoint: searxngUrl, ...searxng },
      crawl4ai: { endpoint: crawl4aiUrl, ...crawl4ai },
      squidEgressProxy: { endpoint: proxyUrl || "(unset)", ...egressProxy },
      browser,
    },
    capabilities: {
      normalChat: capabilities.normalChat,
      corpusMode: capabilities.corpusMode,
      webSearch: capabilities.webSearch,
      deepResearch: capabilities.deepResearch,
      researchPlanning: capabilities.researchPlanning,
      fileProcessing: capabilities.fileProcessing,
      reportExport: capabilities.reportExport,
      browserTesting: capabilities.browserTesting,
      applicationProcess: capabilities.applicationProcess,
      authentication: capabilities.authentication,
      database: capabilities.database,
    },
  };

  console.log(JSON.stringify(report, null, 2));

  if (strict || capability) {
    const key = capability || "all";
    if (!(key in capabilityStatusMap)) {
      console.error(`Unknown capability '${key}'. Valid: ${Object.keys(capabilityStatusMap).join(", ")}`);
      process.exit(2);
    }
    if (!capabilityStatusMap[key]) {
      console.error(`Strict readiness check FAILED for capability '${key}'.`);
      process.exit(1);
    }
  }
}

main().catch((err) => {
  console.error("Diagnostic failed:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
