import type { DatabaseSync } from "node:sqlite";
import { ResearchError } from "../errors";
import { logError, logInfo } from "../logger";

export interface SchemaMigration {
  version: number;
  name: string;
  up: (db: DatabaseSync) => void;
}

export const BASELINE_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS research_runs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  idempotency_key TEXT,
  query TEXT NOT NULL,
  workflow_mode TEXT NOT NULL,
  mode TEXT NOT NULL,
  selected_model TEXT NOT NULL,
  web_search_enabled INTEGER NOT NULL,
  state TEXT NOT NULL,
  worker_id TEXT,
  lease_expires_at TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  partial_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_runs_session_idemp
  ON research_runs(session_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_runs_session_created ON research_runs(session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_runs_state ON research_runs(state);

CREATE TABLE IF NOT EXISTS research_plans (
  research_id TEXT PRIMARY KEY REFERENCES research_runs(id) ON DELETE CASCADE,
  plan_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS research_questions (
  id TEXT NOT NULL,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  priority INTEGER NOT NULL,
  required INTEGER NOT NULL,
  PRIMARY KEY (research_id, id)
);

CREATE TABLE IF NOT EXISTS search_queries (
  id TEXT NOT NULL,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  query_text TEXT NOT NULL,
  strategy TEXT NOT NULL,
  round INTEGER NOT NULL,
  provider TEXT NOT NULL,
  result_count INTEGER NOT NULL,
  executed_at TEXT NOT NULL,
  PRIMARY KEY (research_id, id)
);

CREATE TABLE IF NOT EXISTS search_results (
  id TEXT NOT NULL,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  query_id TEXT,
  canonical_url TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  snippet TEXT NOT NULL,
  domain TEXT NOT NULL,
  engines_json TEXT NOT NULL,
  rank INTEGER NOT NULL,
  relevance_score REAL,
  discovered_at TEXT NOT NULL,
  PRIMARY KEY (research_id, canonical_url)
);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT NOT NULL,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  citation_key TEXT,
  url TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  title TEXT NOT NULL,
  domain TEXT NOT NULL,
  snippet TEXT NOT NULL,
  source_type TEXT,
  crawl_status TEXT,
  credibility_label TEXT,
  credibility_reasons_json TEXT,
  published_at TEXT,
  fetched_at TEXT,
  author TEXT,
  evidence_count INTEGER DEFAULT 0,
  PRIMARY KEY (research_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sources_canonical ON sources(research_id, canonical_url);

CREATE TABLE IF NOT EXISTS crawled_documents (
  id TEXT PRIMARY KEY,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  final_url TEXT NOT NULL,
  title TEXT NOT NULL,
  domain TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  doc_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_docs_research ON crawled_documents(research_id);

CREATE TABLE IF NOT EXISTS evidence (
  id TEXT PRIMARY KEY,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  source_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  claim_text TEXT NOT NULL,
  exact_quote TEXT NOT NULL,
  source_content_hash TEXT NOT NULL,
  quote_verified INTEGER NOT NULL,
  origin_kind TEXT NOT NULL,
  evidence_json TEXT NOT NULL,
  extracted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_evidence_research ON evidence(research_id);

CREATE TABLE IF NOT EXISTS claims (
  id TEXT PRIMARY KEY,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL,
  claim_text TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  contested INTEGER NOT NULL,
  claim_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_claims_research ON claims(research_id);

CREATE TABLE IF NOT EXISTS claim_evidence (
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL,
  evidence_id TEXT NOT NULL,
  relation TEXT NOT NULL,
  PRIMARY KEY (research_id, claim_id, evidence_id, relation)
);

CREATE TABLE IF NOT EXISTS verification_results (
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  claim_id TEXT NOT NULL,
  verdict TEXT NOT NULL,
  explanation TEXT NOT NULL,
  result_json TEXT NOT NULL,
  PRIMARY KEY (research_id, claim_id)
);

CREATE TABLE IF NOT EXISTS contradictions (
  id TEXT PRIMARY KEY,
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  resolved INTEGER NOT NULL,
  contradiction_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS research_events (
  research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  PRIMARY KEY (research_id, seq)
);

CREATE TABLE IF NOT EXISTS research_checkpoints (
  research_id TEXT PRIMARY KEY REFERENCES research_runs(id) ON DELETE CASCADE,
  state TEXT NOT NULL,
  round INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS research_reports (
  research_id TEXT PRIMARY KEY REFERENCES research_runs(id) ON DELETE CASCADE,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS budget_usage (
  research_id TEXT PRIMARY KEY REFERENCES research_runs(id) ON DELETE CASCADE,
  usage_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_usage (
  date_key TEXT PRIMARY KEY,
  llm_calls INTEGER NOT NULL DEFAULT 0,
  crawl_attempts INTEGER NOT NULL DEFAULT 0
);
`;

export const SCHEMA_MIGRATIONS: SchemaMigration[] = [
  {
    version: 1,
    name: "baseline_research_schema",
    up: (db) => {
      db.exec(BASELINE_SCHEMA_SQL);
    },
  },
  {
    version: 2,
    name: "persistent_rate_limits",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS rate_limits (
          key TEXT PRIMARY KEY,
          window_start INTEGER NOT NULL,
          count INTEGER NOT NULL,
          lockout_until INTEGER NOT NULL DEFAULT 0
        );
      `);
    },
  },
];

export const LATEST_SCHEMA_VERSION =
  SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1].version;

export function getDbUserVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  return Number(row?.user_version ?? 0);
}

export function applySchemaMigrations(
  db: DatabaseSync,
  migrations: SchemaMigration[] = SCHEMA_MIGRATIONS
): {
  previousVersion: number;
  currentVersion: number;
  appliedVersions: number[];
} {
  const ordered = [...migrations].sort((a, b) => a.version - b.version);
  const maxKnownVersion = ordered.length > 0 ? ordered[ordered.length - 1].version : 0;
  const currentVersion = getDbUserVersion(db);

  if (currentVersion > maxKnownVersion) {
    throw new ResearchError(
      `Database schema version ${currentVersion} is newer than supported version ${maxKnownVersion}; refusing to start.`,
      "persistence_failure",
      { retryable: false }
    );
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedVersions: number[] = [];

  for (const migration of ordered) {
    if (migration.version <= currentVersion) continue;

    db.exec("BEGIN IMMEDIATE");
    try {
      migration.up(db);
      db.exec(`PRAGMA user_version = ${Math.trunc(migration.version)}`);
      db.prepare(
        "INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)"
      ).run(migration.version, migration.name, new Date().toISOString());
      db.exec("COMMIT");
      appliedVersions.push(migration.version);
      logInfo("Applied SQLite schema migration", {
        version: migration.version,
        name: migration.name,
      });
    } catch (err) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // ignore rollback error
      }
      const msg = err instanceof Error ? err.message : String(err);
      logError("SQLite schema migration failed", {
        version: migration.version,
        name: migration.name,
        error: msg,
      });
      throw new ResearchError(
        `Migration v${migration.version} (${migration.name}) failed: ${msg}`,
        "persistence_failure",
        { retryable: false }
      );
    }
  }

  return {
    previousVersion: currentVersion,
    currentVersion: getDbUserVersion(db),
    appliedVersions,
  };
}
