import fs from "node:fs";
import os from "node:os";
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

function parseMode(argv) {
  let mode = "all";
  for (const arg of argv) {
    if (arg === "--provider-only") mode = "provider";
    else if (arg === "--infra-only") mode = "infra";
    else if (arg === "--search-only") mode = "search";
    else if (arg.startsWith("--mode=")) {
      mode = arg.slice("--mode=".length).trim().toLowerCase();
    }
  }
  return mode;
}

async function verifyZeroPricedModel(modelId) {
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`OpenRouter models catalog HTTP ${res.status}`);
  }
  const json = await res.json();
  const entry = (json.data || []).find((m) => m.id === modelId);
  if (!entry) {
    return { verified: false, reason: `Model '${modelId}' not found in OpenRouter catalog` };
  }
  const p = entry.pricing || {};
  const zero =
    Number(p.prompt) === 0 &&
    Number(p.completion) === 0 &&
    Number(p.request || 0) === 0 &&
    Number(p.image || 0) === 0;
  return {
    verified: zero,
    pricing: p,
    reason: zero ? "Strictly zero-priced ($0)" : `Non-zero pricing: ${JSON.stringify(p)}`,
  };
}

/**
 * Opt-in bounded live integration verification harness.
 * Disabled by default so unit suites and CI never trigger billable API calls.
 * Requires LIVE_TEST_AUTHORIZED=true and isolated temp database.
 * Modes: --mode=provider | --mode=infra | --mode=search | --mode=all
 */
async function main() {
  if (process.env.LIVE_TEST_AUTHORIZED !== "true") {
    console.log(
      JSON.stringify(
        {
          status: "BLOCKED",
          reason:
            "Opt-in harness disabled by default. Set LIVE_TEST_AUTHORIZED=true with explicit approval before running external/live smoke checks.",
        },
        null,
        2
      )
    );
    process.exit(2);
  }

  const mode = parseMode(process.argv.slice(2));
  if (!["provider", "infra", "search", "all"].includes(mode)) {
    console.error(`Unknown mode '${mode}'. Use provider|infra|search|all.`);
    process.exit(2);
  }

  loadEnvFile(path.join(process.cwd(), ".env.local"));
  loadEnvFile(path.join(process.cwd(), ".env"));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-live-"));
  const dbPath = path.join(tmpDir, "live-smoke.db");
  // Touch an isolated temp SQLite DB so the run never touches data/resagent.db
  const tempDb = new DatabaseSync(dbPath);
  tempDb.exec("CREATE TABLE IF NOT EXISTS live_smoke_meta (id INTEGER PRIMARY KEY, created_at TEXT)");
  tempDb.prepare("INSERT INTO live_smoke_meta (created_at) VALUES (?)").run(new Date().toISOString());
  tempDb.close();

  const searxUrl = (process.env.SEARXNG_URL || "http://127.0.0.1:8080").replace(/\/+$/, "");
  const crawlUrl = (process.env.CRAWL4AI_URL || "http://127.0.0.1:11235").replace(/\/+$/, "");
  const allowPaidFallback =
    (process.env.RESEARCH_ALLOW_PAID_MODEL_FALLBACK || "false").toLowerCase() === "true";

  const report = {
    timestamp: new Date().toISOString(),
    mode,
    tempDatabase: dbPath,
    allowPaidModelFallback: allowPaidFallback,
  };

  let passed = true;

  try {
    if (mode === "infra" || mode === "all") {
      try {
        const sRes = await fetch(`${searxUrl}/search?q=HTTP+Cache-Control+MDN&format=json`, {
          signal: AbortSignal.timeout(5000),
        });
        const body = sRes.ok ? await sRes.json().catch(() => null) : null;
        const ok = sRes.ok && Array.isArray(body?.results) && body.results.length > 0;
        report.searxng = {
          status: ok ? "PASS_LIVE" : "FAILED",
          httpStatus: sRes.status,
          resultsCount: Array.isArray(body?.results) ? body.results.length : 0,
        };
        if (!ok) passed = false;
      } catch (err) {
        report.searxng = {
          status: "BLOCKED",
          error: err?.cause?.code || err?.message || "Unreachable",
        };
        passed = false;
      }

      try {
        const cRes = await fetch(`${crawlUrl}/health`, { signal: AbortSignal.timeout(5000) });
        report.crawl4ai = {
          status: cRes.ok ? "PASS_LIVE" : "FAILED",
          httpStatus: cRes.status,
        };
        if (!cRes.ok) passed = false;
      } catch (err) {
        report.crawl4ai = {
          status: "BLOCKED",
          error: err?.cause?.code || err?.message || "Unreachable",
        };
        passed = false;
      }
    }

    if (mode === "search" || mode === "all") {
      const academic = {};
      try {
        const r = await fetch(
          "https://export.arxiv.org/api/query?search_query=all:http+caching&start=0&max_results=2",
          { headers: { "User-Agent": "ResAgent/2.0" }, signal: AbortSignal.timeout(7000) }
        );
        const xml = r.ok ? await r.text() : "";
        const entries = xml.split("<entry>").length - 1;
        academic.arxiv = { status: r.ok && entries > 0 ? "PASS_LIVE" : "FAILED", httpStatus: r.status, entries };
        if (!r.ok || entries === 0) passed = false;
      } catch (err) {
        academic.arxiv = { status: "FAILED", error: err?.message || String(err) };
        passed = false;
      }

      try {
        const r = await fetch(
          "https://api.crossref.org/works?query=http+caching&rows=2&select=DOI,title",
          {
            headers: { "User-Agent": "ResAgent/2.0 (mailto:girishlade@ladestack.in)", Accept: "application/json" },
            signal: AbortSignal.timeout(7000),
          }
        );
        const j = r.ok ? await r.json().catch(() => null) : null;
        const count = Array.isArray(j?.message?.items) ? j.message.items.length : 0;
        academic.crossref = { status: r.ok && count > 0 ? "PASS_LIVE" : "FAILED", httpStatus: r.status, count };
        if (!r.ok || count === 0) passed = false;
      } catch (err) {
        academic.crossref = { status: "FAILED", error: err?.message || String(err) };
        passed = false;
      }

      try {
        const r = await fetch(
          "https://api.openalex.org/works?search=http+caching&per-page=2&filter=is_retracted:false",
          {
            headers: { "User-Agent": "ResAgent/2.0 (mailto:girishlade@ladestack.in)", Accept: "application/json" },
            signal: AbortSignal.timeout(7000),
          }
        );
        const j = r.ok ? await r.json().catch(() => null) : null;
        const count = Array.isArray(j?.results) ? j.results.length : 0;
        academic.openalex = { status: r.ok && count > 0 ? "PASS_LIVE" : "FAILED", httpStatus: r.status, count };
        if (!r.ok || count === 0) passed = false;
      } catch (err) {
        academic.openalex = { status: "FAILED", error: err?.message || String(err) };
        passed = false;
      }

      report.academicSearch = academic;
    }

    if (mode === "provider" || mode === "all") {
      if (allowPaidFallback) {
        report.openrouter = {
          status: "BLOCKED",
          reason: "RESEARCH_ALLOW_PAID_MODEL_FALLBACK must be false for bounded free live testing",
        };
        passed = false;
      } else {
        const openrouterKey = process.env.OPENROUTER_API_KEY?.trim();
        if (!openrouterKey) {
          report.openrouter = { status: "BLOCKED", reason: "OPENROUTER_API_KEY unset" };
          passed = false;
        } else {
          const started = Date.now();
          let finalAttempt = null;
          const candidates = process.env.LIVE_OPENROUTER_MODEL
            ? [process.env.LIVE_OPENROUTER_MODEL]
            : ["baidu/ernie-5.5-flash-preview:free", "openrouter/free"];
          for (const candidate of candidates) {
            const priceCheck = await verifyZeroPricedModel(candidate);
            if (!priceCheck.verified) {
              finalAttempt = {
                status: "BLOCKED",
                requestedModel: candidate,
                reason: priceCheck.reason,
              };
              break;
            }
            const oRes = await fetch("https://openrouter.ai/api/v1/chat/completions", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${openrouterKey}`,
                "HTTP-Referer": "http://localhost:3000",
                "X-Title": "ResAgent",
              },
              body: JSON.stringify({
                model: candidate,
                messages: [{ role: "user", content: "Explain HTTP caching in two concise sentences." }],
                max_tokens: 256,
                temperature: 0.2,
                reasoning: { max_tokens: 64 },
              }),
              signal: AbortSignal.timeout(25_000),
            });
            const data = await oRes.json().catch(() => null);
            const content = data?.choices?.[0]?.message?.content?.trim() || "";
            const ok = oRes.ok && content.length > 0;
            finalAttempt = {
              status: ok ? "PASS_LIVE" : "FAILED",
              httpStatus: oRes.status,
              requestedModel: candidate,
              modelUsed: data?.model || candidate,
              latencyMs: Date.now() - started,
              usage: data?.usage || null,
              cost: data?.usage?.cost ?? 0,
              excerpt: content.slice(0, 200),
              error: ok
                ? null
                : data?.error?.metadata?.raw ||
                  data?.error?.message ||
                  (oRes.ok ? "Empty text content (reasoning consumed max_tokens)" : `HTTP ${oRes.status}`),
            };
            if (ok) break;
          }
          report.openrouter = finalAttempt;
          if (!finalAttempt || finalAttempt.status !== "PASS_LIVE") passed = false;
        }
      }
    }

    report.overallStatus = passed ? "PASS_LIVE" : "FAILED";
    console.log(JSON.stringify(report, null, 2));
    if (!passed) process.exit(1);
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
