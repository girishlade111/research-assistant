import { NextResponse } from "next/server";
import { getResearchRepository } from "@/lib/engine/run/store";
import { checkSearxngHealth } from "@/lib/engine/search/searxng";
import { checkCrawl4AIHealth } from "@/lib/engine/fetch/crawl4ai";
import { checkProvidersConfig } from "@/lib/engine/providers";
import { getActiveJobCount } from "@/lib/engine/run/worker";
import { getApiKeysFromEnv } from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const repo = getResearchRepository();
  const dbHealth = repo.checkHealth();
  const providers = checkProvidersConfig(getApiKeysFromEnv());
  const [searxng, crawl4ai] = await Promise.all([
    checkSearxngHealth(),
    checkCrawl4AIHealth(),
  ]);

  const healthy = dbHealth.healthy && providers.anyConfigured;

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      timestamp: new Date().toISOString(),
      database: dbHealth,
      providers,
      search: {
        searxng: {
          healthy: searxng.healthy,
          latencyMs: searxng.latencyMs,
          ...(searxng.error ? { error: searxng.error } : {}),
        },
      },
      crawler: {
        crawl4ai: {
          healthy: crawl4ai.healthy,
          latencyMs: crawl4ai.latencyMs,
          ...(crawl4ai.error ? { error: crawl4ai.error } : {}),
        },
      },
      worker: {
        activeJobs: getActiveJobCount(),
      },
    },
    { status: healthy ? 200 : 503 }
  );
}
