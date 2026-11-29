import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Opt-in bounded live integration verification harness.
 * Disabled by default so unit suites and CI never trigger billable API calls.
 * Requires LIVE_TEST_AUTHORIZED=true and isolated temp database.
 */
async function main() {
  if (process.env.LIVE_TEST_AUTHORIZED !== "true") {
    console.log(
      JSON.stringify(
        {
          status: "BLOCKED",
          reason:
            "Opt-in harness disabled by default. Set LIVE_TEST_AUTHORIZED=true with explicit approval before running external/billable smoke checks.",
        },
        null,
        2
      )
    );
    process.exit(2);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-live-"));
  const dbPath = path.join(tmpDir, "live-smoke.db");
  const searxUrl = (process.env.SEARXNG_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
  const crawlUrl = (process.env.CRAWL4AI_URL || "http://127.0.0.1:11235").replace(/\/+$/, "");

  const report = {
    timestamp: new Date().toISOString(),
    tempDatabase: dbPath,
    allowPaidModelFallback: false,
    searxng: { status: "BLOCKED" },
    crawl4ai: { status: "BLOCKED" },
    openrouter: { status: "NOT_TESTED" },
  };

  try {
    try {
      const sRes = await fetch(`${searxUrl}/search?q=http+caching&format=json`, {
        signal: AbortSignal.timeout(4000),
      });
      const body = sRes.ok ? await sRes.json().catch(() => null) : null;
      report.searxng = {
        status: sRes.ok && Array.isArray(body?.results) ? "PASS_LIVE" : "FAILED",
        httpStatus: sRes.status,
        resultsCount: Array.isArray(body?.results) ? body.results.length : 0,
      };
    } catch (err) {
      report.searxng = {
        status: "BLOCKED",
        error: err?.cause?.code || err?.message || "Unreachable",
      };
    }

    try {
      const cRes = await fetch(`${crawlUrl}/health`, { signal: AbortSignal.timeout(4000) });
      report.crawl4ai = {
        status: cRes.ok ? "PASS_LIVE" : "FAILED",
        httpStatus: cRes.status,
      };
    } catch (err) {
      report.crawl4ai = {
        status: "BLOCKED",
        error: err?.cause?.code || err?.message || "Unreachable",
      };
    }

    const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();
    if (!openrouterKey) {
      report.openrouter = { status: "BLOCKED", reason: "OPENROUTER_API_KEY unset" };
    } else {
      const started = Date.now();
      const model = process.env.LIVE_OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free";
      const oRes = await fetch("https://openrouter.ai/api/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openrouterKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: "user", content: "Reply with the single word: OK" }],
          max_tokens: 16,
          temperature: 0,
        }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = await oRes.json().catch(() => null);
      report.openrouter = {
        status: oRes.ok ? "PASS_LIVE" : "FAILED",
        httpStatus: oRes.status,
        modelUsed: data?.model || model,
        latencyMs: Date.now() - started,
        usage: data?.usage || null,
        error: oRes.ok ? null : data?.error?.message || `HTTP ${oRes.status}`,
      };
    }

    console.log(JSON.stringify(report, null, 2));
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error("Live harness error:", err instanceof Error ? err.message : String(err));
  process.exit(1);
});
