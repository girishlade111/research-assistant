import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getEngineEnvConfig } from "../config";
import { applySchemaMigrations, getDbUserVersion, type SchemaMigration } from "./migrations";
import { backupSqliteDatabaseFile } from "./backup";
import type {
  BudgetUsage,
  ContradictionRecord,
  CrawledDocument,
  Evidence,
  PlannedSearchQuery,
  ResearchCheckpointRecord,
  ResearchClaim,
  ResearchEventEnvelope,
  ResearchPlan,
  ResearchResult,
  ResearchRunRecord,
  ResearchSearchResult,
  ResearchSource,
  ResearchSSEEventType,
  ResearchState,
  SemanticVerificationResult,
  SourceCredibility,
} from "../types";
import type { DailyCapChecker } from "../budget/tracker";

/**
 * Persistence abstraction allowing SQLite initially and PostgreSQL migration later
 * without changing the research orchestrator.
 */
export interface ResearchRepository extends DailyCapChecker {
  createRun(run: ResearchRunRecord): void;
  getRun(researchId: string): ResearchRunRecord | null;
  findRunByIdempotencyKey(sessionId: string, key: string): ResearchRunRecord | null;
  listRunsBySession(sessionId: string, limit?: number): ResearchRunRecord[];
  listRunsBySessionPage(
    sessionId: string,
    options?: {
      limit?: number;
      cursor?: string;
      status?: ResearchState;
      search?: string;
      bookmarkedOnly?: boolean;
      includeArchived?: boolean;
      workspaceId?: string;
      projectId?: string;
    }
  ): { runs: ResearchRunRecord[]; nextCursor: string | null };
  updateRunState(
    researchId: string,
    state: ResearchState,
    updates?: Partial<
      Pick<
        ResearchRunRecord,
        | "workerId"
        | "leaseExpiresAt"
        | "cancelRequested"
        | "pauseRequested"
        | "terminationReason"
        | "title"
        | "bookmarked"
        | "archived"
        | "errorCode"
        | "errorMessage"
        | "partialReason"
        | "completedAt"
      >
    >
  ): void;
  tryAcquireLease(researchId: string, workerId: string, leaseMs: number): boolean;
  isLeaseOwner(researchId: string, workerId: string): boolean;
  requestCancel(researchId: string): boolean;
  isCancelRequested(researchId: string): boolean;
  requestPause(researchId: string): boolean;
  isPauseRequested(researchId: string): boolean;
  listStaleRuns(nowIso: string): ResearchRunRecord[];

  savePlan(researchId: string, plan: ResearchPlan): void;
  getPlan(researchId: string): ResearchPlan | null;

  saveSearchQuery(researchId: string, q: PlannedSearchQuery, resultCount: number, provider: string): void;
  saveSearchResults(researchId: string, results: ResearchSearchResult[]): void;
  saveSources(researchId: string, sources: ResearchSource[], credibilities: SourceCredibility[]): void;
  getSources(researchId: string): ResearchSource[];

  saveCrawledDocument(researchId: string, doc: CrawledDocument): void;
  getCrawledDocuments(researchId: string): CrawledDocument[];

  saveEvidenceList(researchId: string, items: Evidence[]): void;
  getEvidenceList(researchId: string): Evidence[];

  saveClaims(researchId: string, claims: ResearchClaim[]): void;
  getClaims(researchId: string): ResearchClaim[];
  saveVerificationResults(researchId: string, results: SemanticVerificationResult[]): void;
  getVerificationResults(researchId: string): SemanticVerificationResult[];
  saveContradictions(researchId: string, contradictions: ContradictionRecord[]): void;
  getContradictions(researchId: string): ContradictionRecord[];
  deleteRun(researchId: string, sessionId: string): boolean;

  appendEvent(
    researchId: string,
    type: ResearchSSEEventType,
    payload: unknown
  ): ResearchEventEnvelope;
  listEventsAfter(researchId: string, afterSeq: number): ResearchEventEnvelope[];

  saveCheckpoint(checkpoint: ResearchCheckpointRecord): void;
  getCheckpoint(researchId: string): ResearchCheckpointRecord | null;

  saveReport(researchId: string, result: ResearchResult): void;
  getReport(researchId: string): ResearchResult | null;

  saveBudgetUsage(researchId: string, usage: BudgetUsage): void;
  getBudgetUsage(researchId: string): BudgetUsage | null;

  purgeExpiredRuns(retentionDays: number): number;
  getSchemaVersion(): number;
  createBackup(destinationPath: string): { destinationPath: string; bytes: number; integrityOk: boolean };
  checkHealth(): { healthy: boolean; path: string; schemaVersion?: number; error?: string };
  close(): void;
}

function mapRunRow(row: Record<string, unknown>): ResearchRunRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    workspaceId: row.workspace_id ? String(row.workspace_id) : undefined,
    projectId: row.project_id ? String(row.project_id) : undefined,
    conversationId: row.conversation_id ? String(row.conversation_id) : undefined,
    idempotencyKey: row.idempotency_key ? String(row.idempotency_key) : undefined,
    title: row.title ? String(row.title) : undefined,
    query: String(row.query),
    workflowMode: String(row.workflow_mode) as ResearchRunRecord["workflowMode"],
    mode: String(row.mode) as ResearchRunRecord["mode"],
    preset: row.preset ? String(row.preset) : undefined,
    planDraftId: row.plan_draft_id ? String(row.plan_draft_id) : undefined,
    approvedPlanVersion:
      row.approved_plan_version !== null && row.approved_plan_version !== undefined
        ? Number(row.approved_plan_version)
        : undefined,
    parentResearchId: row.parent_research_id ? String(row.parent_research_id) : undefined,
    configSnapshotJson: row.config_snapshot_json ? String(row.config_snapshot_json) : undefined,
    terminationReason: row.termination_reason ? String(row.termination_reason) : undefined,
    selectedModel: String(row.selected_model),
    webSearchEnabled: Boolean(row.web_search_enabled),
    state: String(row.state) as ResearchState,
    workerId: row.worker_id ? String(row.worker_id) : undefined,
    leaseExpiresAt: row.lease_expires_at ? String(row.lease_expires_at) : undefined,
    cancelRequested: Boolean(row.cancel_requested),
    pauseRequested: row.pause_requested ? Boolean(row.pause_requested) : false,
    bookmarked: row.bookmarked ? Boolean(row.bookmarked) : false,
    archived: row.archived ? Boolean(row.archived) : false,
    errorCode: row.error_code ? String(row.error_code) : undefined,
    errorMessage: row.error_message ? String(row.error_message) : undefined,
    partialReason: row.partial_reason ? String(row.partial_reason) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    completedAt: row.completed_at ? String(row.completed_at) : undefined,
  };
}

export class SqliteResearchRepository implements ResearchRepository {
  private readonly db: DatabaseSync;
  private readonly dbPath: string;

  constructor(dbPath?: string, customMigrations?: SchemaMigration[]) {
    const resolvedPath = dbPath ?? getEngineEnvConfig().databasePath;
    this.dbPath = resolvedPath;
    if (resolvedPath !== ":memory:") {
      const dir = path.dirname(path.resolve(resolvedPath));
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(resolvedPath, { enableForeignKeys: true, timeout: 5000 });
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
    applySchemaMigrations(this.db, customMigrations);
  }

  private withTx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const out = fn();
      this.db.exec("COMMIT");
      return out;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  }

  createRun(run: ResearchRunRecord): void {
    this.db
      .prepare(
        `INSERT INTO research_runs (
          id, session_id, workspace_id, project_id, conversation_id, idempotency_key, title, query, workflow_mode, mode,
          preset, plan_draft_id, approved_plan_version, parent_research_id, config_snapshot_json,
          termination_reason, selected_model, web_search_enabled, state, worker_id, lease_expires_at,
          cancel_requested, pause_requested, bookmarked, archived,
          error_code, error_message, partial_reason, created_at, updated_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        run.id,
        run.sessionId,
        run.workspaceId ?? null,
        run.projectId ?? null,
        run.conversationId ?? null,
        run.idempotencyKey ?? null,
        run.title ?? null,
        run.query,
        run.workflowMode,
        run.mode,
        run.preset ?? "deep",
        run.planDraftId ?? null,
        run.approvedPlanVersion ?? null,
        run.parentResearchId ?? null,
        run.configSnapshotJson ?? null,
        run.terminationReason ?? null,
        run.selectedModel,
        run.webSearchEnabled ? 1 : 0,
        run.state,
        run.workerId ?? null,
        run.leaseExpiresAt ?? null,
        run.cancelRequested ? 1 : 0,
        run.pauseRequested ? 1 : 0,
        run.bookmarked ? 1 : 0,
        run.archived ? 1 : 0,
        run.errorCode ?? null,
        run.errorMessage ?? null,
        run.partialReason ?? null,
        run.createdAt,
        run.updatedAt,
        run.completedAt ?? null
      );
  }

  getRun(researchId: string): ResearchRunRecord | null {
    const row = this.db
      .prepare("SELECT * FROM research_runs WHERE id = ?")
      .get(researchId);
    return row ? mapRunRow(row) : null;
  }

  findRunByIdempotencyKey(sessionId: string, key: string): ResearchRunRecord | null {
    const row = this.db
      .prepare("SELECT * FROM research_runs WHERE session_id = ? AND idempotency_key = ?")
      .get(sessionId, key);
    return row ? mapRunRow(row) : null;
  }

  listRunsBySession(sessionId: string, limit: number = 50): ResearchRunRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM research_runs WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT ?"
      )
      .all(sessionId, Math.max(1, Math.min(200, limit)));
    return rows.map(mapRunRow);
  }

  listRunsBySessionPage(
    sessionId: string,
    options?: {
      limit?: number;
      cursor?: string;
      status?: ResearchState;
      search?: string;
      bookmarkedOnly?: boolean;
      includeArchived?: boolean;
      workspaceId?: string;
      projectId?: string;
    }
  ): { runs: ResearchRunRecord[]; nextCursor: string | null } {
    const safeLimit = Math.max(1, Math.min(100, options?.limit ?? 30));
    let cursorCreatedAt: string | null = null;
    let cursorId: string | null = null;

    if (options?.cursor) {
      let decoded: { createdAt?: unknown; id?: unknown };
      try {
        const raw = Buffer.from(options.cursor, "base64url").toString("utf8");
        decoded = JSON.parse(raw) as { createdAt?: unknown; id?: unknown };
      } catch {
        throw new Error("INVALID_HISTORY_CURSOR");
      }
      if (
        typeof decoded?.createdAt !== "string" ||
        typeof decoded?.id !== "string" ||
        !decoded.createdAt ||
        !decoded.id
      ) {
        throw new Error("INVALID_HISTORY_CURSOR");
      }
      cursorCreatedAt = decoded.createdAt;
      cursorId = decoded.id;
    }

    const clauses: string[] = ["session_id = ?"];
    const params: Array<string | number> = [sessionId];

    if (!options?.includeArchived) {
      clauses.push("COALESCE(archived, 0) = 0");
    }
    if (options?.bookmarkedOnly) {
      clauses.push("COALESCE(bookmarked, 0) = 1");
    }
    if (options?.status) {
      clauses.push("state = ?");
      params.push(options.status);
    }
    if (options?.workspaceId) {
      clauses.push("workspace_id = ?");
      params.push(options.workspaceId);
    }
    if (options?.projectId) {
      clauses.push("project_id = ?");
      params.push(options.projectId);
    }
    if (options?.search?.trim()) {
      clauses.push("(LOWER(query) LIKE ? OR LOWER(COALESCE(title, '')) LIKE ?)");
      const like = `%${options.search.trim().toLowerCase()}%`;
      params.push(like, like);
    }
    if (cursorCreatedAt && cursorId) {
      clauses.push("(created_at < ? OR (created_at = ? AND id < ?))");
      params.push(cursorCreatedAt, cursorCreatedAt, cursorId);
    }

    params.push(safeLimit + 1);
    const rows = this.db
      .prepare(
        `SELECT * FROM research_runs
         WHERE ${clauses.join(" AND ")}
         ORDER BY created_at DESC, id DESC
         LIMIT ?`
      )
      .all(...params);

    const mapped = rows.map(mapRunRow);
    const hasMore = mapped.length > safeLimit;
    const runs = hasMore ? mapped.slice(0, safeLimit) : mapped;
    const tail = runs[runs.length - 1];
    const nextCursor =
      hasMore && tail
        ? Buffer.from(JSON.stringify({ createdAt: tail.createdAt, id: tail.id }), "utf8").toString(
            "base64url"
          )
        : null;

    return { runs, nextCursor };
  }

  updateRunState(
    researchId: string,
    state: ResearchState,
    updates?: Partial<
      Pick<
        ResearchRunRecord,
        | "workerId"
        | "leaseExpiresAt"
        | "cancelRequested"
        | "pauseRequested"
        | "terminationReason"
        | "title"
        | "bookmarked"
        | "archived"
        | "errorCode"
        | "errorMessage"
        | "partialReason"
        | "completedAt"
      >
    >
  ): void {
    const now = new Date().toISOString();
    const current = this.getRun(researchId);
    if (!current) return;
    this.db
      .prepare(
        `UPDATE research_runs SET
          state = ?,
          worker_id = ?,
          lease_expires_at = ?,
          cancel_requested = ?,
          pause_requested = ?,
          termination_reason = ?,
          title = ?,
          bookmarked = ?,
          archived = ?,
          error_code = ?,
          error_message = ?,
          partial_reason = ?,
          updated_at = ?,
          completed_at = ?
        WHERE id = ?`
      )
      .run(
        state,
        updates?.workerId !== undefined ? (updates.workerId ?? null) : (current.workerId ?? null),
        updates?.leaseExpiresAt !== undefined ? (updates.leaseExpiresAt ?? null) : (current.leaseExpiresAt ?? null),
        updates?.cancelRequested !== undefined
          ? updates.cancelRequested
            ? 1
            : 0
          : current.cancelRequested
            ? 1
            : 0,
        updates?.pauseRequested !== undefined
          ? updates.pauseRequested
            ? 1
            : 0
          : current.pauseRequested
            ? 1
            : 0,
        updates?.terminationReason !== undefined
          ? (updates.terminationReason ?? null)
          : (current.terminationReason ?? null),
        updates?.title !== undefined ? (updates.title ?? null) : (current.title ?? null),
        updates?.bookmarked !== undefined
          ? updates.bookmarked
            ? 1
            : 0
          : current.bookmarked
            ? 1
            : 0,
        updates?.archived !== undefined
          ? updates.archived
            ? 1
            : 0
          : current.archived
            ? 1
            : 0,
        updates?.errorCode !== undefined ? (updates.errorCode ?? null) : (current.errorCode ?? null),
        updates?.errorMessage !== undefined ? (updates.errorMessage ?? null) : (current.errorMessage ?? null),
        updates?.partialReason !== undefined ? (updates.partialReason ?? null) : (current.partialReason ?? null),
        now,
        updates?.completedAt !== undefined ? (updates.completedAt ?? null) : (current.completedAt ?? null),
        researchId
      );
  }

  tryAcquireLease(researchId: string, workerId: string, leaseMs: number): boolean {
    return this.withTx(() => {
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresIso = new Date(now.getTime() + leaseMs).toISOString();
      const res = this.db
        .prepare(
          `UPDATE research_runs
           SET worker_id = ?, lease_expires_at = ?, updated_at = ?
           WHERE id = ?
             AND state NOT IN ('COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED')
             AND (worker_id IS NULL OR worker_id = ? OR lease_expires_at IS NULL OR lease_expires_at < ?)`
        )
        .run(workerId, expiresIso, nowIso, researchId, workerId, nowIso);
      return Number(res.changes) > 0;
    });
  }

  isLeaseOwner(researchId: string, workerId: string): boolean {
    const row = this.db
      .prepare("SELECT worker_id FROM research_runs WHERE id = ?")
      .get(researchId);
    if (!row) return false;
    return row.worker_id === null || String(row.worker_id) === workerId;
  }

  requestCancel(researchId: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE research_runs
         SET cancel_requested = 1,
             state = CASE
               WHEN state IN ('COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED') THEN state
               ELSE 'CANCELLING'
             END,
             updated_at = ?
         WHERE id = ?`
      )
      .run(now, researchId);
    return Number(res.changes) > 0;
  }

  isCancelRequested(researchId: string): boolean {
    const row = this.db
      .prepare("SELECT cancel_requested FROM research_runs WHERE id = ?")
      .get(researchId);
    return Boolean(row?.cancel_requested);
  }

  requestPause(researchId: string): boolean {
    const now = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE research_runs
         SET pause_requested = 1, updated_at = ?
         WHERE id = ? AND state NOT IN ('COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'PAUSED')`
      )
      .run(now, researchId);
    return Number(res.changes) > 0;
  }

  isPauseRequested(researchId: string): boolean {
    const row = this.db
      .prepare("SELECT pause_requested FROM research_runs WHERE id = ?")
      .get(researchId);
    return Boolean(row?.pause_requested);
  }

  listStaleRuns(nowIso: string): ResearchRunRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM research_runs
         WHERE state NOT IN ('PAUSED', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED')
           AND (lease_expires_at IS NULL OR lease_expires_at < ?)`
      )
      .all(nowIso);
    return rows.map(mapRunRow);
  }

  savePlan(researchId: string, plan: ResearchPlan): void {
    this.withTx(() => {
      const now = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO research_plans (research_id, plan_json, created_at)
           VALUES (?, ?, ?)
           ON CONFLICT(research_id) DO UPDATE SET plan_json = excluded.plan_json`
        )
        .run(researchId, JSON.stringify(plan), now);

      this.db.prepare("DELETE FROM research_questions WHERE research_id = ?").run(researchId);
      const qStmt = this.db.prepare(
        `INSERT INTO research_questions (id, research_id, question, priority, required)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const q of plan.subQuestions) {
        qStmt.run(q.id, researchId, q.question, q.priority, q.required ? 1 : 0);
      }
    });
  }

  getPlan(researchId: string): ResearchPlan | null {
    const row = this.db
      .prepare("SELECT plan_json FROM research_plans WHERE research_id = ?")
      .get(researchId);
    if (!row?.plan_json) return null;
    return JSON.parse(String(row.plan_json)) as ResearchPlan;
  }

  saveSearchQuery(
    researchId: string,
    q: PlannedSearchQuery,
    resultCount: number,
    provider: string
  ): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO search_queries
          (id, research_id, question_id, query_text, strategy, round, provider, result_count, executed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        q.id,
        researchId,
        q.questionId,
        q.query,
        q.strategy,
        q.round,
        provider,
        resultCount,
        new Date().toISOString()
      );
  }

  saveSearchResults(researchId: string, results: ResearchSearchResult[]): void {
    this.withTx(() => {
      const stmt = this.db.prepare(
        `INSERT OR IGNORE INTO search_results
          (id, research_id, query_id, canonical_url, url, title, snippet, domain, engines_json, rank, relevance_score, discovered_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const r of results) {
        stmt.run(
          r.id,
          researchId,
          r.questionId ?? null,
          r.canonicalUrl || r.url,
          r.url,
          r.title,
          r.snippet,
          r.domain,
          JSON.stringify(r.engines),
          r.rank,
          r.relevanceScore ?? null,
          r.discoveredAt
        );
      }
    });
  }

  saveSources(
    researchId: string,
    sources: ResearchSource[],
    credibilities: SourceCredibility[]
  ): void {
    const credMap = new Map(credibilities.map((c) => [c.sourceId, c]));
    this.withTx(() => {
      const stmt = this.db.prepare(
        `INSERT INTO sources
          (id, research_id, citation_key, url, canonical_url, title, domain, snippet,
           source_type, crawl_status, credibility_label, credibility_reasons_json,
           published_at, fetched_at, author, evidence_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(research_id, canonical_url) DO UPDATE SET
           citation_key = COALESCE(excluded.citation_key, sources.citation_key),
           crawl_status = COALESCE(excluded.crawl_status, sources.crawl_status),
           credibility_label = COALESCE(excluded.credibility_label, sources.credibility_label),
           credibility_reasons_json = COALESCE(excluded.credibility_reasons_json, sources.credibility_reasons_json),
           evidence_count = excluded.evidence_count`
      );

      for (const src of sources) {
        const cred = credMap.get(src.id);
        stmt.run(
          src.id,
          researchId,
          src.citationKey ?? null,
          src.url,
          src.canonicalUrl || src.url,
          src.title,
          src.domain,
          src.snippet,
          src.sourceType ?? cred?.sourceType ?? null,
          src.crawlStatus ?? null,
          src.credibilityLabel ?? cred?.category ?? null,
          cred ? JSON.stringify(cred.reasons) : null,
          src.publishedAt ?? null,
          src.fetchedAt ?? null,
          src.author ?? null,
          src.evidenceCount ?? 0
        );
      }
    });
  }

  getSources(researchId: string): ResearchSource[] {
    const rows = this.db
      .prepare("SELECT * FROM sources WHERE research_id = ? ORDER BY rowid ASC")
      .all(researchId);
    return rows.map((r) => {
      const reasons = r.credibility_reasons_json
        ? (JSON.parse(String(r.credibility_reasons_json)) as string[])
        : [];
      return {
        id: String(r.id),
        citationKey: r.citation_key ? String(r.citation_key) : undefined,
        title: String(r.title),
        snippet: String(r.snippet),
        url: String(r.url),
        canonicalUrl: String(r.canonical_url),
        domain: String(r.domain),
        sourceType: r.source_type ? (String(r.source_type) as ResearchSource["sourceType"]) : undefined,
        crawlStatus: r.crawl_status ? (String(r.crawl_status) as ResearchSource["crawlStatus"]) : undefined,
        credibilityLabel: r.credibility_label
          ? (String(r.credibility_label) as ResearchSource["credibilityLabel"])
          : undefined,
        credibilityReason: reasons.length > 0 ? reasons.join("; ") : undefined,
        publishedAt: r.published_at ? String(r.published_at) : undefined,
        fetchedAt: r.fetched_at ? String(r.fetched_at) : undefined,
        author: r.author ? String(r.author) : undefined,
        evidenceCount: typeof r.evidence_count === "number" ? r.evidence_count : 0,
      };
    });
  }

  saveCrawledDocument(researchId: string, doc: CrawledDocument): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO crawled_documents
          (id, research_id, source_id, canonical_url, final_url, title, domain, content_hash, status, doc_json, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        doc.id,
        researchId,
        doc.sourceId,
        doc.canonicalUrl,
        doc.finalUrl,
        doc.title,
        doc.domain,
        doc.contentHash,
        doc.status,
        JSON.stringify(doc),
        doc.fetchedAt
      );
  }

  getCrawledDocuments(researchId: string): CrawledDocument[] {
    const rows = this.db
      .prepare("SELECT doc_json FROM crawled_documents WHERE research_id = ? ORDER BY fetched_at ASC")
      .all(researchId);
    return rows.map((r) => JSON.parse(String(r.doc_json)) as CrawledDocument);
  }

  saveEvidenceList(researchId: string, items: Evidence[]): void {
    this.withTx(() => {
      const stmt = this.db.prepare(
        `INSERT OR REPLACE INTO evidence
          (id, research_id, source_id, document_id, question_id, claim_text, exact_quote, source_content_hash, quote_verified, origin_kind, evidence_json, extracted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ev of items) {
        stmt.run(
          ev.id,
          researchId,
          ev.sourceId,
          ev.documentId,
          ev.researchQuestionId,
          ev.claimText,
          ev.exactQuote,
          ev.sourceContentHash,
          ev.quoteVerified ? 1 : 0,
          ev.originKind,
          JSON.stringify(ev),
          ev.extractedAt
        );
      }
    });
  }

  getEvidenceList(researchId: string): Evidence[] {
    const rows = this.db
      .prepare("SELECT evidence_json FROM evidence WHERE research_id = ? ORDER BY extracted_at ASC")
      .all(researchId);
    return rows.map((r) => JSON.parse(String(r.evidence_json)) as Evidence);
  }

  saveClaims(researchId: string, claims: ResearchClaim[]): void {
    this.withTx(() => {
      const claimStmt = this.db.prepare(
        `INSERT OR REPLACE INTO claims
          (id, research_id, question_id, claim_text, verification_status, contested, claim_json)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      const linkStmt = this.db.prepare(
        `INSERT OR IGNORE INTO claim_evidence (research_id, claim_id, evidence_id, relation)
         VALUES (?, ?, ?, ?)`
      );
      for (const c of claims) {
        claimStmt.run(
          c.id,
          researchId,
          c.researchQuestionId,
          c.text,
          c.verificationStatus,
          c.contested ? 1 : 0,
          JSON.stringify(c)
        );
        for (const evId of c.supportingEvidenceIds) {
          linkStmt.run(researchId, c.id, evId, "supports");
        }
        for (const evId of c.contradictingEvidenceIds) {
          linkStmt.run(researchId, c.id, evId, "contradicts");
        }
      }
    });
  }

  saveVerificationResults(researchId: string, results: SemanticVerificationResult[]): void {
    this.withTx(() => {
      const stmt = this.db.prepare(
        `INSERT OR REPLACE INTO verification_results
          (research_id, claim_id, verdict, explanation, result_json)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const r of results) {
        stmt.run(researchId, r.claimId, r.verdict, r.explanation, JSON.stringify(r));
      }
    });
  }

  getClaims(researchId: string): ResearchClaim[] {
    const rows = this.db
      .prepare("SELECT claim_json FROM claims WHERE research_id = ? ORDER BY rowid ASC")
      .all(researchId);
    return rows.map((r) => JSON.parse(String(r.claim_json)) as ResearchClaim);
  }

  getVerificationResults(researchId: string): SemanticVerificationResult[] {
    const rows = this.db
      .prepare("SELECT result_json FROM verification_results WHERE research_id = ? ORDER BY rowid ASC")
      .all(researchId);
    return rows.map((r) => JSON.parse(String(r.result_json)) as SemanticVerificationResult);
  }

  getContradictions(researchId: string): ContradictionRecord[] {
    const rows = this.db
      .prepare("SELECT contradiction_json FROM contradictions WHERE research_id = ? ORDER BY rowid ASC")
      .all(researchId);
    return rows.map((r) => JSON.parse(String(r.contradiction_json)) as ContradictionRecord);
  }

  deleteRun(researchId: string, sessionId: string): boolean {
    const res = this.db
      .prepare("DELETE FROM research_runs WHERE id = ? AND session_id = ?")
      .run(researchId, sessionId);
    return Number(res.changes) > 0;
  }

  saveContradictions(researchId: string, contradictions: ContradictionRecord[]): void {
    this.withTx(() => {
      const stmt = this.db.prepare(
        `INSERT OR REPLACE INTO contradictions
          (id, research_id, subject, resolved, contradiction_json)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const c of contradictions) {
        stmt.run(c.id, researchId, c.subject, c.resolved ? 1 : 0, JSON.stringify(c));
      }
    });
  }

  appendEvent(
    researchId: string,
    type: ResearchSSEEventType,
    payload: unknown
  ): ResearchEventEnvelope {
    return this.withTx(() => {
      const row = this.db
        .prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM research_events WHERE research_id = ?")
        .get(researchId);
      const nextSeq = Number(row?.max_seq ?? 0) + 1;
      const timestamp = new Date().toISOString();
      this.db
        .prepare(
          `INSERT INTO research_events (research_id, seq, event_type, timestamp, payload_json)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(researchId, nextSeq, type, timestamp, JSON.stringify(payload ?? {}));
      return {
        seq: nextSeq,
        researchId,
        type,
        timestamp,
        payload,
      };
    });
  }

  listEventsAfter(researchId: string, afterSeq: number): ResearchEventEnvelope[] {
    const rows = this.db
      .prepare(
        `SELECT seq, research_id, event_type, timestamp, payload_json
         FROM research_events
         WHERE research_id = ? AND seq > ?
         ORDER BY seq ASC`
      )
      .all(researchId, afterSeq);
    return rows.map((r) => ({
      seq: Number(r.seq),
      researchId: String(r.research_id),
      type: String(r.event_type) as ResearchSSEEventType,
      timestamp: String(r.timestamp),
      payload: JSON.parse(String(r.payload_json)),
    }));
  }

  saveCheckpoint(checkpoint: ResearchCheckpointRecord): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO research_checkpoints (research_id, state, round, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(
        checkpoint.researchId,
        checkpoint.state,
        checkpoint.round,
        checkpoint.payloadJson,
        checkpoint.updatedAt
      );
  }

  getCheckpoint(researchId: string): ResearchCheckpointRecord | null {
    const row = this.db
      .prepare("SELECT * FROM research_checkpoints WHERE research_id = ?")
      .get(researchId);
    if (!row) return null;
    return {
      researchId: String(row.research_id),
      state: String(row.state) as ResearchState,
      round: Number(row.round),
      payloadJson: String(row.payload_json),
      updatedAt: String(row.updated_at),
    };
  }

  saveReport(researchId: string, result: ResearchResult): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO research_reports (research_id, report_json, created_at)
         VALUES (?, ?, ?)`
      )
      .run(researchId, JSON.stringify(result), new Date().toISOString());
  }

  getReport(researchId: string): ResearchResult | null {
    const row = this.db
      .prepare("SELECT report_json FROM research_reports WHERE research_id = ?")
      .get(researchId);
    if (!row?.report_json) return null;
    return JSON.parse(String(row.report_json)) as ResearchResult;
  }

  saveBudgetUsage(researchId: string, usage: BudgetUsage): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO budget_usage (research_id, usage_json, updated_at)
         VALUES (?, ?, ?)`
      )
      .run(researchId, JSON.stringify(usage), new Date().toISOString());
  }

  getBudgetUsage(researchId: string): BudgetUsage | null {
    const row = this.db
      .prepare("SELECT usage_json FROM budget_usage WHERE research_id = ?")
      .get(researchId);
    if (!row?.usage_json) return null;
    return JSON.parse(String(row.usage_json)) as BudgetUsage;
  }

  getDailyUsage(dateKey: string): { llmCalls: number; crawlAttempts: number } {
    const row = this.db
      .prepare("SELECT llm_calls, crawl_attempts FROM daily_usage WHERE date_key = ?")
      .get(dateKey);
    return {
      llmCalls: Number(row?.llm_calls ?? 0),
      crawlAttempts: Number(row?.crawl_attempts ?? 0),
    };
  }

  incrementDailyUsage(dateKey: string, llmDelta: number, crawlDelta: number): void {
    const safeLlm = Math.max(0, Math.trunc(llmDelta));
    const safeCrawl = Math.max(0, Math.trunc(crawlDelta));
    this.db
      .prepare(
        `INSERT INTO daily_usage (date_key, llm_calls, crawl_attempts)
         VALUES (?, ?, ?)
         ON CONFLICT(date_key) DO UPDATE SET
           llm_calls = daily_usage.llm_calls + excluded.llm_calls,
           crawl_attempts = daily_usage.crawl_attempts + excluded.crawl_attempts`
      )
      .run(dateKey, safeLlm, safeCrawl);
  }

  tryConsumeDailyQuota(
    dateKey: string,
    llmCap: number,
    crawlCap: number,
    llmDelta: number,
    crawlDelta: number
  ): boolean {
    const safeLlm = Math.max(0, Math.trunc(llmDelta));
    const safeCrawl = Math.max(0, Math.trunc(crawlDelta));
    return this.withTx(() => {
      this.db
        .prepare(
          `INSERT OR IGNORE INTO daily_usage (date_key, llm_calls, crawl_attempts)
           VALUES (?, 0, 0)`
        )
        .run(dateKey);

      const res = this.db
        .prepare(
          `UPDATE daily_usage
           SET llm_calls = llm_calls + ?,
               crawl_attempts = crawl_attempts + ?
           WHERE date_key = ?
             AND (llm_calls + ?) <= ?
             AND (crawl_attempts + ?) <= ?`
        )
        .run(safeLlm, safeCrawl, dateKey, safeLlm, llmCap, safeCrawl, crawlCap);

      return Number(res.changes) > 0;
    });
  }

  checkAndIncrementRateLimit(
    key: string,
    nowMs: number,
    windowMs: number,
    maxRequests: number,
    lockoutMs: number = 0
  ): { allowed: boolean; count: number; retryAfterMs: number } {
    return this.withTx(() => {
      const row = this.db
        .prepare("SELECT window_start, count, lockout_until FROM rate_limits WHERE key = ?")
        .get(key) as { window_start: number; count: number; lockout_until: number } | undefined;

      if (row && row.lockout_until > nowMs) {
        return {
          allowed: false,
          count: row.count,
          retryAfterMs: row.lockout_until - nowMs,
        };
      }

      if (!row || row.window_start + windowMs <= nowMs) {
        this.db
          .prepare(
            `INSERT INTO rate_limits (key, window_start, count, lockout_until)
             VALUES (?, ?, 1, 0)
             ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1, lockout_until = 0`
          )
          .run(key, nowMs);
        return { allowed: true, count: 1, retryAfterMs: 0 };
      }

      if (row.count >= maxRequests) {
        const nextLockout = lockoutMs > 0 ? nowMs + lockoutMs : row.lockout_until;
        if (lockoutMs > 0) {
          this.db
            .prepare("UPDATE rate_limits SET lockout_until = ? WHERE key = ?")
            .run(nextLockout, key);
        }
        return {
          allowed: false,
          count: row.count,
          retryAfterMs: Math.max(1000, Math.max(nextLockout, row.window_start + windowMs) - nowMs),
        };
      }

      const nextCount = row.count + 1;
      this.db
        .prepare("UPDATE rate_limits SET count = ? WHERE key = ?")
        .run(nextCount, key);
      return { allowed: true, count: nextCount, retryAfterMs: 0 };
    });
  }

  purgeExpiredRuns(retentionDays: number): number {
    if (retentionDays <= 0) return 0;
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const expired = this.db
      .prepare(
        `SELECT * FROM research_runs
         WHERE created_at < ?
           AND state IN ('COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED')`
      )
      .all(cutoff)
      .map(mapRunRow);

    let deleted = 0;
    const deleteStmt = this.db.prepare("DELETE FROM research_runs WHERE id = ?");

    for (const run of expired) {
      if (this.dbPath !== ":memory:") {
        try {
          const archiveDir = path.join(path.dirname(path.resolve(this.dbPath)), "archive");
          fs.mkdirSync(archiveDir, { recursive: true });
          const archiveFile = path.join(archiveDir, `${run.id}.json`);
          const snapshot = {
            archivedAt: new Date().toISOString(),
            run,
            plan: this.getPlan(run.id),
            sources: this.getSources(run.id),
            evidence: this.getEvidenceList(run.id),
            report: this.getReport(run.id),
            budgetUsage: this.getBudgetUsage(run.id),
          };
          fs.writeFileSync(archiveFile, JSON.stringify(snapshot, null, 2), "utf8");
        } catch {
          // Never delete a run if archiving failed
          continue;
        }
      }
      const res = deleteStmt.run(run.id);
      deleted += Number(res.changes);
    }

    return deleted;
  }

  getSchemaVersion(): number {
    return getDbUserVersion(this.db);
  }

  createBackup(destinationPath: string): { destinationPath: string; bytes: number; integrityOk: boolean } {
    return backupSqliteDatabaseFile(this.db, destinationPath);
  }

  checkHealth(): { healthy: boolean; path: string; schemaVersion?: number; error?: string } {
    try {
      this.db.prepare("SELECT 1 AS ok").get();
      return { healthy: true, path: this.dbPath, schemaVersion: this.getSchemaVersion() };
    } catch (err) {
      return {
        healthy: false,
        path: this.dbPath,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  getDatabaseHandle(): DatabaseSync {
    return this.db;
  }

  close(): void {
    this.db.close();
  }
}

const globalKey = "__resagent_sqlite_repo__";
const g = globalThis as Record<string, unknown>;

export function getResearchRepository(): ResearchRepository {
  if (!g[globalKey]) {
    g[globalKey] = new SqliteResearchRepository();
  }
  return g[globalKey] as ResearchRepository;
}

export function setResearchRepositoryForTest(repo: ResearchRepository | null): void {
  g[globalKey] = repo;
}
