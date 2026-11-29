import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { ResearchError } from "../errors";

function escapeSqliteString(value: string): string {
  return value.replace(/'/g, "''");
}

export function verifySqliteIntegrity(dbPath: string): { ok: boolean; result: string } {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const row = db.prepare("PRAGMA integrity_check").get() as Record<string, unknown> | undefined;
    const msg = String(row?.integrity_check ?? "unknown");
    return { ok: msg.toLowerCase() === "ok", result: msg };
  } finally {
    db.close();
  }
}

/**
 * Performs a WAL-safe online SQLite backup using wal_checkpoint + VACUUM INTO
 * and verifies integrity on the resulting snapshot.
 */
export function backupSqliteDatabaseFile(
  sourceDb: DatabaseSync,
  destinationPath: string
): { destinationPath: string; bytes: number; integrityOk: boolean } {
  const resolvedDest = path.resolve(/*turbopackIgnore: true*/ destinationPath);
  fs.mkdirSync(path.dirname(/*turbopackIgnore: true*/ resolvedDest), { recursive: true });
  if (fs.existsSync(/*turbopackIgnore: true*/ resolvedDest)) {
    fs.unlinkSync(/*turbopackIgnore: true*/ resolvedDest);
  }

  sourceDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  sourceDb.exec(`VACUUM INTO '${escapeSqliteString(resolvedDest)}'`);

  const integrity = verifySqliteIntegrity(resolvedDest);
  if (!integrity.ok) {
    throw new ResearchError(
      `Backup integrity verification failed: ${integrity.result}`,
      "persistence_failure",
      { retryable: false }
    );
  }

  const stat = fs.statSync(/*turbopackIgnore: true*/ resolvedDest);
  return {
    destinationPath: resolvedDest,
    bytes: stat.size,
    integrityOk: true,
  };
}

/**
 * Verifies a backup snapshot before restoring it over a target SQLite file
 * via an atomic staging file and WAL/SHM cleanup.
 */
export function restoreSqliteDatabaseFile(
  backupPath: string,
  targetPath: string
): { targetPath: string; bytes: number } {
  const resolvedBackup = path.resolve(/*turbopackIgnore: true*/ backupPath);
  const resolvedTarget = path.resolve(/*turbopackIgnore: true*/ targetPath);

  if (!fs.existsSync(/*turbopackIgnore: true*/ resolvedBackup)) {
    throw new ResearchError(`Backup file not found: ${resolvedBackup}`, "invalid_request", {
      retryable: false,
    });
  }

  const integrity = verifySqliteIntegrity(resolvedBackup);
  if (!integrity.ok) {
    throw new ResearchError(
      `Backup file failed integrity check (${integrity.result}); aborting restore.`,
      "persistence_failure",
      { retryable: false }
    );
  }

  fs.mkdirSync(path.dirname(/*turbopackIgnore: true*/ resolvedTarget), { recursive: true });
  const tempDest = `${resolvedTarget}.restore-${Date.now()}.tmp`;
  if (fs.existsSync(/*turbopackIgnore: true*/ tempDest)) fs.unlinkSync(/*turbopackIgnore: true*/ tempDest);

  const src = new DatabaseSync(resolvedBackup, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${escapeSqliteString(tempDest)}'`);
  } finally {
    src.close();
  }

  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${resolvedTarget}${suffix}`;
    if (fs.existsSync(/*turbopackIgnore: true*/ sidecar)) {
      fs.unlinkSync(/*turbopackIgnore: true*/ sidecar);
    }
  }

  fs.renameSync(/*turbopackIgnore: true*/ tempDest, /*turbopackIgnore: true*/ resolvedTarget);
  const stat = fs.statSync(/*turbopackIgnore: true*/ resolvedTarget);
  return {
    targetPath: resolvedTarget,
    bytes: stat.size,
  };
}
