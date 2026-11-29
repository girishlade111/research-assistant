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
  {
    version: 3,
    name: "phase1_conversations_and_settings",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS conversations (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          title TEXT NOT NULL,
          workflow_mode TEXT NOT NULL DEFAULT 'chat',
          search_mode TEXT NOT NULL DEFAULT 'pro',
          selected_model TEXT NOT NULL DEFAULT 'auto',
          archived INTEGER NOT NULL DEFAULT 0,
          legacy_ref TEXT,
          last_message_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_conversations_owner_sort
          ON conversations(owner_scope, archived, COALESCE(last_message_at, created_at) DESC, id DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_conversations_owner_legacy
          ON conversations(owner_scope, legacy_ref)
          WHERE legacy_ref IS NOT NULL;

        CREATE TABLE IF NOT EXISTS conversation_messages (
          id TEXT PRIMARY KEY,
          conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          seq INTEGER NOT NULL,
          role TEXT NOT NULL,
          content TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL,
          workflow_mode TEXT,
          model TEXT,
          provider TEXT,
          research_id TEXT REFERENCES research_runs(id) ON DELETE SET NULL,
          attachments_json TEXT,
          usage_json TEXT,
          error_message TEXT,
          metadata_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_conv_messages_seq
          ON conversation_messages(conversation_id, seq);
        CREATE INDEX IF NOT EXISTS idx_conv_messages_owner
          ON conversation_messages(owner_scope, conversation_id, seq);

        CREATE TABLE IF NOT EXISTS operator_settings (
          owner_scope TEXT PRIMARY KEY,
          settings_json TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      const runCols = db
        .prepare("PRAGMA table_info(research_runs)")
        .all() as Array<{ name?: string }>;
      if (!runCols.some((c) => c.name === "conversation_id")) {
        db.exec("ALTER TABLE research_runs ADD COLUMN conversation_id TEXT");
      }
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_runs_conversation ON research_runs(conversation_id)"
      );
    },
  },
  {
    version: 4,
    name: "phase2_unified_ai_core",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS provider_configs (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          provider_id TEXT NOT NULL,
          display_name TEXT NOT NULL,
          base_url TEXT,
          enabled INTEGER NOT NULL DEFAULT 1,
          is_default INTEGER NOT NULL DEFAULT 0,
          encrypted_api_key TEXT,
          key_hint TEXT,
          encryption_key_version TEXT,
          custom_models_json TEXT,
          last_test_status TEXT,
          last_test_at TEXT,
          last_test_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_provider_configs_owner_provider
          ON provider_configs(owner_scope, provider_id);

        CREATE TABLE IF NOT EXISTS model_catalog_cache (
          cache_key TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          provider_id TEXT NOT NULL,
          models_json TEXT NOT NULL,
          source TEXT NOT NULL,
          fetched_at TEXT NOT NULL,
          expires_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_model_catalog_owner_provider
          ON model_catalog_cache(owner_scope, provider_id);

        CREATE TABLE IF NOT EXISTS prompt_templates (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          category TEXT NOT NULL,
          template_text TEXT NOT NULL,
          system_instruction TEXT,
          variables_json TEXT,
          is_favorite INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_prompt_templates_owner_cat
          ON prompt_templates(owner_scope, category, is_favorite);

        CREATE TABLE IF NOT EXISTS conversation_attachments (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          conversation_id TEXT REFERENCES conversations(id) ON DELETE CASCADE,
          message_id TEXT,
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          extension TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          modality TEXT NOT NULL,
          processing_state TEXT NOT NULL,
          storage_path TEXT,
          extracted_text TEXT,
          metadata_json TEXT,
          error_message TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_conv_attachments_owner_conv
          ON conversation_attachments(owner_scope, conversation_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS ai_usage_records (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          conversation_id TEXT,
          message_id TEXT,
          research_id TEXT,
          provider_id TEXT NOT NULL,
          requested_model TEXT NOT NULL,
          actual_model TEXT NOT NULL,
          task_category TEXT NOT NULL,
          input_tokens INTEGER,
          output_tokens INTEGER,
          reasoning_tokens INTEGER,
          cached_tokens INTEGER,
          total_tokens INTEGER,
          actual_cost_usd REAL,
          estimated_cost_usd REAL,
          duration_ms INTEGER NOT NULL,
          status TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_ai_usage_owner_created
          ON ai_usage_records(owner_scope, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_ai_usage_conv_created
          ON ai_usage_records(conversation_id, created_at DESC);
      `);

      const convCols = db
        .prepare("PRAGMA table_info(conversations)")
        .all() as Array<{ name?: string }>;
      if (!convCols.some((c) => c.name === "system_instruction")) {
        db.exec("ALTER TABLE conversations ADD COLUMN system_instruction TEXT");
      }
      if (!convCols.some((c) => c.name === "generation_settings_json")) {
        db.exec("ALTER TABLE conversations ADD COLUMN generation_settings_json TEXT");
      }
      if (!convCols.some((c) => c.name === "active_branch_id")) {
        db.exec("ALTER TABLE conversations ADD COLUMN active_branch_id TEXT");
      }

      const msgCols = db
        .prepare("PRAGMA table_info(conversation_messages)")
        .all() as Array<{ name?: string }>;
      if (!msgCols.some((c) => c.name === "parent_message_id")) {
        db.exec("ALTER TABLE conversation_messages ADD COLUMN parent_message_id TEXT");
      }
      if (!msgCols.some((c) => c.name === "branch_id")) {
        db.exec("ALTER TABLE conversation_messages ADD COLUMN branch_id TEXT");
      }
      if (!msgCols.some((c) => c.name === "is_active_branch")) {
        db.exec("ALTER TABLE conversation_messages ADD COLUMN is_active_branch INTEGER NOT NULL DEFAULT 1");
      }
      if (!msgCols.some((c) => c.name === "edited_at")) {
        db.exec("ALTER TABLE conversation_messages ADD COLUMN edited_at TEXT");
      }

      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_conv_messages_branch ON conversation_messages(conversation_id, branch_id, seq)"
      );
    },
  },
  {
    version: 5,
    name: "phase3_advanced_deep_research",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS research_plan_drafts (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
          parent_plan_id TEXT,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          version INTEGER NOT NULL DEFAULT 1,
          intake_json TEXT NOT NULL,
          plan_json TEXT NOT NULL,
          approved_snapshot_json TEXT,
          approved_at TEXT,
          research_id TEXT REFERENCES research_runs(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_plan_drafts_owner_conv
          ON research_plan_drafts(owner_scope, conversation_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS research_tasks (
          id TEXT PRIMARY KEY,
          research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
          plan_task_id TEXT NOT NULL,
          owner_scope TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          task_type TEXT NOT NULL,
          depends_on_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL,
          attempt_count INTEGER NOT NULL DEFAULT 0,
          input_json TEXT,
          output_json TEXT,
          source_ids_json TEXT NOT NULL DEFAULT '[]',
          evidence_ids_json TEXT NOT NULL DEFAULT '[]',
          error_message TEXT,
          started_at TEXT,
          completed_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_research_tasks_run_status
          ON research_tasks(research_id, status);

        CREATE TABLE IF NOT EXISTS research_annotations (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
          target_type TEXT NOT NULL,
          target_id TEXT NOT NULL,
          bookmarked INTEGER NOT NULL DEFAULT 0,
          inclusion_state TEXT,
          note TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_research_annotations_unique
          ON research_annotations(owner_scope, research_id, target_type, target_id);

        CREATE TABLE IF NOT EXISTS research_report_versions (
          id TEXT PRIMARY KEY,
          research_id TEXT NOT NULL REFERENCES research_runs(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          version_number INTEGER NOT NULL,
          author_kind TEXT NOT NULL,
          title TEXT NOT NULL,
          markdown TEXT NOT NULL,
          report_format TEXT NOT NULL DEFAULT 'detailed_report',
          needs_review INTEGER NOT NULL DEFAULT 0,
          citation_validation_json TEXT,
          change_note TEXT,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_report_versions_run_num
          ON research_report_versions(research_id, version_number);
      `);

      const runCols = db
        .prepare("PRAGMA table_info(research_runs)")
        .all() as Array<{ name?: string }>;
      const addRunCol = (col: string, def: string) => {
        if (!runCols.some((c) => c.name === col)) {
          db.exec(`ALTER TABLE research_runs ADD COLUMN ${col} ${def}`);
        }
      };
      addRunCol("title", "TEXT");
      addRunCol("preset", "TEXT DEFAULT 'deep'");
      addRunCol("plan_draft_id", "TEXT");
      addRunCol("approved_plan_version", "INTEGER");
      addRunCol("parent_research_id", "TEXT");
      addRunCol("config_snapshot_json", "TEXT");
      addRunCol("termination_reason", "TEXT");
      addRunCol("bookmarked", "INTEGER NOT NULL DEFAULT 0");
      addRunCol("archived", "INTEGER NOT NULL DEFAULT 0");
      addRunCol("pause_requested", "INTEGER NOT NULL DEFAULT 0");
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
