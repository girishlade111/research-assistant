import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import {
  getStartupRecoveryStatus,
  recoverStaleJobsOnStartup,
  setStartupRecoveryStatus,
} from "@/lib/engine/run/worker";
import { saveRunCheckpoint } from "@/lib/engine/run/checkpoints";
import type { ResearchRunRecord } from "@/lib/engine/types";

function makeRun(overrides: Partial<ResearchRunRecord>): ResearchRunRecord {
  const now = new Date().toISOString();
  return {
    id: "res_rec_1",
    sessionId: "sess_1",
    query: "Test recovery query",
    workflowMode: "research",
    mode: "deep",
    selectedModel: "auto",
    webSearchEnabled: false,
    state: "PLANNING",
    cancelRequested: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("Phase 0B: Startup Recovery & Lease Hygiene", () => {
  let repo: SqliteResearchRepository;

  beforeEach(() => {
    repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);
    setStartupRecoveryStatus({
      ok: true,
      executed: false,
      attempted: 0,
      resumed: 0,
      cancelled: 0,
      deferred: 0,
      failed: [],
      stuckRuns: 0,
      timestamp: new Date(0).toISOString(),
    });
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
  });

  it("recovers an interrupted run with expired lease and valid checkpoint", async () => {
    const expired = new Date(Date.now() - 60_000).toISOString();
    repo.createRun(
      makeRun({
        id: "res_expired_1",
        state: "PLANNING",
        workerId: "dead-worker",
        leaseExpiresAt: expired,
      })
    );
    saveRunCheckpoint(repo, "res_expired_1", "PLANNING", {
      round: 0,
      executedQueries: [],
      discoveredResults: [],
      crawledDocuments: [],
      evidence: [],
      claims: [],
      credibilities: [],
      verifications: [],
      contradictions: [],
      isDegradedSearch: false,
      searchProvider: "none",
      limitations: [],
    });

    const status = recoverStaleJobsOnStartup({}, repo);
    expect(status.ok).toBe(true);
    expect(status.attempted).toBe(1);
    expect(status.resumed).toBe(1);
    expect(status.failed).toHaveLength(0);

    // Wait briefly for in-process background task to finish
    await new Promise((r) => setTimeout(r, 120));
    const updated = repo.getRun("res_expired_1");
    expect(updated).not.toBeNull();
    expect(["COMPLETED", "PARTIAL"]).toContain(updated?.state);
  });

  it("records observable error status when recovery throws an unexpected exception", () => {
    const spy = vi.spyOn(repo, "listStaleRuns").mockImplementation(() => {
      throw new Error("SQLITE_CORRUPT: simulated database failure");
    });

    const status = recoverStaleJobsOnStartup({}, repo);
    expect(status.ok).toBe(false);
    expect(status.error).toContain("SQLITE_CORRUPT");
    expect(status.stuckRuns).toBe(-1);
    expect(getStartupRecoveryStatus().ok).toBe(false);
    spy.mockRestore();
  });

  it("marks runs with malformed checkpoint data as FAILED instead of silently dropping them", () => {
    repo.createRun(makeRun({ id: "res_corrupt_cp", state: "EXTRACTING" }));
    repo.saveCheckpoint({
      researchId: "res_corrupt_cp",
      state: "EXTRACTING",
      round: 1,
      payloadJson: "{invalid-json",
      updatedAt: new Date().toISOString(),
    });

    const status = recoverStaleJobsOnStartup({}, repo);
    expect(status.ok).toBe(false);
    expect(status.failed).toHaveLength(1);
    expect(status.failed[0].researchId).toBe("res_corrupt_cp");
    expect(status.failed[0].permanent).toBe(true);

    const run = repo.getRun("res_corrupt_cp");
    expect(run?.state).toBe("FAILED");
    expect(run?.errorCode).toBe("persistence_failure");
  });

  it("does not touch active leases or already terminal runs, and finalizes cancelRequested runs", () => {
    const future = new Date(Date.now() + 120_000).toISOString();
    repo.createRun(
      makeRun({
        id: "res_active_lease",
        state: "SEARCHING",
        workerId: "live-worker",
        leaseExpiresAt: future,
      })
    );
    repo.createRun(
      makeRun({
        id: "res_completed",
        state: "COMPLETED",
        completedAt: new Date().toISOString(),
      })
    );
    repo.createRun(
      makeRun({
        id: "res_cancel_pending",
        state: "SEARCHING",
        cancelRequested: true,
      })
    );

    const status = recoverStaleJobsOnStartup({}, repo);
    expect(status.ok).toBe(true);
    expect(status.attempted).toBe(1);
    expect(status.cancelled).toBe(1);
    expect(repo.getRun("res_active_lease")?.state).toBe("SEARCHING");
    expect(repo.getRun("res_completed")?.state).toBe("COMPLETED");
    expect(repo.getRun("res_cancel_pending")?.state).toBe("CANCELLED");
  });

  it("stops infinite retry loops after maximum startup recovery attempts", () => {
    repo.createRun(makeRun({ id: "res_loop_1", state: "SEARCHING" }));
    repo.appendEvent("res_loop_1", "warning", { kind: "startup_recovery", attempt: 1 });
    repo.appendEvent("res_loop_1", "warning", { kind: "startup_recovery", attempt: 2 });

    const status = recoverStaleJobsOnStartup({}, repo);
    expect(status.ok).toBe(false);
    expect(status.failed).toHaveLength(1);
    expect(status.failed[0].error).toMatch(/maximum startup recovery attempts/i);
    expect(repo.getRun("res_loop_1")?.state).toBe("FAILED");
  });
});
