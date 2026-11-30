import type {
  PluginHttpOperationSpec,
  PluginManifestContract,
} from "../../core/integrations";
import { ResearchError } from "../errors";
import { executeValidatedIntegrationFetch, validateIntegrationBaseUrlSync } from "../integrations/http";

export const BUILTIN_PLUGIN_MANIFESTS: PluginManifestContract[] = [
  {
    manifestVersion: "resagent-plugin-v1",
    pluginId: "builtin.academic_crossref",
    name: "Crossref Academic Metadata",
    description: "Retrieve peer-reviewed DOI metadata and bibliographic citations from api.crossref.org.",
    version: "1.0.0",
    author: { name: "ResAgent Core" },
    category: "research",
    icon: "book-open",
    requiredAppVersion: "0.7.0",
    scopeSupport: ["PERSONAL", "WORKSPACE", "PROJECT"],
    configSchema: [
      { key: "mailto", label: "Polite Pool Email (optional)", type: "string", required: false },
    ],
    authRequirements: { method: "none" },
    requestedPermissions: ["research:execute", "tools:invoke"],
    resourceCapabilities: ["search", "read"],
    networkDestinations: ["https://api.crossref.org"],
    baseUrl: "https://api.crossref.org",
    sideEffectClassifications: ["EXTERNAL_READ"],
    executionLimits: { timeoutMs: 12_000, maxResponseBytes: 512_000, maxCallsPerExecution: 8 },
    dependencies: [],
    compatibility: { minSchemaVersion: 9 },
    httpOperations: [
      {
        id: "crossref_works_search",
        name: "Crossref Works Search",
        description: "Search Crossref bibliographic works by query",
        method: "GET",
        pathTemplate: "/works?query={query}&rows=5",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
        responseExtractPath: "message.items",
        riskClass: "EXTERNAL_READ",
        sideEffect: "external_state",
        requiresApprovalByDefault: false,
        timeoutMs: 12_000,
        maxResponseBytes: 512_000,
      },
    ],
  },
  {
    manifestVersion: "resagent-plugin-v1",
    pluginId: "builtin.openalex_scholar",
    name: "OpenAlex Scholarly Graph",
    description: "Query works, authors, and venues via OpenAlex REST API.",
    version: "1.0.0",
    author: { name: "ResAgent Core" },
    category: "research",
    icon: "graduation-cap",
    requiredAppVersion: "0.7.0",
    scopeSupport: ["PERSONAL", "WORKSPACE", "PROJECT"],
    configSchema: [],
    authRequirements: { method: "none" },
    requestedPermissions: ["research:execute", "tools:invoke"],
    resourceCapabilities: ["search", "read"],
    networkDestinations: ["https://api.openalex.org"],
    baseUrl: "https://api.openalex.org",
    sideEffectClassifications: ["EXTERNAL_READ"],
    executionLimits: { timeoutMs: 12_000, maxResponseBytes: 512_000, maxCallsPerExecution: 8 },
    dependencies: [],
    compatibility: { minSchemaVersion: 9 },
    httpOperations: [
      {
        id: "openalex_works_search",
        name: "OpenAlex Works Search",
        description: "Search OpenAlex scholarly works",
        method: "GET",
        pathTemplate: "/works?search={query}&per-page=5",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
        responseExtractPath: "results",
        riskClass: "EXTERNAL_READ",
        sideEffect: "external_state",
        requiresApprovalByDefault: false,
        timeoutMs: 12_000,
        maxResponseBytes: 512_000,
      },
    ],
  },
  {
    manifestVersion: "resagent-plugin-v1",
    pluginId: "builtin.arxiv_preprints",
    name: "arXiv Preprint Lookup",
    description: "Look up arXiv scientific preprints by identifier or search term.",
    version: "1.0.0",
    author: { name: "ResAgent Core" },
    category: "research",
    icon: "file-text",
    requiredAppVersion: "0.7.0",
    scopeSupport: ["PERSONAL", "WORKSPACE", "PROJECT"],
    configSchema: [],
    authRequirements: { method: "none" },
    requestedPermissions: ["research:execute", "tools:invoke"],
    resourceCapabilities: ["search", "read"],
    networkDestinations: ["https://export.arxiv.org"],
    baseUrl: "https://export.arxiv.org",
    sideEffectClassifications: ["EXTERNAL_READ"],
    executionLimits: { timeoutMs: 12_000, maxResponseBytes: 512_000, maxCallsPerExecution: 6 },
    dependencies: [],
    compatibility: { minSchemaVersion: 9 },
    httpOperations: [
      {
        id: "arxiv_query_feed",
        name: "arXiv Atom Query",
        description: "Query arXiv preprint metadata feed",
        method: "GET",
        pathTemplate: "/api/query?search_query=all:{query}&max_results=5",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
        riskClass: "EXTERNAL_READ",
        sideEffect: "external_state",
        requiresApprovalByDefault: false,
        timeoutMs: 12_000,
        maxResponseBytes: 512_000,
      },
    ],
  },
  {
    manifestVersion: "resagent-plugin-v1",
    pluginId: "builtin.knowledge_extractor_adapter",
    name: "Knowledge Corpus Bridge",
    description: "Expose project knowledge base search & document provenance directly as an installable plugin capability.",
    version: "1.0.0",
    author: { name: "ResAgent Core" },
    category: "knowledge",
    icon: "database",
    requiredAppVersion: "0.7.0",
    scopeSupport: ["PERSONAL", "WORKSPACE", "PROJECT"],
    configSchema: [{ key: "defaultTopK", label: "Default Top-K", type: "number", defaultValue: 6 }],
    authRequirements: { method: "none" },
    requestedPermissions: ["research:execute", "tools:invoke"],
    resourceCapabilities: ["search", "read"],
    networkDestinations: [],
    sideEffectClassifications: ["READ_ONLY"],
    executionLimits: { timeoutMs: 10_000, maxResponseBytes: 256_000, maxCallsPerExecution: 12 },
    dependencies: ["knowledge_bases"],
    compatibility: { minSchemaVersion: 9 },
    builtinAdapterId: "kb_search",
  },
  {
    manifestVersion: "resagent-plugin-v1",
    pluginId: "builtin.wikipedia_summary",
    name: "Wikipedia Summary Reference",
    description: "Fetch concise encyclopedia summaries from en.wikipedia.org REST v1.",
    version: "1.0.0",
    author: { name: "ResAgent Core" },
    category: "research",
    icon: "globe",
    requiredAppVersion: "0.7.0",
    scopeSupport: ["PERSONAL", "WORKSPACE", "PROJECT"],
    configSchema: [],
    authRequirements: { method: "none" },
    requestedPermissions: ["tools:invoke"],
    resourceCapabilities: ["read"],
    networkDestinations: ["https://en.wikipedia.org"],
    baseUrl: "https://en.wikipedia.org",
    sideEffectClassifications: ["EXTERNAL_READ"],
    executionLimits: { timeoutMs: 10_000, maxResponseBytes: 256_000, maxCallsPerExecution: 6 },
    dependencies: [],
    compatibility: { minSchemaVersion: 9 },
    httpOperations: [
      {
        id: "wikipedia_page_summary",
        name: "Wikipedia Page Summary",
        description: "Fetch Wikipedia REST API summary for a page title",
        method: "GET",
        pathTemplate: "/api/rest_v1/page/summary/{title}",
        inputSchema: {
          type: "object",
          properties: { title: { type: "string" } },
          required: ["title"],
        },
        responseExtractPath: "extract",
        riskClass: "EXTERNAL_READ",
        sideEffect: "external_state",
        requiresApprovalByDefault: false,
        timeoutMs: 10_000,
        maxResponseBytes: 256_000,
      },
    ],
  },
  {
    manifestVersion: "resagent-plugin-v1",
    pluginId: "builtin.github_public_docs",
    name: "GitHub Repository Reader",
    description: "Inspect repository metadata and READMEs via GitHub REST API.",
    version: "1.0.0",
    author: { name: "ResAgent Core" },
    category: "development",
    icon: "git-branch",
    requiredAppVersion: "0.7.0",
    scopeSupport: ["PERSONAL", "WORKSPACE", "PROJECT"],
    configSchema: [],
    authRequirements: { method: "bearer_token", headerName: "Authorization", oauthProviderKey: "github" },
    requestedPermissions: ["tools:invoke"],
    resourceCapabilities: ["browse", "read"],
    networkDestinations: ["https://api.github.com"],
    baseUrl: "https://api.github.com",
    sideEffectClassifications: ["EXTERNAL_READ"],
    executionLimits: { timeoutMs: 12_000, maxResponseBytes: 512_000, maxCallsPerExecution: 8 },
    dependencies: [],
    compatibility: { minSchemaVersion: 9 },
    httpOperations: [
      {
        id: "github_repo_meta",
        name: "GitHub Repository Metadata",
        description: "Get metadata for owner/repo",
        method: "GET",
        pathTemplate: "/repos/{owner}/{repo}",
        inputSchema: {
          type: "object",
          properties: { owner: { type: "string" }, repo: { type: "string" } },
          required: ["owner", "repo"],
        },
        riskClass: "EXTERNAL_READ",
        sideEffect: "external_state",
        requiresApprovalByDefault: false,
        timeoutMs: 12_000,
        maxResponseBytes: 256_000,
      },
    ],
  },
];

const UNSAFE_MANIFEST_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /!!(?:js|python|node|exec|eval|function)/i, reason: "Executable YAML/script tags are disallowed" },
  { re: /(?:child_process|require\s*\(|import\s*\(|eval\s*\(|new\s+Function)/i, reason: "Arbitrary code execution primitives are disallowed" },
  { re: /"installScript"|"postInstall"|"hookCommand"|"shellCommand"|installScript:|postInstall:|hookCommand:/i, reason: "Install scripts and shell hooks are disallowed in declarative manifests" },
];

export function parseSimpleManifestYaml(rawYaml: string): Record<string, unknown> {
  // Restricted safe YAML subset parser for declarative plugin manifests (rejects anchors/aliases/tags)
  if (rawYaml.includes("&") && /^\s*[a-zA-Z0-9_-]+:\s*&/m.test(rawYaml)) {
    throw new ResearchError("YAML anchors/aliases are rejected for manifest safety", "invalid_request", {
      statusCode: 400,
    });
  }
  const lines = rawYaml.split(/\r?\n/);
  const result: Record<string, unknown> = {};
  let currentKey: string | null = null;
  let currentArr: unknown[] | null = null;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed === "---") continue;
    if (trimmed.startsWith("- ") && currentKey) {
      if (!currentArr) currentArr = [];
      currentArr.push(trimmed.slice(2).trim().replace(/^["']|["']$/g, ""));
      result[currentKey] = currentArr;
      continue;
    }
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) continue;
    currentArr = null;
    const k = trimmed.slice(0, colonIdx).trim();
    const v = trimmed.slice(colonIdx + 1).trim();
    currentKey = k;
    if (!v) {
      result[k] = [];
    } else if (v === "true") result[k] = true;
    else if (v === "false") result[k] = false;
    else if (/^-?\d+(\.\d+)?$/.test(v)) result[k] = Number(v);
    else result[k] = v.replace(/^["']|["']$/g, "");
  }
  return result;
}

export function validatePluginManifestObject(rawObj: unknown): PluginManifestContract {
  if (!rawObj || typeof rawObj !== "object" || Array.isArray(rawObj)) {
    throw new ResearchError("Plugin manifest must be an object", "invalid_request", { statusCode: 400 });
  }
  const serialized = JSON.stringify(rawObj);
  for (const check of UNSAFE_MANIFEST_PATTERNS) {
    if (check.re.test(serialized)) {
      throw new ResearchError(`Unsafe plugin manifest rejected: ${check.reason}`, "invalid_request", {
        statusCode: 400,
      });
    }
  }

  const m = rawObj as Partial<PluginManifestContract>;
  if (m.manifestVersion && m.manifestVersion !== "resagent-plugin-v1") {
    throw new ResearchError("Unsupported manifestVersion (expected resagent-plugin-v1)", "invalid_request", {
      statusCode: 400,
    });
  }
  if (!m.pluginId || typeof m.pluginId !== "string" || !/^[a-z0-9._-]{3,80}$/i.test(m.pluginId)) {
    throw new ResearchError("Invalid pluginId in manifest", "invalid_request", { statusCode: 400 });
  }
  if (!m.name || typeof m.name !== "string") {
    throw new ResearchError("Manifest name is required", "invalid_request", { statusCode: 400 });
  }
  if (!m.version || typeof m.version !== "string") {
    throw new ResearchError("Manifest version is required", "invalid_request", { statusCode: 400 });
  }

  if (m.baseUrl) {
    validateIntegrationBaseUrlSync(m.baseUrl);
  }
  const destinations = Array.isArray(m.networkDestinations) ? m.networkDestinations : [];
  for (const dest of destinations) {
    if (typeof dest !== "string") {
      throw new ResearchError("Invalid networkDestination entry", "invalid_request", { statusCode: 400 });
    }
    validateIntegrationBaseUrlSync(dest);
  }

  if (m.httpOperations) {
    if (!m.baseUrl) {
      throw new ResearchError("httpOperations require a fixed validated baseUrl", "invalid_request", {
        statusCode: 400,
      });
    }
    for (const op of m.httpOperations) {
      if (!op.pathTemplate.startsWith("/") || op.pathTemplate.includes("://") || op.pathTemplate.includes("..")) {
        throw new ResearchError(
          `Unsafe HTTP operation pathTemplate rejected (${op.id}): arbitrary URLs disallowed`,
          "invalid_request",
          { statusCode: 400 }
        );
      }
    }
  }

  return {
    manifestVersion: "resagent-plugin-v1",
    pluginId: m.pluginId,
    name: m.name.slice(0, 120),
    description: typeof m.description === "string" ? m.description.slice(0, 800) : "",
    version: m.version.slice(0, 40),
    author: m.author && typeof m.author.name === "string" ? m.author : { name: "Custom Author" },
    category: m.category ?? "custom",
    icon: typeof m.icon === "string" ? m.icon : "puzzle",
    requiredAppVersion: typeof m.requiredAppVersion === "string" ? m.requiredAppVersion : "0.7.0",
    scopeSupport: Array.isArray(m.scopeSupport) ? m.scopeSupport : ["PERSONAL", "WORKSPACE", "PROJECT"],
    configSchema: Array.isArray(m.configSchema) ? m.configSchema : [],
    authRequirements: m.authRequirements ?? { method: "none" },
    requestedPermissions: Array.isArray(m.requestedPermissions) ? m.requestedPermissions : ["tools:invoke"],
    resourceCapabilities: Array.isArray(m.resourceCapabilities) ? m.resourceCapabilities : ["read"],
    networkDestinations: destinations,
    ...(m.baseUrl ? { baseUrl: m.baseUrl } : {}),
    sideEffectClassifications: Array.isArray(m.sideEffectClassifications)
      ? m.sideEffectClassifications
      : ["EXTERNAL_WRITE"],
    executionLimits: m.executionLimits ?? {
      timeoutMs: 15_000,
      maxResponseBytes: 512_000,
      maxCallsPerExecution: 8,
    },
    dependencies: Array.isArray(m.dependencies) ? m.dependencies : [],
    compatibility: m.compatibility ?? { minSchemaVersion: 9 },
    ...(m.builtinAdapterId ? { builtinAdapterId: m.builtinAdapterId } : {}),
    ...(m.httpOperations ? { httpOperations: m.httpOperations } : {}),
  };
}

export function parseAndValidatePluginManifest(
  raw: string | Record<string, unknown>,
  format: "json" | "yaml" | "bundle" = "json"
): PluginManifestContract {
  if (typeof raw === "string") {
    for (const check of UNSAFE_MANIFEST_PATTERNS) {
      if (check.re.test(raw)) {
        throw new ResearchError(`Unsafe plugin manifest rejected: ${check.reason}`, "invalid_request", {
          statusCode: 400,
        });
      }
    }
    const obj = format === "yaml" ? parseSimpleManifestYaml(raw) : JSON.parse(raw);
    if (obj && typeof obj === "object" && "manifest" in obj) {
      return validatePluginManifestObject((obj as { manifest: unknown }).manifest);
    }
    return validatePluginManifestObject(obj);
  }
  if (raw && typeof raw === "object" && "manifest" in raw) {
    return validatePluginManifestObject((raw as { manifest: unknown }).manifest);
  }
  return validatePluginManifestObject(raw);
}

export function extractByDotPath(obj: unknown, dotPath?: string): unknown {
  if (!dotPath) return obj;
  const parts = dotPath.split(".").filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || typeof cur !== "object") return undefined;
    if (part === "__proto__" || part === "constructor" || part === "prototype") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export async function executeDeclarativePluginOperation(params: {
  manifest: PluginManifestContract;
  operation: PluginHttpOperationSpec;
  args: Record<string, unknown>;
  secretToken?: string;
  signal?: AbortSignal;
}): Promise<unknown> {
  if (!params.manifest.baseUrl) {
    throw new ResearchError("Plugin lacks a validated baseUrl", "invalid_request", { statusCode: 400 });
  }
  const base = validateIntegrationBaseUrlSync(params.manifest.baseUrl);
  let renderedPath = params.operation.pathTemplate;
  renderedPath = renderedPath.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, key: string) => {
    const rawVal = params.args[key];
    if (rawVal === undefined || rawVal === null) {
      throw new ResearchError(`Missing path parameter "${key}"`, "invalid_request", { statusCode: 400 });
    }
    return encodeURIComponent(String(rawVal));
  });

  const targetUrl = new URL(renderedPath, base);
  if (targetUrl.origin !== base.origin) {
    throw new ResearchError("Operation URL escaped plugin base origin", "unsafe_url", { statusCode: 400 });
  }

  const headers: Record<string, string> = {
    Accept: "application/json, text/plain, */*",
    "User-Agent": "ResAgent-PluginRuntime/0.7",
  };
  if (params.secretToken) {
    if (params.manifest.authRequirements.method === "api_key_header") {
      headers[params.manifest.authRequirements.headerName || "X-API-Key"] = params.secretToken;
    } else if (params.manifest.authRequirements.method === "bearer_token") {
      headers.Authorization = `Bearer ${params.secretToken}`;
    }
  }

  const bodyNeeded = ["POST", "PUT", "PATCH"].includes(params.operation.method);
  const body =
    bodyNeeded && params.args.body !== undefined
      ? JSON.stringify(params.args.body)
      : undefined;
  if (body) headers["Content-Type"] = "application/json";

  const response = await executeValidatedIntegrationFetch(targetUrl.toString(), {
    method: params.operation.method,
    headers,
    body,
    timeoutMs: Math.min(params.operation.timeoutMs, params.manifest.executionLimits.timeoutMs),
    maxResponseBytes: Math.min(
      params.operation.maxResponseBytes,
      params.manifest.executionLimits.maxResponseBytes
    ),
    signal: params.signal,
  });

  if (response.status < 200 || response.status >= 300) {
    throw new ResearchError(`Plugin HTTP ${response.status} from ${targetUrl.hostname}`, "worker_failure", {
      statusCode: response.status >= 500 ? 502 : response.status,
    });
  }

  let parsed: unknown = response.text;
  try {
    parsed = JSON.parse(response.text);
  } catch {
    // Plain text / XML feed response
  }

  return extractByDotPath(parsed, params.operation.responseExtractPath);
}
