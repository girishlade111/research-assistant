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
  {
    version: 6,
    name: "phase4_projects_and_workspaces",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS workspaces (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          workspace_type TEXT NOT NULL DEFAULT 'personal',
          icon TEXT NOT NULL DEFAULT 'briefcase',
          color TEXT NOT NULL DEFAULT '#3b82f6',
          favorite INTEGER NOT NULL DEFAULT 0,
          is_default INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0,
          archived_at TEXT,
          preferences_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_workspaces_owner
          ON workspaces(owner_scope, archived, is_default DESC, updated_at DESC);

        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          icon TEXT NOT NULL DEFAULT 'folder',
          color TEXT NOT NULL DEFAULT '#3b82f6',
          tags_json TEXT NOT NULL DEFAULT '[]',
          template_id TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          favorite INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0,
          archived_at TEXT,
          settings_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          last_activity_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_projects_owner_ws
          ON projects(owner_scope, workspace_id, archived, pinned DESC, last_activity_at DESC);

        CREATE TABLE IF NOT EXISTS project_folders (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          parent_folder_id TEXT REFERENCES project_folders(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          sort_order INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_folders_parent
          ON project_folders(project_id, parent_folder_id, sort_order ASC);

        CREATE TABLE IF NOT EXISTS project_files (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          attachment_id TEXT NOT NULL REFERENCES conversation_attachments(id) ON DELETE CASCADE,
          folder_id TEXT REFERENCES project_folders(id) ON DELETE SET NULL,
          display_name TEXT NOT NULL,
          tags_json TEXT NOT NULL DEFAULT '[]',
          added_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_project_files_unique
          ON project_files(project_id, attachment_id);

        CREATE TABLE IF NOT EXISTS project_notes (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          folder_id TEXT REFERENCES project_folders(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          content_markdown TEXT NOT NULL DEFAULT '',
          tags_json TEXT NOT NULL DEFAULT '[]',
          pinned INTEGER NOT NULL DEFAULT 0,
          favorite INTEGER NOT NULL DEFAULT 0,
          linked_source_id TEXT,
          linked_research_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_notes_proj
          ON project_notes(project_id, pinned DESC, updated_at DESC);

        CREATE TABLE IF NOT EXISTS project_sources (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          folder_id TEXT REFERENCES project_folders(id) ON DELETE SET NULL,
          research_id TEXT REFERENCES research_runs(id) ON DELETE SET NULL,
          conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
          url TEXT NOT NULL,
          canonical_url TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          source_type TEXT NOT NULL DEFAULT 'manual',
          domain TEXT NOT NULL DEFAULT '',
          author TEXT,
          published_at TEXT,
          retrieval_status TEXT NOT NULL DEFAULT 'unverified_manual',
          annotation TEXT,
          tags_json TEXT NOT NULL DEFAULT '[]',
          bookmarked INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_project_sources_unique
          ON project_sources(project_id, canonical_url);

        CREATE TABLE IF NOT EXISTS project_collections (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_collections_proj
          ON project_collections(project_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS project_collection_items (
          id TEXT PRIMARY KEY,
          collection_id TEXT NOT NULL REFERENCES project_collections(id) ON DELETE CASCADE,
          project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          item_type TEXT NOT NULL,
          item_id TEXT NOT NULL,
          title TEXT NOT NULL,
          note TEXT,
          sort_order INTEGER NOT NULL DEFAULT 0,
          added_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_project_collection_items_unique
          ON project_collection_items(collection_id, item_type, item_id);

        CREATE TABLE IF NOT EXISTS project_activities (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          project_id TEXT,
          resource_type TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          action_type TEXT NOT NULL,
          summary TEXT NOT NULL,
          safe_metadata_json TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_project_activities_scope
          ON project_activities(owner_scope, workspace_id, project_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS project_templates (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          icon TEXT NOT NULL DEFAULT 'folder',
          color TEXT NOT NULL DEFAULT '#3b82f6',
          tags_json TEXT NOT NULL DEFAULT '[]',
          default_preset TEXT NOT NULL DEFAULT 'standard',
          instructions_json TEXT NOT NULL DEFAULT '{}',
          default_folders_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);

      const addColIfMissing = (table: string, col: string, def: string) => {
        const cols = db
          .prepare(`PRAGMA table_info(${table})`)
          .all() as Array<{ name?: string }>;
        if (!cols.some((c) => c.name === col)) {
          db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
        }
      };

      addColIfMissing("conversations", "workspace_id", "TEXT REFERENCES workspaces(id) ON DELETE SET NULL");
      addColIfMissing("conversations", "project_id", "TEXT REFERENCES projects(id) ON DELETE SET NULL");
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_conversations_scope ON conversations(owner_scope, workspace_id, project_id)"
      );

      addColIfMissing("research_runs", "workspace_id", "TEXT");
      addColIfMissing("research_runs", "project_id", "TEXT");
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_research_runs_scope ON research_runs(session_id, workspace_id, project_id, created_at DESC)"
      );

      addColIfMissing("research_plan_drafts", "workspace_id", "TEXT");
      addColIfMissing("research_plan_drafts", "project_id", "TEXT");
      db.exec(
        "CREATE INDEX IF NOT EXISTS idx_plan_drafts_project ON research_plan_drafts(owner_scope, project_id, updated_at DESC)"
      );
    },
  },
  {
    version: 7,
    name: "phase5_knowledge_and_memory",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS knowledge_bases (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL,
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          icon TEXT NOT NULL DEFAULT 'database',
          color TEXT NOT NULL DEFAULT '#6366f1',
          tags_json TEXT NOT NULL DEFAULT '[]',
          favorite INTEGER NOT NULL DEFAULT 0,
          archived INTEGER NOT NULL DEFAULT 0,
          archived_at TEXT,
          embedding_config_json TEXT NOT NULL DEFAULT '{}',
          retrieval_config_json TEXT NOT NULL DEFAULT '{}',
          ingestion_config_json TEXT NOT NULL DEFAULT '{}',
          status TEXT NOT NULL DEFAULT 'active',
          last_indexed_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_kb_scope
          ON knowledge_bases(owner_scope, scope, workspace_id, project_id, archived, updated_at DESC);

        CREATE TABLE IF NOT EXISTS knowledge_documents (
          id TEXT PRIMARY KEY,
          kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          source_type TEXT NOT NULL,
          resource_ref_id TEXT,
          attachment_id TEXT,
          project_id TEXT,
          research_id TEXT,
          title TEXT NOT NULL,
          file_name TEXT,
          mime_type TEXT NOT NULL DEFAULT 'text/plain',
          size_bytes INTEGER NOT NULL DEFAULT 0,
          content_hash TEXT NOT NULL,
          active_revision INTEGER NOT NULL DEFAULT 1,
          source_url TEXT,
          language TEXT,
          page_count INTEGER,
          extraction_status TEXT NOT NULL DEFAULT 'PENDING',
          keyword_status TEXT NOT NULL DEFAULT 'PENDING',
          embedding_status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
          embedding_fingerprint TEXT,
          chunk_count INTEGER NOT NULL DEFAULT 0,
          vector_count INTEGER NOT NULL DEFAULT 0,
          truncated INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          metadata_json TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_kdoc_kb
          ON knowledge_documents(kb_id, owner_scope, extraction_status, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_kdoc_hash
          ON knowledge_documents(kb_id, content_hash);

        CREATE TABLE IF NOT EXISTS knowledge_document_versions (
          id TEXT PRIMARY KEY,
          document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
          kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          revision INTEGER NOT NULL,
          content_hash TEXT NOT NULL,
          canonical_text TEXT NOT NULL,
          chunk_count INTEGER NOT NULL DEFAULT 0,
          page_count INTEGER,
          truncated INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_kdoc_ver_unique
          ON knowledge_document_versions(document_id, revision);

        CREATE TABLE IF NOT EXISTS knowledge_chunks (
          id TEXT PRIMARY KEY,
          kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
          document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          revision INTEGER NOT NULL,
          chunk_index INTEGER NOT NULL,
          original_text TEXT NOT NULL,
          normalized_text TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          offset_start INTEGER NOT NULL,
          offset_end INTEGER NOT NULL,
          page_number INTEGER,
          section_path TEXT,
          source_title TEXT NOT NULL,
          source_url TEXT,
          estimated_tokens INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_kchunk_doc_rev
          ON knowledge_chunks(document_id, revision, chunk_index ASC);
        CREATE INDEX IF NOT EXISTS idx_kchunk_kb
          ON knowledge_chunks(kb_id, owner_scope, revision);

        CREATE TABLE IF NOT EXISTS knowledge_embeddings (
          chunk_id TEXT NOT NULL REFERENCES knowledge_chunks(id) ON DELETE CASCADE,
          kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
          document_id TEXT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          revision INTEGER NOT NULL,
          chunk_hash TEXT NOT NULL,
          provider_id TEXT NOT NULL,
          model_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          dimensions INTEGER NOT NULL,
          vector_blob BLOB NOT NULL,
          norm REAL NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (chunk_id, fingerprint)
        );
        CREATE INDEX IF NOT EXISTS idx_kemb_kb_fp
          ON knowledge_embeddings(owner_scope, kb_id, fingerprint, document_id);

        CREATE TABLE IF NOT EXISTS knowledge_index_jobs (
          id TEXT PRIMARY KEY,
          kb_id TEXT NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
          document_id TEXT,
          owner_scope TEXT NOT NULL,
          job_type TEXT NOT NULL,
          status TEXT NOT NULL,
          progress INTEGER NOT NULL DEFAULT 0,
          total_items INTEGER NOT NULL DEFAULT 1,
          processed_items INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          completed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_kjob_kb
          ON knowledge_index_jobs(kb_id, owner_scope, created_at DESC);

        CREATE TABLE IF NOT EXISTS knowledge_retrieval_events (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          conversation_id TEXT,
          research_id TEXT,
          kb_ids_json TEXT NOT NULL,
          requested_strategy TEXT NOT NULL,
          actual_strategy TEXT NOT NULL,
          query_preview TEXT NOT NULL,
          retrieved_count INTEGER NOT NULL,
          selected_count INTEGER NOT NULL,
          duration_ms INTEGER NOT NULL,
          citations_json TEXT NOT NULL DEFAULT '[]',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_kret_owner
          ON knowledge_retrieval_events(owner_scope, created_at DESC);

        CREATE TABLE IF NOT EXISTS knowledge_activities (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          kb_id TEXT NOT NULL,
          document_id TEXT,
          action_type TEXT NOT NULL,
          summary TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_kact_kb
          ON knowledge_activities(kb_id, owner_scope, created_at DESC);

        CREATE TABLE IF NOT EXISTS memory_preferences (
          owner_scope TEXT PRIMARY KEY,
          memory_enabled INTEGER NOT NULL DEFAULT 1,
          project_memory_enabled INTEGER NOT NULL DEFAULT 1,
          auto_suggest_enabled INTEGER NOT NULL DEFAULT 0,
          default_retention_days INTEGER,
          preferred_embedding_provider TEXT,
          preferred_embedding_model TEXT,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS memory_records (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL,
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
          project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
          conversation_id TEXT,
          category TEXT NOT NULL,
          content TEXT NOT NULL,
          content_hash TEXT NOT NULL,
          origin TEXT NOT NULL DEFAULT 'USER_CREATED',
          confidence REAL NOT NULL DEFAULT 1.0,
          review_state TEXT NOT NULL DEFAULT 'confirmed',
          status TEXT NOT NULL DEFAULT 'active',
          pinned INTEGER NOT NULL DEFAULT 0,
          source_ref_json TEXT,
          conflict_group_id TEXT,
          supersedes_id TEXT,
          expires_at TEXT,
          last_used_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mem_scope
          ON memory_records(owner_scope, scope, workspace_id, project_id, status, pinned DESC, updated_at DESC);

        CREATE TABLE IF NOT EXISTS memory_embeddings (
          memory_id TEXT NOT NULL REFERENCES memory_records(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          provider_id TEXT NOT NULL,
          model_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          dimensions INTEGER NOT NULL,
          vector_blob BLOB NOT NULL,
          norm REAL NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (memory_id, fingerprint)
        );

        CREATE TABLE IF NOT EXISTS conversation_summaries (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
          branch_id TEXT NOT NULL DEFAULT 'main',
          revision INTEGER NOT NULL DEFAULT 1,
          message_start_seq INTEGER NOT NULL DEFAULT 1,
          message_end_seq INTEGER NOT NULL DEFAULT 0,
          message_count INTEGER NOT NULL DEFAULT 0,
          summary_markdown TEXT NOT NULL,
          model_used TEXT,
          stale INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_conv_summary_branch
          ON conversation_summaries(conversation_id, branch_id);
      `);

      try {
        db.exec(`
          CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_chunks_fts USING fts5(
            chunk_id UNINDEXED,
            kb_id UNINDEXED,
            document_id UNINDEXED,
            owner_scope UNINDEXED,
            revision UNINDEXED,
            title,
            section_path,
            content,
            tokenize = 'porter unicode61'
          );
        `);
      } catch {
        // Fallback: SQLite build without FTS5; runtime uses bounded token BM25-like scoring
      }
    },
  },
  {
    version: 8,
    name: "phase6_agents_and_skills",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS agents (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'PERSONAL',
          agent_type TEXT NOT NULL DEFAULT 'CUSTOM',
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
          project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          slug TEXT NOT NULL,
          description TEXT NOT NULL,
          icon TEXT NOT NULL DEFAULT 'bot',
          color TEXT NOT NULL DEFAULT '#3b82f6',
          category TEXT NOT NULL DEFAULT 'general',
          tags_json TEXT NOT NULL DEFAULT '[]',
          config_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          version INTEGER NOT NULL DEFAULT 1,
          active_version INTEGER NOT NULL DEFAULT 1,
          favorite INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          cloned_from_agent_id TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_agents_owner_scope
          ON agents(owner_scope, agent_type, scope, status, pinned DESC, favorite DESC, updated_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_agents_owner_slug
          ON agents(owner_scope, slug);

        CREATE TABLE IF NOT EXISTS agent_versions (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          version_number INTEGER NOT NULL,
          change_note TEXT NOT NULL DEFAULT '',
          snapshot_json TEXT NOT NULL,
          created_by_actor_id TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_versions_unique
          ON agent_versions(agent_id, version_number);

        CREATE TABLE IF NOT EXISTS skills (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'PERSONAL',
          skill_type TEXT NOT NULL DEFAULT 'CUSTOM',
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
          project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          slug TEXT NOT NULL,
          description TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'general',
          tags_json TEXT NOT NULL DEFAULT '[]',
          config_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          version INTEGER NOT NULL DEFAULT 1,
          active_version INTEGER NOT NULL DEFAULT 1,
          favorite INTEGER NOT NULL DEFAULT 0,
          last_used_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_skills_owner_scope
          ON skills(owner_scope, skill_type, scope, status, favorite DESC, updated_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_skills_owner_slug
          ON skills(owner_scope, slug);

        CREATE TABLE IF NOT EXISTS skill_versions (
          id TEXT PRIMARY KEY,
          skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          version_number INTEGER NOT NULL,
          change_note TEXT NOT NULL DEFAULT '',
          snapshot_json TEXT NOT NULL,
          created_by_actor_id TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_versions_unique
          ON skill_versions(skill_id, version_number);

        CREATE TABLE IF NOT EXISTS skill_resources (
          id TEXT PRIMARY KEY,
          skill_id TEXT NOT NULL REFERENCES skills(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          version_number INTEGER NOT NULL,
          relative_path TEXT NOT NULL,
          resource_kind TEXT NOT NULL DEFAULT 'reference',
          mime_type TEXT NOT NULL DEFAULT 'text/plain',
          size_bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          content_text TEXT NOT NULL,
          executable INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_resources_path
          ON skill_resources(skill_id, version_number, relative_path);

        CREATE TABLE IF NOT EXISTS workflows (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'PERSONAL',
          workflow_type TEXT NOT NULL DEFAULT 'CUSTOM',
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE CASCADE,
          project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          slug TEXT NOT NULL,
          description TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'general',
          definition_json TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          version INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_workflows_owner_scope
          ON workflows(owner_scope, scope, status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS workflow_versions (
          id TEXT PRIMARY KEY,
          workflow_id TEXT NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          version_number INTEGER NOT NULL,
          change_note TEXT NOT NULL DEFAULT '',
          snapshot_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_workflow_versions_unique
          ON workflow_versions(workflow_id, version_number);

        CREATE TABLE IF NOT EXISTS executions (
          id TEXT PRIMARY KEY,
          execution_type TEXT NOT NULL,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
          agent_id TEXT,
          agent_version INTEGER,
          skill_id TEXT,
          skill_version INTEGER,
          workflow_id TEXT,
          workflow_version INTEGER,
          parent_execution_id TEXT REFERENCES executions(id) ON DELETE CASCADE,
          root_execution_id TEXT,
          delegation_depth INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL,
          resumable INTEGER NOT NULL DEFAULT 1,
          input_prompt TEXT NOT NULL,
          input_metadata_json TEXT NOT NULL DEFAULT '{}',
          snapshot_json TEXT NOT NULL DEFAULT '{}',
          active_step TEXT,
          completed_steps INTEGER NOT NULL DEFAULT 0,
          output_text TEXT,
          output_structured_json TEXT,
          citations_json TEXT,
          error_code TEXT,
          error_message TEXT,
          usage_json TEXT NOT NULL DEFAULT '{}',
          model_used TEXT,
          provider_used TEXT,
          cancel_requested INTEGER NOT NULL DEFAULT 0,
          pause_requested INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          completed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_executions_owner
          ON executions(owner_scope, execution_type, status, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_executions_parent
          ON executions(parent_execution_id, root_execution_id);

        CREATE TABLE IF NOT EXISTS execution_steps (
          id TEXT PRIMARY KEY,
          execution_id TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          step_index INTEGER NOT NULL,
          node_id TEXT,
          step_type TEXT NOT NULL,
          title TEXT NOT NULL,
          status TEXT NOT NULL,
          input_summary TEXT,
          output_summary TEXT,
          error_message TEXT,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          duration_ms INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_execution_steps_exec
          ON execution_steps(execution_id, step_index ASC);

        CREATE TABLE IF NOT EXISTS execution_events (
          id TEXT PRIMARY KEY,
          execution_id TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          seq INTEGER NOT NULL,
          event_type TEXT NOT NULL,
          summary TEXT NOT NULL,
          payload_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_execution_events_seq
          ON execution_events(execution_id, seq);

        CREATE TABLE IF NOT EXISTS tool_invocations (
          id TEXT PRIMARY KEY,
          execution_id TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          tool_id TEXT NOT NULL,
          risk_class TEXT NOT NULL,
          arguments_json TEXT NOT NULL,
          args_hash TEXT NOT NULL,
          idempotency_key TEXT,
          status TEXT NOT NULL,
          result_summary TEXT,
          result_json TEXT,
          error_message TEXT,
          duration_ms INTEGER,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          completed_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_tool_invocations_exec
          ON tool_invocations(execution_id, created_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_tool_invocations_idemp
          ON tool_invocations(owner_scope, idempotency_key)
          WHERE idempotency_key IS NOT NULL;

        CREATE TABLE IF NOT EXISTS tool_approvals (
          id TEXT PRIMARY KEY,
          invocation_id TEXT NOT NULL REFERENCES tool_invocations(id) ON DELETE CASCADE,
          execution_id TEXT NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          tool_id TEXT NOT NULL,
          requested_action TEXT NOT NULL,
          affected_resource TEXT,
          arguments_json TEXT NOT NULL,
          args_hash TEXT NOT NULL,
          expected_side_effect TEXT NOT NULL,
          destination TEXT,
          risk_class TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'PENDING',
          decision_reason TEXT,
          expires_at TEXT NOT NULL,
          decided_at TEXT,
          consumed_at TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_tool_approvals_pending
          ON tool_approvals(owner_scope, execution_id, status, created_at DESC);

        CREATE TABLE IF NOT EXISTS agent_example_tasks (
          id TEXT PRIMARY KEY,
          agent_id TEXT NOT NULL,
          owner_scope TEXT NOT NULL,
          title TEXT NOT NULL,
          prompt TEXT NOT NULL,
          skill_id TEXT,
          inputs_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_agent_example_tasks
          ON agent_example_tasks(owner_scope, agent_id, created_at DESC);
      `);

      const memCols = db
        .prepare("PRAGMA table_info(memory_records)")
        .all() as Array<{ name?: string }>;
      if (!memCols.some((c) => c.name === "agent_id")) {
        db.exec("ALTER TABLE memory_records ADD COLUMN agent_id TEXT");
        db.exec("CREATE INDEX IF NOT EXISTS idx_mem_agent_scope ON memory_records(owner_scope, agent_id, status)");
      }
    },
  },
  {
    version: 9,
    name: "phase7_plugins_mcp_connectors",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS installed_plugins (
          id TEXT PRIMARY KEY,
          plugin_id TEXT NOT NULL,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'PERSONAL',
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          category TEXT NOT NULL DEFAULT 'PLUGIN',
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          version TEXT NOT NULL,
          is_builtin INTEGER NOT NULL DEFAULT 0,
          enabled INTEGER NOT NULL DEFAULT 1,
          favorite INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'CONFIGURED',
          manifest_json TEXT NOT NULL,
          config_json TEXT NOT NULL DEFAULT '{}',
          granted_permissions_json TEXT NOT NULL DEFAULT '[]',
          has_credential INTEGER NOT NULL DEFAULT 0,
          credential_hint TEXT,
          last_error TEXT,
          last_checked_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_installed_plugins_scope_pid
          ON installed_plugins(owner_scope, scope, COALESCE(project_id, ''), plugin_id);
        CREATE INDEX IF NOT EXISTS idx_installed_plugins_owner
          ON installed_plugins(owner_scope, status, updated_at DESC);

        CREATE TABLE IF NOT EXISTS plugin_versions (
          id TEXT PRIMARY KEY,
          installed_plugin_id TEXT NOT NULL REFERENCES installed_plugins(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          version TEXT NOT NULL,
          manifest_json TEXT NOT NULL,
          change_note TEXT,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_plugin_versions_uniq
          ON plugin_versions(installed_plugin_id, version);

        CREATE TABLE IF NOT EXISTS mcp_servers (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'PERSONAL',
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          endpoint_url TEXT NOT NULL,
          transport TEXT NOT NULL DEFAULT 'streamable_http',
          auth_type TEXT NOT NULL DEFAULT 'none',
          auth_header_name TEXT,
          allowed_headers_json TEXT NOT NULL DEFAULT '[]',
          enabled INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'CONFIGURED',
          protocol_version TEXT,
          server_info_json TEXT,
          negotiated_capabilities_json TEXT NOT NULL DEFAULT '{"tools":false,"resources":false,"prompts":false,"logging":false}',
          has_credential INTEGER NOT NULL DEFAULT 0,
          credential_hint TEXT,
          last_error TEXT,
          last_connected_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mcp_servers_owner
          ON mcp_servers(owner_scope, scope, project_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS connector_instances (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'PERSONAL',
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          provider_key TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'OAUTH_CONNECTOR',
          name TEXT NOT NULL,
          account_label TEXT,
          external_account_id TEXT,
          base_url TEXT,
          allowed_paths_json TEXT NOT NULL DEFAULT '[]',
          auth_mode TEXT NOT NULL DEFAULT 'oauth2',
          granted_scopes_json TEXT NOT NULL DEFAULT '[]',
          enabled INTEGER NOT NULL DEFAULT 1,
          status TEXT NOT NULL DEFAULT 'NOT_CONFIGURED',
          has_credential INTEGER NOT NULL DEFAULT 0,
          credential_hint TEXT,
          token_expires_at TEXT,
          last_error TEXT,
          last_error_code TEXT,
          last_success_at TEXT,
          last_synced_at TEXT,
          sync_cursor TEXT,
          capabilities_json TEXT NOT NULL DEFAULT '[]',
          metadata_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_connectors_owner
          ON connector_instances(owner_scope, scope, project_id, provider_key, updated_at DESC);

        CREATE TABLE IF NOT EXISTS integration_credentials (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          target_kind TEXT NOT NULL,
          target_id TEXT NOT NULL,
          credential_type TEXT NOT NULL,
          encrypted_envelope TEXT NOT NULL,
          key_version TEXT NOT NULL,
          key_hint TEXT NOT NULL,
          expires_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_creds_target
          ON integration_credentials(owner_scope, target_kind, target_id, credential_type);

        CREATE TABLE IF NOT EXISTS oauth_authorization_sessions (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          provider_key TEXT NOT NULL,
          connector_instance_id TEXT NOT NULL,
          state_hash TEXT NOT NULL,
          code_verifier_encrypted TEXT NOT NULL,
          nonce_hash TEXT,
          redirect_uri TEXT NOT NULL,
          requested_scopes_json TEXT NOT NULL DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'PENDING',
          expires_at TEXT NOT NULL,
          created_at TEXT NOT NULL,
          completed_at TEXT
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_oauth_state_hash
          ON oauth_authorization_sessions(state_hash);
        CREATE INDEX IF NOT EXISTS idx_oauth_sessions_owner
          ON oauth_authorization_sessions(owner_scope, status, created_at DESC);

        CREATE TABLE IF NOT EXISTS integration_permission_grants (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          integration_id TEXT NOT NULL,
          scope TEXT NOT NULL DEFAULT 'PERSONAL',
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          tool_or_action_id TEXT NOT NULL,
          granted INTEGER NOT NULL DEFAULT 0,
          granted_by_actor_id TEXT NOT NULL,
          schema_fingerprint TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_integration_perm_uniq
          ON integration_permission_grants(owner_scope, integration_id, tool_or_action_id);

        CREATE TABLE IF NOT EXISTS discovered_integration_tools (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          integration_id TEXT NOT NULL,
          source_kind TEXT NOT NULL DEFAULT 'mcp',
          server_name TEXT NOT NULL,
          original_tool_name TEXT NOT NULL,
          namespaced_tool_id TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          input_schema_json TEXT NOT NULL DEFAULT '{}',
          output_schema_json TEXT,
          risk_class TEXT NOT NULL DEFAULT 'EXTERNAL_WRITE',
          required_permission TEXT NOT NULL DEFAULT 'tools:invoke',
          authorized INTEGER NOT NULL DEFAULT 0,
          available INTEGER NOT NULL DEFAULT 0,
          schema_fingerprint TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_discovered_tools_uniq
          ON discovered_integration_tools(owner_scope, integration_id, namespaced_tool_id);

        CREATE TABLE IF NOT EXISTS external_resource_refs (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          connector_instance_id TEXT NOT NULL REFERENCES connector_instances(id) ON DELETE CASCADE,
          provider_key TEXT NOT NULL,
          external_resource_id TEXT NOT NULL,
          resource_type TEXT NOT NULL,
          title TEXT NOT NULL,
          url TEXT,
          mime_type TEXT,
          revision TEXT,
          modified_at TEXT,
          retrieved_at TEXT NOT NULL,
          access_scope TEXT NOT NULL DEFAULT 'PERSONAL',
          parent_id TEXT,
          size_bytes INTEGER,
          metadata_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_external_resource_uniq
          ON external_resource_refs(owner_scope, connector_instance_id, external_resource_id);

        CREATE TABLE IF NOT EXISTS connector_sync_jobs (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          connector_instance_id TEXT NOT NULL REFERENCES connector_instances(id) ON DELETE CASCADE,
          kb_id TEXT NOT NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          mode TEXT NOT NULL DEFAULT 'incremental',
          status TEXT NOT NULL DEFAULT 'QUEUED',
          cursor_before TEXT,
          cursor_after TEXT,
          items_processed INTEGER NOT NULL DEFAULT 0,
          items_indexed INTEGER NOT NULL DEFAULT 0,
          items_unchanged INTEGER NOT NULL DEFAULT 0,
          items_deleted INTEGER NOT NULL DEFAULT 0,
          items_errored INTEGER NOT NULL DEFAULT 0,
          error_message TEXT,
          started_at TEXT,
          completed_at TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_connector_sync_jobs_conn
          ON connector_sync_jobs(owner_scope, connector_instance_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS connector_sync_items (
          id TEXT PRIMARY KEY,
          sync_job_id TEXT NOT NULL REFERENCES connector_sync_jobs(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          connector_instance_id TEXT NOT NULL REFERENCES connector_instances(id) ON DELETE CASCADE,
          kb_id TEXT NOT NULL,
          external_resource_id TEXT NOT NULL,
          knowledge_document_id TEXT,
          revision TEXT,
          content_hash TEXT,
          status TEXT NOT NULL,
          error_message TEXT,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_connector_sync_items_uniq
          ON connector_sync_items(owner_scope, connector_instance_id, kb_id, external_resource_id);

        CREATE TABLE IF NOT EXISTS integration_activity (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          integration_id TEXT,
          connector_instance_id TEXT,
          mcp_server_id TEXT,
          action_type TEXT NOT NULL,
          status TEXT NOT NULL,
          duration_ms INTEGER,
          summary TEXT NOT NULL,
          safe_metadata_json TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_integration_activity_owner
          ON integration_activity(owner_scope, created_at DESC);
      `);
    },
  },
  {
    version: 10,
    name: "phase8_productivity_and_automation",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS artifacts (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          folder_id TEXT REFERENCES project_folders(id) ON DELETE SET NULL,
          conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
          research_id TEXT REFERENCES research_runs(id) ON DELETE SET NULL,
          agent_execution_id TEXT,
          workflow_execution_id TEXT,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          artifact_type TEXT NOT NULL,
          content_format TEXT NOT NULL,
          content_text TEXT,
          structured_data_json TEXT,
          storage_key TEXT,
          current_version INTEGER NOT NULL DEFAULT 1,
          creation_method TEXT NOT NULL DEFAULT 'blank',
          generation_model TEXT,
          generation_provider TEXT,
          source_refs_json TEXT NOT NULL DEFAULT '[]',
          verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
          tags_json TEXT NOT NULL DEFAULT '[]',
          favorite INTEGER NOT NULL DEFAULT 0,
          pinned INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'ACTIVE',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_artifacts_owner
          ON artifacts(owner_scope, status, project_id, artifact_type, updated_at DESC);

        CREATE TABLE IF NOT EXISTS artifact_versions (
          id TEXT PRIMARY KEY,
          artifact_id TEXT NOT NULL REFERENCES artifacts(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          version INTEGER NOT NULL,
          author_kind TEXT NOT NULL DEFAULT 'user',
          change_summary TEXT NOT NULL DEFAULT '',
          content_text TEXT,
          structured_data_json TEXT,
          source_refs_json TEXT NOT NULL DEFAULT '[]',
          verification_status TEXT NOT NULL DEFAULT 'UNVERIFIED',
          locked_by_job_id TEXT,
          created_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_artifact_versions_uniq
          ON artifact_versions(artifact_id, version);

        CREATE TABLE IF NOT EXISTS artifact_templates (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          artifact_type TEXT NOT NULL,
          name TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'general',
          description TEXT NOT NULL DEFAULT '',
          structure_outline_json TEXT NOT NULL DEFAULT '[]',
          system_guidance TEXT NOT NULL DEFAULT '',
          default_content_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_artifact_templates_owner
          ON artifact_templates(owner_scope, artifact_type, updated_at DESC);

        CREATE TABLE IF NOT EXISTS automations (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          name TEXT NOT NULL,
          description TEXT NOT NULL DEFAULT '',
          automation_type TEXT NOT NULL,
          trigger_json TEXT NOT NULL,
          action_json TEXT NOT NULL,
          budget_json TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          paused INTEGER NOT NULL DEFAULT 0,
          version INTEGER NOT NULL DEFAULT 1,
          next_run_at TEXT,
          last_run_at TEXT,
          last_run_status TEXT,
          last_error TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_automations_due
          ON automations(enabled, paused, next_run_at ASC);
        CREATE INDEX IF NOT EXISTS idx_automations_owner
          ON automations(owner_scope, project_id, updated_at DESC);

        CREATE TABLE IF NOT EXISTS automation_runs (
          id TEXT PRIMARY KEY,
          automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          config_version INTEGER NOT NULL,
          occurrence_key TEXT NOT NULL,
          scheduled_for TEXT,
          trigger_type TEXT NOT NULL,
          state TEXT NOT NULL,
          started_at TEXT,
          completed_at TEXT,
          generated_artifact_id TEXT,
          research_run_id TEXT,
          workflow_execution_id TEXT,
          connector_sync_job_id TEXT,
          approval_id TEXT,
          usage_json TEXT NOT NULL DEFAULT '{}',
          summary TEXT,
          error_message TEXT,
          retry_count INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_runs_occurrence
          ON automation_runs(automation_id, occurrence_key);
        CREATE INDEX IF NOT EXISTS idx_automation_runs_owner
          ON automation_runs(owner_scope, automation_id, created_at DESC);

        CREATE TABLE IF NOT EXISTS automation_leases (
          automation_id TEXT PRIMARY KEY REFERENCES automations(id) ON DELETE CASCADE,
          worker_id TEXT NOT NULL,
          run_id TEXT NOT NULL,
          lease_expires_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS automation_events (
          id TEXT PRIMARY KEY,
          automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
          owner_scope TEXT NOT NULL,
          source_event_id TEXT NOT NULL,
          event_type TEXT NOT NULL,
          resource_id TEXT NOT NULL,
          processed_at TEXT NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_automation_events_dedup
          ON automation_events(automation_id, source_event_id);

        CREATE TABLE IF NOT EXISTS notifications (
          id TEXT PRIMARY KEY,
          owner_scope TEXT NOT NULL,
          owner_actor_id TEXT NOT NULL,
          category TEXT NOT NULL,
          title TEXT NOT NULL,
          description TEXT NOT NULL,
          priority TEXT NOT NULL DEFAULT 'normal',
          read INTEGER NOT NULL DEFAULT 0,
          dismissed INTEGER NOT NULL DEFAULT 0,
          resource_kind TEXT,
          resource_id TEXT,
          project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_notifications_owner
          ON notifications(owner_scope, dismissed, read, created_at DESC);

        CREATE TABLE IF NOT EXISTS notification_preferences (
          owner_scope TEXT PRIMARY KEY,
          in_app_enabled INTEGER NOT NULL DEFAULT 1,
          notify_research_complete INTEGER NOT NULL DEFAULT 1,
          notify_artifact_generated INTEGER NOT NULL DEFAULT 1,
          notify_automation_run INTEGER NOT NULL DEFAULT 1,
          notify_approval_required INTEGER NOT NULL DEFAULT 1,
          external_delivery_enabled INTEGER NOT NULL DEFAULT 0,
          default_external_channel TEXT NOT NULL DEFAULT 'none',
          updated_at TEXT NOT NULL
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
