import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function escapeSqliteString(value) {
  return value.replace(/'/g, "''");
}

function main() {
  const backupPath = process.argv[2];
  const targetPath = path.resolve(
    process.argv[3] || process.env.RESEARCH_DATABASE_PATH || "./data/resagent.db"
  );
  if (!backupPath) {
    console.error("Usage: node scripts/restore.mjs <backup-file> [target-db-path]");
    process.exit(1);
  }
  const resolvedBackup = path.resolve(backupPath);
  if (!fs.existsSync(resolvedBackup)) {
    console.error(`Backup file not found: ${resolvedBackup}`);
    process.exit(1);
  }

  const verifyDb = new DatabaseSync(resolvedBackup, { readOnly: true });
  try {
    const check = verifyDb.prepare("PRAGMA integrity_check").get();
    if (String(check?.integrity_check || "").toLowerCase() !== "ok") {
      throw new Error(`Backup integrity check failed: ${check?.integrity_check}`);
    }
  } finally {
    verifyDb.close();
  }

  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tempTarget = `${targetPath}.restore-${Date.now()}.tmp`;
  if (fs.existsSync(tempTarget)) fs.unlinkSync(tempTarget);

  const src = new DatabaseSync(resolvedBackup, { readOnly: true });
  try {
    src.exec(`VACUUM INTO '${escapeSqliteString(tempTarget)}'`);
  } finally {
    src.close();
  }

  for (const suffix of ["-wal", "-shm"]) {
    const sidecar = `${targetPath}${suffix}`;
    if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
  }
  fs.renameSync(tempTarget, targetPath);

  console.log(
    JSON.stringify({ ok: true, restoredFrom: resolvedBackup, targetPath }, null, 2)
  );
}

main();
