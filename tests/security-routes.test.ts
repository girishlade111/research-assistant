import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { proxy } from "@/proxy";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { resetRateLimitBucketsForTest, enforceRateLimit } from "@/lib/engine/security/access";
import { POST as postResearch } from "@/app/api/research/route";
import { GET as getHistory } from "@/app/api/research/history/route";
import { GET as getRunById } from "@/app/api/research/[id]/route";
import { POST as cancelRun } from "@/app/api/research/[id]/cancel/route";
import { POST as resumeRun } from "@/app/api/research/[id]/resume/route";
import { GET as getReport } from "@/app/api/research/[id]/report/route";
import { GET as getSources } from "@/app/api/research/[id]/sources/route";
import { GET as getStream } from "@/app/api/research/[id]/stream/route";

function listApiRouteFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listApiRouteFiles(full));
    } else if (entry.name === "route.ts") {
      out.push(full.replace(/\\/g, "/"));
    }
  }
  return out;
}

describe("Phase 0N: Route Enumeration, Proxy Default-Deny, CSRF & Persistent Rate Limiting", () => {
  let repo: SqliteResearchRepository;
  const envBackup: Record<string, string | undefined> = {};

  beforeEach(() => {
    resetRateLimitBucketsForTest();
    repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);
    for (const k of ["NODE_ENV", "RESEARCH_ACCESS_SECRET", "RESEARCH_DEV_ALLOW_UNAUTHENTICATED"]) {
      envBackup[k] = process.env[k];
    }
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.RESEARCH_ACCESS_SECRET = "security-test-operator-secret-123";
    process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED = "false";
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
    for (const [k, v] of Object.entries(envBackup)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  });

  it("enumerates all API route files and verifies explicit classification and auth guards", () => {
    const apiRoot = path.resolve(process.cwd(), "app/api");
    const routes = listApiRouteFiles(apiRoot);
    expect(routes.length).toBeGreaterThanOrEqual(10);

    const publicRoutes = new Set([
      "app/api/health/route.ts",
      "app/api/auth/session/route.ts",
    ]);

    for (const absPath of routes) {
      const rel = path.relative(process.cwd(), absPath).replace(/\\/g, "/");
      const source = fs.readFileSync(absPath, "utf8");
      if (publicRoutes.has(rel)) continue;

      const hasAuthGuard =
        source.includes("authenticateRequest") || source.includes("requireAuthorizedRun");
      expect(hasAuthGuard, `Route ${rel} must enforce per-route authentication`).toBe(true);
    }
  });

  it("enforces default-deny and cross-origin rejection in Next.js 16 proxy.ts", () => {
    const unauthReq = new NextRequest("https://app.example.com/api/research/history");
    const unauthRes = proxy(unauthReq);
    expect(unauthRes.status).toBe(401);

    const healthReq = new NextRequest("https://app.example.com/api/health");
    expect(proxy(healthReq).status).toBe(200);

    const crossOriginPost = new NextRequest("https://app.example.com/api/research", {
      method: "POST",
      headers: {
        host: "app.example.com",
        origin: "https://evil.example.net",
        authorization: "Bearer security-test-operator-secret-123",
      },
    });
    expect(proxy(crossOriginPost).status).toBe(403);

    const secFetchCrossSite = new NextRequest("https://app.example.com/api/auth/session", {
      method: "POST",
      headers: {
        host: "app.example.com",
        "sec-fetch-site": "cross-site",
      },
    });
    expect(proxy(secFetchCrossSite).status).toBe(403);
  });

  it("rejects missing and invalid credentials across all protected research routes and enforces cross-origin checks", async () => {
    const missingAuthHeaders = { host: "app.example.com" };
    const invalidAuthHeaders = {
      host: "app.example.com",
      authorization: "Bearer wrong-secret",
    };

    const protectedGets = [
      () => getHistory(new Request("https://app.example.com/api/research/history", { headers: missingAuthHeaders })),
      () => getRunById(new Request("https://app.example.com/api/research/res_1", { headers: missingAuthHeaders }), { params: Promise.resolve({ id: "res_1" }) }),
      () => getReport(new Request("https://app.example.com/api/research/res_1/report", { headers: missingAuthHeaders }), { params: Promise.resolve({ id: "res_1" }) }),
      () => getSources(new Request("https://app.example.com/api/research/res_1/sources", { headers: missingAuthHeaders }), { params: Promise.resolve({ id: "res_1" }) }),
      () => getStream(new Request("https://app.example.com/api/research/res_1/stream", { headers: missingAuthHeaders }), { params: Promise.resolve({ id: "res_1" }) }),
    ];

    for (const call of protectedGets) {
      const res = await call();
      expect(res.status).toBe(401);
    }

    const badTokenRes = await getHistory(
      new Request("https://app.example.com/api/research/history", {
        headers: invalidAuthHeaders,
      })
    );
    expect(badTokenRes.status).toBe(401);

    const crossOriginCancel = await cancelRun(
      new Request("https://app.example.com/api/research/res_1/cancel", {
        method: "POST",
        headers: {
          host: "app.example.com",
          origin: "https://evil.example",
          authorization: "Bearer security-test-operator-secret-123",
        },
      }),
      { params: Promise.resolve({ id: "res_1" }) }
    );
    expect(crossOriginCancel.status).toBe(403);

    const crossOriginResume = await resumeRun(
      new Request("https://app.example.com/api/research/res_1/resume", {
        method: "POST",
        headers: {
          host: "app.example.com",
          "sec-fetch-site": "cross-site",
          authorization: "Bearer security-test-operator-secret-123",
        },
      }),
      { params: Promise.resolve({ id: "res_1" }) }
    );
    expect(crossOriginResume.status).toBe(403);

    const validHistory = await getHistory(
      new Request("https://app.example.com/api/research/history", {
        headers: {
          host: "app.example.com",
          authorization: "Bearer security-test-operator-secret-123",
        },
      })
    );
    expect(validHistory.status).toBe(200);

    const crossOriginResearch = await postResearch(
      new Request("https://app.example.com/api/research", {
        method: "POST",
        headers: {
          host: "app.example.com",
          origin: "https://attacker.example",
          authorization: "Bearer security-test-operator-secret-123",
        },
        body: JSON.stringify({ query: "test" }),
      })
    );
    expect(crossOriginResearch.status).toBe(403);
  });

  it("persists rate limit counters in SQLite across repository reloads and enforces auth lockout", async () => {
    const fsModule = await import("node:fs");
    const osModule = await import("node:os");
    const tmpDir = fsModule.mkdtempSync(path.join(osModule.tmpdir(), "resagent-rl-"));
    const dbPath = path.join(tmpDir, "rl.db");

    try {
      const repo1 = new SqliteResearchRepository(dbPath);
      setResearchRepositoryForTest(repo1);
      const req = new Request("https://app.example.com/api/auth/session", {
        headers: { "x-forwarded-for": "198.51.100.7" },
      });
      for (let i = 0; i < 10; i++) {
        enforceRateLimit(req, "auth_login");
      }
      expect(() => enforceRateLimit(req, "auth_login")).toThrow(/Rate limit/i);
      repo1.close();

      // Simulate process restart with new repository instance pointing at same DB
      const repo2 = new SqliteResearchRepository(dbPath);
      setResearchRepositoryForTest(repo2);
      expect(() => enforceRateLimit(req, "auth_login")).toThrow(/Rate limit/i);

      // Spoofing X-Forwarded-For without RESEARCH_TRUST_PROXY_HEADERS must not bypass lockout
      const spoofedReq = new Request("https://app.example.com/api/auth/session", {
        headers: { "x-forwarded-for": "203.0.113.99" },
      });
      expect(() => enforceRateLimit(spoofedReq, "auth_login")).toThrow(/Rate limit/i);
      repo2.close();
    } finally {
      setResearchRepositoryForTest(null);
      fsModule.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("redacts sensitive query, quote, and nested secret keys below debug level", async () => {
    const { redactObject } = await import("@/lib/engine/logger");
    const sample = {
      query: "confidential merger target",
      nested: {
        exactQuote: "verbatim sensitive text",
        snippet: "private snippet",
        apiCredential: "secret-abc",
      },
    };
    const infoView = redactObject(sample, 0, "info") as Record<string, unknown>;
    expect(String(infoView.query)).toMatch(/REDACTED_CONTENT/);
    const nested = infoView.nested as Record<string, unknown>;
    expect(String(nested.exactQuote)).toMatch(/REDACTED_CONTENT/);
    expect(String(nested.snippet)).toMatch(/REDACTED_CONTENT/);
    expect(nested.apiCredential).toBe("[REDACTED]");
  });

  it("supports safe cursor pagination and rejects malformed cursors on GET /api/research/history", async () => {
    const repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);
    const prevSecret = process.env.RESEARCH_ACCESS_SECRET;
    process.env.RESEARCH_ACCESS_SECRET = "test-secret-for-history-pagination";

    try {
      const { authenticateRequest } = await import("@/lib/engine/security/access");
      const { GET } = await import("@/app/api/research/history/route");
      const secret = process.env.RESEARCH_ACCESS_SECRET!;
      const authHeaders = {
        host: "app.example.com",
        authorization: `Bearer ${secret}`,
      };
      const ctx = authenticateRequest(
        new Request("https://app.example.com/api/research/history", { headers: authHeaders })
      );

      for (let i = 1; i <= 3; i++) {
        repo.createRun({
          id: `run_${i}`,
          sessionId: ctx.sessionId,
          query: `Query ${i}`,
          workflowMode: "research",
          mode: "deep",
          selectedModel: "auto",
          webSearchEnabled: true,
          state: "COMPLETED",
          cancelRequested: false,
          createdAt: `2026-11-29T0${i}:00:00.000Z`,
          updatedAt: `2026-11-29T0${i}:00:00.000Z`,
        });
      }

      const page1Res = await GET(
        new Request("https://app.example.com/api/research/history?limit=2", {
          headers: authHeaders,
        })
      );
      expect(page1Res.status).toBe(200);
      const page1 = (await page1Res.json()) as {
        runs: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(page1.runs.map((r) => r.id)).toEqual(["run_3", "run_2"]);
      expect(page1.nextCursor).toBeTruthy();

      const page2Res = await GET(
        new Request(
          `https://app.example.com/api/research/history?limit=2&cursor=${encodeURIComponent(page1.nextCursor!)}`,
          { headers: authHeaders }
        )
      );
      expect(page2Res.status).toBe(200);
      const page2 = (await page2Res.json()) as {
        runs: Array<{ id: string }>;
        nextCursor: string | null;
      };
      expect(page2.runs.map((r) => r.id)).toEqual(["run_1"]);
      expect(page2.nextCursor).toBeNull();

      const badCursorRes = await GET(
        new Request("https://app.example.com/api/research/history?cursor=not-valid-base64!", {
          headers: authHeaders,
        })
      );
      expect(badCursorRes.status).toBe(400);
    } finally {
      setResearchRepositoryForTest(null);
      repo.close();
      if (prevSecret === undefined) delete process.env.RESEARCH_ACCESS_SECRET;
      else process.env.RESEARCH_ACCESS_SECRET = prevSecret;
    }
  });
});
