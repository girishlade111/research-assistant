import { buildCapabilityRegistry } from "../core/capabilities";
import type { CapabilityRegistrySnapshot } from "../core/contracts";
import { getEngineEnvConfig } from "./config";
import { checkCrawl4AIHealth } from "./fetch/crawl4ai";
import { checkProvidersConfig } from "./providers";
import { getResearchRepository } from "./run/store";
import { getStartupRecoveryStatus } from "./run/worker";
import { checkSearxngHealth } from "./search/searxng";
import { isCredentialEncryptionConfigured } from "./security/secrets";
import { SUPPORTED_PROVIDER_IDS } from "./types";
import { getEnvApiKeyForProvider } from "./providers/endpoints";
import net from "node:net";

async function isEgressProxyReachable(proxyUrl?: string): Promise<boolean> {
  if (!proxyUrl) return false;
  try {
    const parsed = new URL(proxyUrl);
    const port = Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
    const host = parsed.hostname;
    return await new Promise<boolean>((resolve) => {
      const socket = net.createConnection({ host, port, timeout: 1200 }, () => {
        socket.end();
        resolve(true);
      });
      socket.on("timeout", () => {
        socket.destroy();
        resolve(false);
      });
      socket.on("error", () => resolve(false));
    });
  } catch {
    return false;
  }
}

export async function evaluatePlatformCapabilities(): Promise<{
  registry: CapabilityRegistrySnapshot;
  dbHealthy: boolean;
  recoveryOk: boolean;
  providers: ReturnType<typeof checkProvidersConfig>;
  searxng: Awaited<ReturnType<typeof checkSearxngHealth>>;
  crawl4ai: Awaited<ReturnType<typeof checkCrawl4AIHealth>>;
  egressProxyReady: boolean;
}> {
  const env = getEngineEnvConfig();
  const repo = getResearchRepository();
  const dbHealth = repo.checkHealth();
  const recovery = getStartupRecoveryStatus();
  const envKeysMap = Object.fromEntries(
    SUPPORTED_PROVIDER_IDS.map((id) => [id, getEnvApiKeyForProvider(id)]).filter(([, v]) => Boolean(v))
  );
  const providers = checkProvidersConfig({
    nvidiaKey: process.env.NVIDIA_API_KEY,
    openrouterKey: process.env.OPENROUTER_API_KEY,
    providerKeys: envKeysMap,
  });

  const [searxng, crawl4ai, egressProxyReady] = await Promise.all([
    checkSearxngHealth(),
    checkCrawl4AIHealth(),
    isEgressProxyReachable(env.egressProxyUrl),
  ]);

  const embeddingCapableIds = new Set<string>([
    "openai",
    "gemini",
    "nvidia",
    "mistral",
    "huggingface",
    "together",
    "ollama",
    "lmstudio",
    "custom_openai",
  ]);
  const embeddingProviderConfigured = SUPPORTED_PROVIDER_IDS.some(
    (id) => embeddingCapableIds.has(id) && Boolean(envKeysMap[id])
  );

  const registry = buildCapabilityRegistry({
    databaseReady: dbHealth.healthy,
    recoveryOk: recovery.ok,
    anyProviderConfigured: providers.anyConfigured,
    byokEncryptionConfigured: isCredentialEncryptionConfigured(),
    embeddingProviderConfigured,
    searxngReady: searxng.healthy,
    crawl4aiReady: crawl4ai.healthy,
    egressProxyReady,
    crawlRequireEgressProxy: env.crawlRequireEgressProxy,
  });

  return {
    registry,
    dbHealthy: dbHealth.healthy,
    recoveryOk: recovery.ok,
    providers,
    searxng,
    crawl4ai,
    egressProxyReady,
  };
}
