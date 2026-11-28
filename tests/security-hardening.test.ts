import http from "node:http";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { egressFetch } from "@/lib/engine/fetch/url-security";
import { requireAuthorizedRun } from "@/lib/engine/api/validation";
import { POST as postAuthSession, DELETE as deleteAuthSession } from "@/app/api/auth/session/route";
import { GET as getHealth } from "@/app/api/health/route";
import { resetRateLimitBucketsForTest } from "@/lib/engine/security/access";

describe("Security Hardening: Session Isolation, Operator Auth & Egress Proxy", () => {
  let repo: SqliteResearchRepository;

  beforeEach(() => {
    resetRateLimitBucketsForTest();
    repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
  });

  it("prevents cross-session access to private research jobs", () => {
    const now = new Date().toISOString();
    repo.createRun({
      id: "res_private_1",
      sessionId: "dev_owner_session_aaa",
      query: "Private query",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "COMPLETED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    });

    const otherReq = new Request("http://localhost:3000/api/research/res_private_1", {
      headers: { host: "localhost:3000" },
    });

    expect(() => requireAuthorizedRun(otherReq, "res_private_1")).toThrow(/Access denied/i);
  });

  it("authenticates operator via POST /api/auth/session with HttpOnly cookie and fails on bad secret", async () => {
    const prevSecret = process.env.RESEARCH_ACCESS_SECRET;
    try {
      process.env.RESEARCH_ACCESS_SECRET = "super-secret-operator-key-123";

      const badRes = await postAuthSession(
        new Request("http://localhost:3000/api/auth/session", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ secret: "wrong-secret" }),
        })
      );
      expect(badRes.status).toBe(401);

      const okRes = await postAuthSession(
        new Request("http://localhost:3000/api/auth/session", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            host: "localhost:3000",
            origin: "http://localhost:3000",
          },
          body: JSON.stringify({ secret: "super-secret-operator-key-123" }),
        })
      );
      expect(okRes.status).toBe(200);
      const cookie = okRes.headers.get("set-cookie") ?? "";
      expect(cookie).toContain("resagent_session=");
      expect(cookie).toContain("HttpOnly");

      const logoutRes = await deleteAuthSession(
        new Request("http://localhost:3000/api/auth/session", {
          method: "DELETE",
          headers: { host: "localhost:3000", origin: "http://localhost:3000" },
        })
      );
      expect(logoutRes.status).toBe(200);
      expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0");
    } finally {
      if (prevSecret !== undefined) process.env.RESEARCH_ACCESS_SECRET = prevSecret;
      else delete process.env.RESEARCH_ACCESS_SECRET;
    }
  });

  it("routes non-browser outbound HTTP fetches through configured egress proxy", async () => {
    const prevReq = process.env.RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY;
    const prevProxy = process.env.RESEARCH_EGRESS_PROXY_URL;
    let proxyHitCount = 0;

    // Spin up a local mock HTTP proxy server to prove egressFetch routes through it
    const proxyServer = http.createServer((req, res) => {
      proxyHitCount += 1;
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(`Proxied ${req.url}`);
    });

    await new Promise<void>((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    const address = proxyServer.address() as { port: number };

    try {
      process.env.RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY = "true";
      process.env.RESEARCH_EGRESS_PROXY_URL = `http://127.0.0.1:${address.port}`;

      const res = await egressFetch("http://example.org/robots.txt", {
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toContain("Proxied http://example.org/robots.txt");
      expect(proxyHitCount).toBe(1);
    } finally {
      proxyServer.close();
      if (prevReq !== undefined) process.env.RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY = prevReq;
      else delete process.env.RESEARCH_CRAWL_REQUIRE_EGRESS_PROXY;
      if (prevProxy !== undefined) process.env.RESEARCH_EGRESS_PROXY_URL = prevProxy;
      else delete process.env.RESEARCH_EGRESS_PROXY_URL;
    }
  });

  it("does not leak filesystem database paths in GET /api/health", async () => {
    const res = await getHealth();
    const json = await res.json();
    expect(json.database).toEqual({ healthy: true });
    expect(JSON.stringify(json)).not.toContain("resagent.db");
  });
});
