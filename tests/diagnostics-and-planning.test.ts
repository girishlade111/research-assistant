import { spawnSync } from "node:child_process";
import { describe, it, expect } from "vitest";
import { detectPlanningTransition } from "@/lib/engine/planning-workflow";

describe("Phase 0.5: Strict Diagnostics CLI, Opt-in Live Gate & Planning Workflow", () => {
  it("supports informational mode (exit 0) and fails closed under --strict when research infra is down", () => {
    const infoRun = spawnSync(process.execPath, ["scripts/diagnose.mjs"], {
      encoding: "utf8",
      env: {
        ...process.env,
        SEARXNG_URL: "http://127.0.0.1:59991",
        CRAWL4AI_URL: "http://127.0.0.1:59992",
        RESEARCH_EGRESS_PROXY_URL: "http://127.0.0.1:59993",
      },
    });
    expect(infoRun.status).toBe(0);
    const parsed = JSON.parse(infoRun.stdout);
    expect(parsed.dependencies.searxng).toBe("UNAVAILABLE");
    expect(parsed.dependencies.crawl4ai).toBe("UNAVAILABLE");
    expect(parsed.capabilities.deepResearch).toBe(false);

    const strictResearch = spawnSync(
      process.execPath,
      ["scripts/diagnose.mjs", "--strict", "--capability=research"],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          SEARXNG_URL: "http://127.0.0.1:59991",
          CRAWL4AI_URL: "http://127.0.0.1:59992",
          RESEARCH_EGRESS_PROXY_URL: "http://127.0.0.1:59993",
        },
      }
    );
    expect(strictResearch.status).toBe(1);
    expect(strictResearch.stderr).toMatch(/FAILED for capability 'research'/);
  });

  it("keeps live-integration harness disabled by default unless LIVE_TEST_AUTHORIZED=true", () => {
    const blocked = spawnSync(process.execPath, ["scripts/live-integration.mjs"], {
      encoding: "utf8",
      env: { ...process.env, LIVE_TEST_AUTHORIZED: "false" },
    });
    expect(blocked.status).toBe(2);
    const out = JSON.parse(blocked.stdout);
    expect(out.status).toBe("BLOCKED");
  });

  it("distinguishes planning continuation vs begin_research handoff deterministically", async () => {
    const stay = await detectPlanningTransition(
      "Can we narrow the scope and add two more subtopics?",
      {},
      []
    );
    expect(stay.shouldBeginResearch).toBe(false);

    const start = await detectPlanningTransition("go ahead", {}, []);
    expect(start.shouldBeginResearch).toBe(true);
  });
});
