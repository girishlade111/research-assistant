import { NextResponse } from "next/server";
import { buildCapabilityRegistry } from "@/lib/core/capabilities";
import { getEngineEnvConfig } from "@/lib/engine/config";
import { getResearchRepository } from "@/lib/engine/run/store";
import { checkSearxngHealth } from "@/lib/engine/search/searxng";
import { checkCrawl4AIHealth } from "@/lib/engine/fetch/crawl4ai";
import { checkProvidersConfig } from "@/lib/engine/providers";
import { getActiveJobCount, getStartupRecoveryStatus } from "@/lib/engine/run/worker";
import { getApiKeysFromEnv } from "@/lib/engine/api/validation";
import { authenticateRequest } from "@/lib/engine/security/access";
import { validateEngineEnv } from "@/lib/engine/config-schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isDetailedAccessAllowed(req?: Request): boolean {
  if (!req) {
    // Direct in-process invocation in unit tests without an HTTP Request
    return true;
  }
  const hasAuthHeader = Boolean(req.headers.get("authorization")?.trim());
  const hasSessionCookie = Boolean(req.headers.get("cookie")?.includes("resagent_session="));
  if (!hasAuthHeader && !hasSessionCookie) {
    return false;
  }
  try {
    const ctx = authenticateRequest(req);
    return ctx.authenticated && !ctx.isLocalDevMode;
  } catch {
    return false;
  }
}

export async function GET(req?: Request) {
  const repo = getResearchRepository();
  const dbHealth = repo.checkHealth();
  const recovery = getStartupRecoveryStatus();
  const envValidation = validateEngineEnv();
  const providers = checkProvidersConfig(getApiKeysFromEnv());
  const [searxng, crawl4ai] = await Promise.all([
    checkSearxngHealth(),
    checkCrawl4AIHealth(),
  ]);

  const capabilities = {
    chat: dbHealth.healthy && recovery.ok && providers.anyConfigured,
    corpus: dbHealth.healthy && recovery.ok && providers.anyConfigured,
    search: dbHealth.healthy && recovery.ok && providers.anyConfigured && searxng.healthy,
    deepResearch:
      dbHealth.healthy &&
      recovery.ok &&
      providers.anyConfigured &&
      searxng.healthy &&
      crawl4ai.healthy,
    fileProcessing: true,
  };

  const env = getEngineEnvConfig();
  const capabilityRegistry = buildCapabilityRegistry({
    databaseReady: dbHealth.healthy,
    recoveryOk: recovery.ok,
    anyProviderConfigured: providers.anyConfigured,
    searxngReady: searxng.healthy,
    crawl4aiReady: crawl4ai.healthy,
    egressProxyReady: !env.crawlRequireEgressProxy || Boolean(env.egressProxyUrl),
    crawlRequireEgressProxy: env.crawlRequireEgressProxy,
  });

  // Core app readiness requires DB, recovery, and at least one AI provider.
  // Unavailable Crawl4AI/SearXNG degrades deepResearch/search without taking down normal chat.
  const coreReady = dbHealth.healthy && recovery.ok && providers.anyConfigured;
  const fullReady = coreReady && searxng.healthy && crawl4ai.healthy;
  const status = !coreReady ? "unhealthy" : fullReady ? "ok" : "degraded";
  const httpStatus = coreReady ? 200 : 503;
  const timestamp = new Date().toISOString();

  if (!isDetailedAccessAllowed(req)) {
    return NextResponse.json(
      {
        status,
        liveness: true,
        readiness: coreReady,
        recoveryOk: recovery.ok,
        capabilities,
        timestamp,
      },
      { status: httpStatus }
    );
  }

  return NextResponse.json(
    {
      status,
      liveness: true,
      readiness: coreReady,
      timestamp,
      capabilities,
      capabilityRegistry,
      configValid: envValidation.ok,
      recovery: {
        ok: recovery.ok,
        executed: recovery.executed,
        resumed: recovery.resumed,
        deferred: recovery.deferred,
        failedCount: recovery.failed.length,
        stuckRuns: recovery.stuckRuns,
        ...(recovery.error ? { error: "Startup recovery error recorded" } : {}),
      },
      database: {
        healthy: dbHealth.healthy,
      },
      providers: {
        anyConfigured: providers.anyConfigured,
        nvidiaConfigured: providers.nvidiaConfigured,
        openrouterConfigured: providers.openrouterConfigured,
      },
      search: {
        searxng: {
          healthy: searxng.healthy,
          latencyMs: searxng.latencyMs,
        },
      },
      crawler: {
        crawl4ai: {
          healthy: crawl4ai.healthy,
          latencyMs: crawl4ai.latencyMs,
        },
      },
      worker: {
        activeJobs: getActiveJobCount(),
      },
    },
    { status: httpStatus }
  );
}
