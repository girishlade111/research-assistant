import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SqliteResearchRepository } from "@/lib/engine/run/store";
import {
  applySchemaMigrations,
  BASELINE_SCHEMA_SQL,
  LATEST_SCHEMA_VERSION,
  SCHEMA_MIGRATIONS,
} from "@/lib/engine/run/migrations";
import { restoreSqliteDatabaseFile } from "@/lib/engine/run/backup";
import { ResearchBudgetManager } from "@/lib/engine/budget/tracker";

describe("Phase 0L & 0M: SQLite Migrations, Backup/Restore, Archive Retention & Atomic Daily Budgets", () => {
  let tmpDir = "";

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-db-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("initializes an empty database to LATEST_SCHEMA_VERSION and handles repeated startups cleanly", () => {
    const dbPath = path.join(tmpDir, "fresh.db");
    const repo1 = new SqliteResearchRepository(dbPath);
    expect(repo1.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    expect(repo1.checkHealth().healthy).toBe(true);
    repo1.close();

    // Repeated startup is idempotent
    const repo2 = new SqliteResearchRepository(dbPath);
    expect(repo2.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    repo2.close();
  });

  it("upgrades an existing pre-migration database (user_version=0) without destroying existing rows", () => {
    const dbPath = path.join(tmpDir, "legacy.db");
    const rawDb = new DatabaseSync(dbPath);
    rawDb.exec(BASELINE_SCHEMA_SQL);
    rawDb
      .prepare(
        `INSERT INTO research_runs (
          id, session_id, query, workflow_mode, mode, selected_model,
          web_search_enabled, state, cancel_requested, created_at, updated_at
        ) VALUES ('res_legacy', 'sess_legacy', 'Legacy query', 'research', 'deep', 'auto', 1, 'COMPLETED', 0, '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z')`
      )
      .run();
    rawDb.close();

    const repo = new SqliteResearchRepository(dbPath);
    expect(repo.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    expect(repo.getRun("res_legacy")?.query).toBe("Legacy query");
    repo.close();
  });

  it("rolls back failed migrations atomically and refuses to boot on future schema versions", () => {
    const dbPath = path.join(tmpDir, "fail.db");
    const db = new DatabaseSync(dbPath);
    const failingMigrations = [
      ...SCHEMA_MIGRATIONS,
      {
        version: LATEST_SCHEMA_VERSION + 1,
        name: "broken_migration",
        up: (conn: DatabaseSync) => {
          conn.exec("CREATE TABLE temp_partial (id TEXT PRIMARY KEY);");
          throw new Error("Simulated mid-migration failure");
        },
      },
    ];

    try {
      expect(() => applySchemaMigrations(db, failingMigrations)).toThrow(
        new RegExp(`Migration v${LATEST_SCHEMA_VERSION + 1}`, "i")
      );
      // Version remains at LATEST_SCHEMA_VERSION and partial table was rolled back
      const ver = db.prepare("PRAGMA user_version").get() as { user_version: number };
      expect(ver.user_version).toBe(LATEST_SCHEMA_VERSION);
      const partial = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='temp_partial'")
        .get();
      expect(partial).toBeUndefined();

      // Simulate future schema version > known max
      db.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 5}`);
      expect(() => applySchemaMigrations(db, SCHEMA_MIGRATIONS)).toThrow(/newer than supported/i);
    } finally {
      db.close();
    }
  });

  it("performs WAL-safe backup, verifies integrity, and restores synthetic database without data loss", () => {
    const livePath = path.join(tmpDir, "live.db");
    const backupPath = path.join(tmpDir, "backup.db");
    const repo = new SqliteResearchRepository(livePath);

    const now = new Date().toISOString();
    repo.createRun({
      id: "res_bak_1",
      sessionId: "sess_bak",
      query: "Backup verification query",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "COMPLETED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    });

    const backupInfo = repo.createBackup(backupPath);
    expect(backupInfo.integrityOk).toBe(true);
    expect(backupInfo.bytes).toBeGreaterThan(0);
    repo.close();

    // Corrupt live DB
    fs.writeFileSync(livePath, "CORRUPTED_BINARY_CONTENT", "utf8");

    // Restore from verified backup
    const restored = restoreSqliteDatabaseFile(backupPath, livePath);
    expect(restored.bytes).toBeGreaterThan(0);

    const reopened = new SqliteResearchRepository(livePath);
    expect(reopened.getRun("res_bak_1")?.query).toBe("Backup verification query");
    reopened.close();
  });

  it("archives expired terminal runs to JSON before deletion and honors retentionDays=0", () => {
    const dbPath = path.join(tmpDir, "archive-test.db");
    const repo = new SqliteResearchRepository(dbPath);
    const oldIso = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000).toISOString();

    repo.createRun({
      id: "res_old_1",
      sessionId: "sess_1",
      query: "Old archived run",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "COMPLETED",
      cancelRequested: false,
      createdAt: oldIso,
      updatedAt: oldIso,
      completedAt: oldIso,
    });

    expect(repo.purgeExpiredRuns(0)).toBe(0);
    expect(repo.getRun("res_old_1")).not.toBeNull();

    expect(repo.purgeExpiredRuns(30)).toBe(1);
    expect(repo.getRun("res_old_1")).toBeNull();

    const archiveFile = path.join(tmpDir, "archive", "res_old_1.json");
    expect(fs.existsSync(archiveFile)).toBe(true);
    const archived = JSON.parse(fs.readFileSync(archiveFile, "utf8")) as { run: { id: string } };
    expect(archived.run.id).toBe("res_old_1");
    repo.close();
  });

  it("enforces atomic daily usage caps across parallel managers without check-then-act overflow", async () => {
    const dbPath = path.join(tmpDir, "atomic-cap.db");
    const prevLlmCap = process.env.RESEARCH_DAILY_LLM_CALL_CAP;
    const prevCrawlCap = process.env.RESEARCH_DAILY_CRAWL_CAP;
    process.env.RESEARCH_DAILY_LLM_CALL_CAP = "5";
    process.env.RESEARCH_DAILY_CRAWL_CAP = "3";

    const repo = new SqliteResearchRepository(dbPath);
    try {
      const managers = Array.from({ length: 10 }, () =>
        new ResearchBudgetManager("pro", { dailyCapChecker: repo })
      );

      const results = await Promise.all(
        managers.map(async (m) => m.tryReserveAiCall({ forSynthesis: false }).allowed)
      );
      const granted = results.filter(Boolean).length;
      expect(granted).toBe(5);

      const today = new Date().toISOString().slice(0, 10);
      expect(repo.getDailyUsage(today).llmCalls).toBe(5);

      // Crawls also atomically capped at 3
      const crawlResults = managers.map((m) => m.tryReserveCrawlAttempt());
      expect(crawlResults.filter(Boolean).length).toBe(3);
      expect(repo.getDailyUsage(today).crawlAttempts).toBe(3);

      // Negative increment cannot decrement counter below zero
      repo.incrementDailyUsage(today, -100, -50);
      expect(repo.getDailyUsage(today).llmCalls).toBe(5);
    } finally {
      repo.close();
      if (prevLlmCap !== undefined) process.env.RESEARCH_DAILY_LLM_CALL_CAP = prevLlmCap;
      else delete process.env.RESEARCH_DAILY_LLM_CALL_CAP;
      if (prevCrawlCap !== undefined) process.env.RESEARCH_DAILY_CRAWL_CAP = prevCrawlCap;
      else delete process.env.RESEARCH_DAILY_CRAWL_CAP;
    }
  });
});
