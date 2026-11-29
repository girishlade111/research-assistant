import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

function escapeSqliteString(value) {
  return value.replace(/'/g, "''");
}

function main() {
  const sourcePath = path.resolve(
    process.argv[2] || process.env.RESEARCH_DATABASE_PATH || "./data/resagent.db"
  );
  if (!fs.existsSync(sourcePath)) {
    console.error(`Source database not found: ${sourcePath}`);
    process.exit(1);
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const destPath = path.resolve(
    process.argv[3] ||
      path.join(path.dirname(sourcePath), "backups", `resagent-${stamp}.db`)
  );
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (fs.existsSync(destPath)) fs.unlinkSync(destPath);

  const db = new DatabaseSync(sourcePath, { timeout: 5000 });
  try {
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.exec(`VACUUM INTO '${escapeSqliteString(destPath)}'`);
  } finally {
    db.close();
  }

  const verifyDb = new DatabaseSync(destPath, { readOnly: true });
  try {
    const check = verifyDb.prepare("PRAGMA integrity_check").get();
    if (String(check?.integrity_check || "").toLowerCase() !== "ok") {
      throw new Error(`Backup integrity check failed: ${check?.integrity_check}`);
    }
  } finally {
    verifyDb.close();
  }

  const size = fs.statSync(destPath).size;
  console.log(JSON.stringify({ ok: true, backupPath: destPath, bytes: size }, null, 2));
}

main();
