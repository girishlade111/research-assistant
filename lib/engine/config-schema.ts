import { z } from "zod";
import { getEngineEnvConfig, type EngineEnvConfig } from "./config";

const UrlStringSchema = z.string().refine(
  (v) => {
    try {
      const parsed = new URL(v);
      return parsed.protocol === "http:" || parsed.protocol === "https:";
    } catch {
      return false;
    }
  },
  { message: "Must be a valid http:// or https:// URL" }
);

const IntRange = (min: number, max: number) =>
  z
    .string()
    .regex(/^-?\d+$/, "Must be an integer")
    .transform((v) => Number.parseInt(v, 10))
    .refine((n) => n >= min && n <= max, {
      message: `Must be between ${min} and ${max}`,
    });

const FloatRange = (min: number, max: number) =>
  z
    .string()
    .refine((v) => Number.isFinite(Number.parseFloat(v)), "Must be a finite number")
    .transform((v) => Number.parseFloat(v))
    .refine((n) => n >= min && n <= max, {
      message: `Must be between ${min} and ${max}`,
    });

const BoolString = z
  .string()
  .transform((v) => v.trim().toLowerCase())
  .refine(
    (v) => ["true", "false", "1", "0", "yes", "no"].includes(v),
    "Must be a boolean (true/false/1/0/yes/no)"
  );

export interface EnvValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  config: EngineEnvConfig;
}

/**
 * Validates runtime environment configuration without ever including secret values
 * in error or warning strings.
 */
export function validateEngineEnv(
  envMap: Record<string, string | undefined> = process.env
): EnvValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const checkOptional = (key: string, schema: z.ZodTypeAny) => {
    const raw = envMap[key];
    if (raw === undefined || raw.trim() === "") return;
    const res = schema.safeParse(raw.trim());
    if (!res.success) {
      const issue = res.error.issues[0]?.message ?? "Invalid value";
      errors.push(`${key}: ${issue}`);
    }
  };

  checkOptional("SEARXNG_URL", UrlStringSchema);
  checkOptional("CRAWL4AI_URL", UrlStringSchema);
  checkOptional("RESEARCH_EGRESS_PROXY_URL", UrlStringSchema);
  checkOptional("CRAWL4AI_ALLOW_DEEP_CRAWL", BoolString);
  checkOptional("RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY", BoolString);
  checkOptional("RESEARCH_ALLOW_DIRECT_CRAWL_DEV", BoolString);
  checkOptional("RESEARCH_DEV_ALLOW_UNAUTHENTICATED", BoolString);
  checkOptional("RESEARCH_TRUST_PROXY_HEADERS", BoolString);
  checkOptional("RESEARCH_ALLOW_PAID_MODEL_FALLBACK", BoolString);
  checkOptional("RESEARCH_ENABLE_WEB", BoolString);
  checkOptional("RESEARCH_RETENTION_DAYS", IntRange(0, 3650));
  checkOptional("RESEARCH_MAX_CONCURRENT_RUNS", IntRange(1, 16));
  checkOptional("RESEARCH_MAX_SEARCH_CONCURRENCY", IntRange(1, 10));
  checkOptional("RESEARCH_MAX_CRAWL_CONCURRENCY", IntRange(1, 12));
  checkOptional("RESEARCH_DAILY_LLM_CALL_CAP", IntRange(1, 100_000));
  checkOptional("RESEARCH_DAILY_CRAWL_CAP", IntRange(1, 100_000));
  checkOptional("RESEARCH_MAX_TOTAL_INPUT_TOKENS", IntRange(4096, 5_000_000));
  checkOptional("RESEARCH_MAX_TOTAL_OUTPUT_TOKENS", IntRange(1024, 1_000_000));
  checkOptional("RESEARCH_MAX_ESTIMATED_COST", FloatRange(0.01, 100));
  checkOptional("RESEARCH_LLM_TIMEOUT_MS", IntRange(5000, 240_000));
  checkOptional("RESEARCH_SEARCH_TIMEOUT_MS", IntRange(1000, 60_000));
  checkOptional("RESEARCH_CRAWL_TIMEOUT_MS", IntRange(2000, 120_000));
  checkOptional(
    "RESEARCH_LOG_LEVEL",
    z.enum(["debug", "info", "warn", "error"])
  );

  const isProd = envMap.NODE_ENV === "production";
  if (isProd && (!envMap.RESEARCH_ACCESS_SECRET || envMap.RESEARCH_ACCESS_SECRET.trim().length < 16)) {
    errors.push(
      "RESEARCH_ACCESS_SECRET: Required in production (minimum 16 characters)"
    );
  }

  const hasNvidia = Boolean(envMap.NVIDIA_API_KEY?.trim());
  const hasOpenRouter = Boolean(envMap.OPENROUTER_API_KEY?.trim());
  if (!hasNvidia && !hasOpenRouter) {
    warnings.push("Neither NVIDIA_API_KEY nor OPENROUTER_API_KEY is set; AI chat and synthesis unavailable.");
  }

  const config = getEngineEnvConfig();
  if (config.crawlRequireEgressProxy && !config.egressProxyUrl && !config.allowDirectCrawlDev) {
    warnings.push(
      "RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY=true without RESEARCH_EGRESS_PROXY_URL; Crawl4AI egress will fail closed."
    );
  }

  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] || "0", 10);
  if (nodeMajor < 24) {
    errors.push(
      `Node.js runtime (${process.version}) is unsupported; Node.js 24 LTS (>=24 <27) is required for node:sqlite.`
    );
  } else if (nodeMajor !== 24) {
    warnings.push(
      `Running on Node.js ${process.version}; Node.js 24 LTS is the target runtime across CI and Docker.`
    );
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    config,
  };
}
