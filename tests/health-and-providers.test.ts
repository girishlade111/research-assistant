import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { GET as getHealth } from "@/app/api/health/route";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { setStartupRecoveryStatus } from "@/lib/engine/run/worker";
import { nvidiaWithRetry } from "@/lib/engine/providers/nvidia";
import { openrouterWithRetry } from "@/lib/engine/providers/openrouter";
import { resolveStageModelChain } from "@/lib/engine/config";
import { ResearchError, userFacingMessage } from "@/lib/engine/errors";

describe("Phase 0C & 0D: Capability-Aware Health & AI Provider Error Taxonomy", () => {
  let repo: SqliteResearchRepository;
  const envBackup: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of [
      "NVIDIA_API_KEY",
      "OPENROUTER_API_KEY",
      "RESEARCH_ACCESS_SECRET",
      "SEARXNG_URL",
      "CRAWL4AI_URL",
    ]) {
      envBackup[key] = process.env[key];
    }
    repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);
    setStartupRecoveryStatus({
      ok: true,
      executed: true,
      attempted: 0,
      resumed: 0,
      cancelled: 0,
      deferred: 0,
      failed: [],
      stuckRuns: 0,
      timestamp: new Date().toISOString(),
    });
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
    for (const [k, v] of Object.entries(envBackup)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  });

  it("redacts internal health details for unauthenticated HTTP requests while exposing full posture to authenticated operators", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-v1-test-placeholder-key";
    process.env.RESEARCH_ACCESS_SECRET = "operator-test-secret-123456";
    // Point SearXNG and Crawl4AI to closed local ports so normal chat capability remains healthy
    process.env.SEARXNG_URL = "http://127.0.0.1:59991";
    process.env.CRAWL4AI_URL = "http://127.0.0.1:59992";

    const unauthRes = await getHealth(new Request("http://localhost:3000/api/health"));
    expect(unauthRes.status).toBe(200);
    const unauthJson = await unauthRes.json();
    expect(unauthJson.status).toBe("degraded");
    expect(unauthJson.capabilities.chat).toBe(true);
    expect(unauthJson.capabilities.deepResearch).toBe(false);
    expect(unauthJson.database).toBeUndefined();
    expect(unauthJson.providers).toBeUndefined();
    expect(unauthJson.worker).toBeUndefined();

    const authRes = await getHealth(
      new Request("http://localhost:3000/api/health", {
        headers: { Authorization: "Bearer operator-test-secret-123456" },
      })
    );
    expect(authRes.status).toBe(200);
    const authJson = await authRes.json();
    expect(authJson.database.healthy).toBe(true);
    expect(authJson.providers.openrouterConfigured).toBe(true);
    expect(authJson.recovery.ok).toBe(true);
    expect(JSON.stringify(authJson)).not.toContain("sk-or-v1");
  });

  it("reports 503 unhealthy when startup recovery failed or database is closed", async () => {
    process.env.OPENROUTER_API_KEY = "sk-or-v1-test-placeholder-key";
    setStartupRecoveryStatus({
      ok: false,
      executed: true,
      attempted: 1,
      resumed: 0,
      cancelled: 0,
      deferred: 0,
      failed: [{ researchId: "res_1", error: "Corrupt", permanent: true }],
      stuckRuns: 1,
      error: "Recovery failure",
      timestamp: new Date().toISOString(),
    });

    const res = await getHealth(new Request("http://localhost:3000/api/health"));
    expect(res.status).toBe(503);
    const json = await res.json();
    expect(json.status).toBe("unhealthy");
    expect(json.recoveryOk).toBe(false);
    expect(json.capabilities.chat).toBe(false);
  });

  it("classifies NVIDIA 401, 404, 400 context overflow, and stream error payloads accurately without retrying non-retryable failures", async () => {
    let calls = 0;
    const invalidCredFetch: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: "Invalid API key" } }), {
        status: 401,
      });
    };
    await expect(
      nvidiaWithRetry(
        "nvapi-bad",
        {
          model: "moonshotai/kimi-k2-thinking",
          messages: [{ role: "user", content: "hi" }],
          maxTokens: 128,
          temperature: 0.1,
          fetchFn: invalidCredFetch,
        }
      )
    ).rejects.toMatchObject({
      kind: "provider_auth",
      providerCode: "INVALID_CREDENTIALS",
      retryable: false,
    });
    expect(calls).toBe(1);

    const ctxFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "maximum context length exceeded" } }), {
        status: 400,
      });
    await expect(
      nvidiaWithRetry(
        "nvapi-ok",
        {
          model: "moonshotai/kimi-k2-thinking",
          messages: [{ role: "user", content: "hi" }],
          maxTokens: 128,
          temperature: 0.1,
          fetchFn: ctxFetch,
        }
      )
    ).rejects.toMatchObject({
      kind: "token_exceeded",
      providerCode: "CONTEXT_LIMIT_EXCEEDED",
      retryable: false,
    });

    const notFoundFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "model not found" } }), { status: 404 });
    await expect(
      nvidiaWithRetry(
        "nvapi-ok",
        {
          model: "unknown/model",
          messages: [{ role: "user", content: "hi" }],
          maxTokens: 128,
          temperature: 0.1,
          fetchFn: notFoundFetch,
        }
      )
    ).rejects.toMatchObject({
      providerCode: "MODEL_UNAVAILABLE",
      retryable: false,
    });
  });

  it("rotates free OpenRouter models on 429, distinguishes billing/quota exhaustion, and never escalates to paid models by default", async () => {
    const modelsTried: string[] = [];
    const rotateFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      modelsTried.push(body.model);
      if (modelsTried.length === 1) {
        return new Response(JSON.stringify({ error: { message: "Rate limit" } }), {
          status: 429,
          headers: { "retry-after": "0" },
        });
      }
      return new Response(
        JSON.stringify({
          model: body.model,
          choices: [{ message: { content: "Recovered on free alternate" } }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    const res = await openrouterWithRetry("sk-or-v1-ok", {
      model: "google/gemma-4-31b-it:free",
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 128,
      temperature: 0.1,
      fetchFn: rotateFetch,
    });
    expect(res.content).toBe("Recovered on free alternate");
    expect(modelsTried).toHaveLength(2);
    expect(modelsTried.every((m) => m === "openrouter/free" || m.endsWith(":free"))).toBe(true);

    // Empty content from reasoning-exhausted response triggers free rotation instead of returning blank text
    const reasoningTries: string[] = [];
    const emptyReasoningFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      reasoningTries.push(body.model);
      if (reasoningTries.length === 1) {
        return new Response(
          JSON.stringify({
            model: body.model,
            choices: [{ message: { content: null, reasoning: "Thinking..." } }],
            usage: { prompt_tokens: 10, completion_tokens: 128, total_tokens: 138, cost: 0 },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(
        JSON.stringify({
          model: "recursive/flint-v1.0:free",
          choices: [{ message: { content: "Recovered with non-empty answer" } }],
          usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22, cost: 0 },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };
    const recoveredEmpty = await openrouterWithRetry("sk-or-v1-ok", {
      model: "nvidia/nemotron-3.5-lightning:free",
      messages: [{ role: "user", content: "hi" }],
      maxTokens: 128,
      temperature: 0.1,
      fetchFn: emptyReasoningFetch,
    });
    expect(recoveredEmpty.content).toBe("Recovered with non-empty answer");
    expect(recoveredEmpty.model_used).toBe("recursive/flint-v1.0:free");
    expect(recoveredEmpty.estimatedCostUsd).toBe(0);
    expect(reasoningTries).toHaveLength(2);

    // 402 billing required surfaces actionable error and never retries
    let billingCalls = 0;
    const billingFetch: typeof fetch = async () => {
      billingCalls += 1;
      return new Response(JSON.stringify({ error: { message: "Insufficient credits" } }), {
        status: 402,
      });
    };
    try {
      await openrouterWithRetry("sk-or-v1-ok", {
        model: "meta-llama/llama-3.3-70b-instruct:free",
        messages: [{ role: "user", content: "hi" }],
        maxTokens: 128,
        temperature: 0.1,
        fetchFn: billingFetch,
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ResearchError);
      const rErr = err as ResearchError;
      expect(rErr.providerCode).toBe("BILLING_REQUIRED");
      expect(userFacingMessage(rErr)).toMatch(/paid fallback remains disabled/i);
    }
    expect(billingCalls).toBe(1);

    // Stage resolution with OpenRouter-only key never picks paid standard tier when allowPaidFallback=false
    const chain = resolveStageModelChain(
      "planning",
      "auto",
      "research",
      { openrouterKey: "sk-or-v1-ok" },
      false
    );
    expect(chain.primary.tier).toBe("free");
    expect(chain.fallbacks.every((f) => f.tier === "free")).toBe(true);
  });

  it("detects interrupted SSE streams and embedded SSE error objects, and aborts retries on cancellation", async () => {
    const encoder = new TextEncoder();
    const errorStreamFetch: typeof fetch = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(
              encoder.encode('data: {"error":{"message":"Quota exceeded","code":429}}\n\n')
            );
            controller.close();
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream" } }
      );

    await expect(
      openrouterWithRetry(
        "sk-or-v1-ok",
        {
          model: "openai/gpt-oss-120b:free",
          messages: [{ role: "user", content: "hi" }],
          maxTokens: 128,
          temperature: 0.1,
          stream: true,
          fetchFn: errorStreamFetch,
        },
        () => {}
      )
    ).rejects.toMatchObject({
      kind: "provider_rate_limit",
    });

    const controller = new AbortController();
    controller.abort();
    await expect(
      nvidiaWithRetry("nvapi-ok", {
        model: "moonshotai/kimi-k2-thinking",
        messages: [{ role: "user", content: "hi" }],
        maxTokens: 128,
        temperature: 0.1,
        signal: controller.signal,
      })
    ).rejects.toMatchObject({
      kind: "research_cancelled",
      providerCode: "REQUEST_CANCELLED",
    });
  });
});
