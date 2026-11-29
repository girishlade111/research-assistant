import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  KnowledgeBaseRecord,
  KnowledgeCitationRecord,
  KnowledgeDocumentRecord,
  KnowledgeRetrievalTrace,
  KnowledgeSearchHit,
  KnowledgeSourceType,
  RetrievalStrategy,
} from "../../core/knowledge";
import { ResearchError } from "../errors";
import { estimateTokensConservative } from "../context-builder";
import { generateEmbeddings, isEmbeddingConfiguredForActor } from "./embeddings";
import { rerankRetrievalCandidates } from "./rerank";
import {
  SqliteKnowledgeRepository,
  mapKnowledgeChunkRow,
  mapKnowledgeDocumentRow,
  supportsFts5Table,
} from "./repository";
import { SqliteVectorStore } from "./vector-store";

export interface KnowledgeSearchOptions {
  query: string;
  kbIds?: string[];
  workspaceId?: string;
  projectId?: string;
  documentIds?: string[];
  strategy?: RetrievalStrategy;
  topK?: number;
  minScore?: number;
  sourceType?: KnowledgeSourceType;
  language?: string;
  dateFrom?: string;
  dateTo?: string;
  includeArchived?: boolean;
  rerankMode?: "deterministic" | "none" | "external_optional";
  neighborWindow?: number;
  allowPaidEmbeddingQuery?: boolean;
  conversationId?: string;
  researchId?: string;
  signal?: AbortSignal;
}

export interface KnowledgeSearchResult {
  hits: KnowledgeSearchHit[];
  trace: KnowledgeRetrievalTrace;
}

// Bounded FIFO query embedding cache per (ownerScope + fingerprint + query)
const queryEmbeddingCache = new Map<string, { vector: number[]; cachedAt: number }>();
const MAX_QUERY_CACHE = 80;
const QUERY_CACHE_TTL_MS = 10 * 60_000;

function sanitizeFtsQueryTerms(raw: string): { ftsQuery: string; tokens: string[] } {
  const tokens = Array.from(
    new Set(
      raw
        .toLowerCase()
        .replace(/[^\p{L}\p{N}_-]+/gu, " ")
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 12);

  if (tokens.length === 0) {
    return { ftsQuery: "", tokens: [] };
  }
  const ftsQuery = tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR ");
  return { ftsQuery, tokens };
}

function buildSnippet(text: string, query: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return "";
  const terms = sanitizeFtsQueryTerms(query).tokens;
  const lower = clean.toLowerCase();
  let firstIdx = -1;
  for (const t of terms) {
    const idx = lower.indexOf(t);
    if (idx >= 0 && (firstIdx === -1 || idx < firstIdx)) firstIdx = idx;
  }
  if (firstIdx < 0) return clean.slice(0, 220);
  const start = Math.max(0, firstIdx - 50);
  const end = Math.min(clean.length, firstIdx + 170);
  return `${start > 0 ? "..." : ""}${clean.slice(start, end)}${end < clean.length ? "..." : ""}`;
}

function buildDocFilterClauses(
  options: KnowledgeSearchOptions,
  alias: string
): { sql: string[]; args: string[] } {
  const sql: string[] = [];
  const args: string[] = [];
  if (!options.includeArchived) {
    sql.push(`${alias}.extraction_status != 'ARCHIVED'`);
  }
  if (options.documentIds && options.documentIds.length > 0) {
    const ph = options.documentIds.map(() => "?").join(", ");
    sql.push(`${alias}.id IN (${ph})`);
    args.push(...options.documentIds);
  }
  if (options.sourceType) {
    sql.push(`${alias}.source_type = ?`);
    args.push(options.sourceType);
  }
  if (options.language) {
    sql.push(`${alias}.language = ?`);
    args.push(options.language);
  }
  if (options.dateFrom) {
    sql.push(`${alias}.created_at >= ?`);
    args.push(options.dateFrom);
  }
  if (options.dateTo) {
    sql.push(`${alias}.created_at <= ?`);
    args.push(options.dateTo);
  }
  return { sql, args };
}

export function searchKnowledgeKeyword(
  actor: AuthenticatedActor,
  kbs: KnowledgeBaseRecord[],
  options: KnowledgeSearchOptions,
  db: DatabaseSync
): KnowledgeSearchHit[] {
  if (kbs.length === 0) return [];
  const { ftsQuery, tokens } = sanitizeFtsQueryTerms(options.query);
  if (tokens.length === 0) return [];

  const kbIds = kbs.map((k) => k.id);
  const kbPh = kbIds.map(() => "?").join(", ");
  const docFilters = buildDocFilterClauses(options, "d");
  const candidateLimit = Math.max(20, Math.min(80, (options.topK ?? 6) * 4));
  const hasFts = supportsFts5Table(db);

  if (hasFts && ftsQuery) {
    try {
      const clauses = [
        "knowledge_chunks_fts MATCH ?",
        "c.owner_scope = ?",
        `c.kb_id IN (${kbPh})`,
        "d.active_revision = c.revision",
        ...docFilters.sql,
      ];
      const args: Array<string | number> = [
        ftsQuery,
        actor.ownerScope,
        ...kbIds,
        ...docFilters.args,
        candidateLimit,
      ];
      const rows = db
        .prepare(
          `SELECT c.*, d.id AS d_id, d.kb_id AS d_kb_id, d.title AS d_title, d.source_type AS d_source_type,
                  d.source_url AS d_source_url, d.active_revision AS d_active_rev,
                  d.embedding_status AS d_emb_status, d.embedding_fingerprint AS d_emb_fp,
                  bm25(knowledge_chunks_fts) AS rank_score
           FROM knowledge_chunks_fts
           INNER JOIN knowledge_chunks c ON c.id = knowledge_chunks_fts.chunk_id
           INNER JOIN knowledge_documents d ON d.id = c.document_id
           WHERE ${clauses.join(" AND ")}
           ORDER BY rank_score ASC
           LIMIT ?`
        )
        .all(...args) as Array<Record<string, unknown>>;

      if (rows.length > 0) {
        return rows.map((r) => {
          const rawBm25 = Number(r.rank_score ?? 0);
          // SQLite FTS5 bm25() returns negative scores where more negative = better match
          const normScore = Number((1 / (1 + Math.exp(rawBm25 / 3))).toFixed(4));
          return {
            chunk: mapKnowledgeChunkRow(r),
            document: {
              id: String(r.d_id),
              kbId: String(r.d_kb_id),
              title: String(r.d_title),
              sourceType: String(r.d_source_type) as KnowledgeDocumentRecord["sourceType"],
              ...(r.d_source_url ? { sourceUrl: String(r.d_source_url) } : {}),
              activeRevision: Number(r.d_active_rev ?? 1),
              embeddingStatus: String(r.d_emb_status) as KnowledgeDocumentRecord["embeddingStatus"],
              ...(r.d_emb_fp ? { embeddingFingerprint: String(r.d_emb_fp) } : {}),
            },
            score: normScore,
            keywordScore: normScore,
            snippet: buildSnippet(String(r.original_text), options.query),
            matchedBy: "keyword",
          };
        });
      }
    } catch {
      // Fallback cleanly below if FTS match parser encounters edge punctuation
    }
  }

  // Bounded SQLite token-match fallback (no raw SQL error exposure, strictly scoped)
  const tokenClauses = tokens
    .slice(0, 5)
    .map(() => "(LOWER(c.original_text) LIKE ? OR LOWER(d.title) LIKE ?)");
  const tokenArgs: string[] = [];
  for (const t of tokens.slice(0, 5)) {
    const like = `%${t}%`;
    tokenArgs.push(like, like);
  }
  const clauses = [
    "c.owner_scope = ?",
    `c.kb_id IN (${kbPh})`,
    "d.active_revision = c.revision",
    `(${tokenClauses.join(" OR ")})`,
    ...docFilters.sql,
  ];
  const args: Array<string | number> = [
    actor.ownerScope,
    ...kbIds,
    ...tokenArgs,
    ...docFilters.args,
    candidateLimit,
  ];

  const rows = db
    .prepare(
      `SELECT c.*, d.id AS d_id, d.kb_id AS d_kb_id, d.title AS d_title, d.source_type AS d_source_type,
              d.source_url AS d_source_url, d.active_revision AS d_active_rev,
              d.embedding_status AS d_emb_status, d.embedding_fingerprint AS d_emb_fp
       FROM knowledge_chunks c
       INNER JOIN knowledge_documents d ON d.id = c.document_id
       WHERE ${clauses.join(" AND ")}
       LIMIT ?`
    )
    .all(...args) as Array<Record<string, unknown>>;

  return rows
    .map((r) => {
      const textLower = String(r.normalized_text || r.original_text).toLowerCase();
      const titleLower = String(r.d_title).toLowerCase();
      let hitsCount = 0;
      for (const t of tokens) {
        if (textLower.includes(t)) hitsCount += 1;
        if (titleLower.includes(t)) hitsCount += 0.5;
      }
      const score = Number(Math.min(1, hitsCount / Math.max(1, tokens.length)).toFixed(4));
      return {
        chunk: mapKnowledgeChunkRow(r),
        document: {
          id: String(r.d_id),
          kbId: String(r.d_kb_id),
          title: String(r.d_title),
          sourceType: String(r.d_source_type) as KnowledgeDocumentRecord["sourceType"],
          ...(r.d_source_url ? { sourceUrl: String(r.d_source_url) } : {}),
          activeRevision: Number(r.d_active_rev ?? 1),
          embeddingStatus: String(r.d_emb_status) as KnowledgeDocumentRecord["embeddingStatus"],
          ...(r.d_emb_fp ? { embeddingFingerprint: String(r.d_emb_fp) } : {}),
        },
        score,
        keywordScore: score,
        snippet: buildSnippet(String(r.original_text), options.query),
        matchedBy: "keyword" as const,
      };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score);
}

async function getQueryVectorForSpace(params: {
  actor: AuthenticatedActor;
  providerId: string;
  modelId: string;
  fingerprint: string;
  query: string;
  allowPaidEmbeddingQuery?: boolean;
  signal?: AbortSignal;
}): Promise<number[]> {
  const cacheKey = `${params.actor.ownerScope}|${params.fingerprint}|${params.query.trim().toLowerCase()}`;
  const cached = queryEmbeddingCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < QUERY_CACHE_TTL_MS) {
    return cached.vector;
  }

  const res = await generateEmbeddings({
    actor: params.actor,
    providerId: params.providerId as Parameters<typeof generateEmbeddings>[0]["providerId"],
    modelId: params.modelId,
    texts: [params.query],
    purpose: "query",
    allowPaidEmbedding: params.allowPaidEmbeddingQuery,
    signal: params.signal,
  });

  const vector = res.vectors[0];
  if (queryEmbeddingCache.size >= MAX_QUERY_CACHE) {
    const oldestKey = queryEmbeddingCache.keys().next().value;
    if (oldestKey) queryEmbeddingCache.delete(oldestKey);
  }
  queryEmbeddingCache.set(cacheKey, { vector, cachedAt: Date.now() });
  return vector;
}

/**
 * Semantic search grouped cleanly by compatible embedding space.
 * Never compares raw cosine scores across incompatible models directly; uses RRF when combining spaces.
 */
export async function searchKnowledgeSemantic(
  actor: AuthenticatedActor,
  kbs: KnowledgeBaseRecord[],
  options: KnowledgeSearchOptions,
  db: DatabaseSync
): Promise<{ hits: KnowledgeSearchHit[]; available: boolean; unavailableReason?: string }> {
  const vectorStore = new SqliteVectorStore(db);

  // Group authorized KBs having active vectors by compatible embedding fingerprint
  const groups = new Map<
    string,
    { providerId: string; modelId: string; fingerprint: string; kbIds: string[] }
  >();

  for (const kb of kbs) {
    const pId = kb.embeddingConfig.providerId;
    const mId = kb.embeddingConfig.modelId;
    if (!pId || !mId) continue;
    const fp = kb.embeddingConfig.fingerprint ?? `${pId}:${mId}`;

    // Verify stored embeddings exist for this KB with this fingerprint
    const hasVec = db
      .prepare(
        "SELECT 1 FROM knowledge_embeddings WHERE owner_scope = ? AND kb_id = ? AND fingerprint = ? LIMIT 1"
      )
      .get(actor.ownerScope, kb.id, fp);
    if (!hasVec) continue;

    const cfg = isEmbeddingConfiguredForActor(actor, pId, mId);
    if (!cfg.configured) continue;

    const grp = groups.get(fp) ?? {
      providerId: pId,
      modelId: mId,
      fingerprint: fp,
      kbIds: [],
    };
    grp.kbIds.push(kb.id);
    groups.set(fp, grp);
  }

  if (groups.size === 0) {
    return {
      hits: [],
      available: false,
      unavailableReason:
        "No compatible configured embedding provider or indexed vector store available for selected knowledge bases.",
    };
  }

  const perSpaceRankedLists: Array<Array<{ chunkId: string; score: number }>> = [];
  const docFilterClause = buildDocFilterClauses(options, "d");
  const eligibleDocIds = (() => {
    if (docFilterClause.sql.length === 0) return options.documentIds;
    const kbIdsAll = kbs.map((k) => k.id);
    const kbPh = kbIdsAll.map(() => "?").join(", ");
    const rows = db
      .prepare(
        `SELECT d.id FROM knowledge_documents d
         WHERE d.owner_scope = ? AND d.kb_id IN (${kbPh}) AND ${docFilterClause.sql.join(" AND ")}`
      )
      .all(actor.ownerScope, ...kbIdsAll, ...docFilterClause.args) as Array<{ id: string }>;
    return rows.map((r) => r.id);
  })();

  if (eligibleDocIds && eligibleDocIds.length === 0) {
    return { hits: [], available: true };
  }

  for (const grp of groups.values()) {
    const qVec = await getQueryVectorForSpace({
      actor,
      providerId: grp.providerId,
      modelId: grp.modelId,
      fingerprint: grp.fingerprint,
      query: options.query,
      allowPaidEmbeddingQuery: options.allowPaidEmbeddingQuery,
      signal: options.signal,
    });
    const nearest = vectorStore.searchNearest({
      ownerScope: actor.ownerScope,
      kbIds: grp.kbIds,
      fingerprint: grp.fingerprint,
      queryVector: qVec,
      topK: Math.max(10, (options.topK ?? 6) * 3),
      minScore: options.minScore,
      documentIds: eligibleDocIds,
    });
    perSpaceRankedLists.push(nearest.map((n) => ({ chunkId: n.chunkId, score: n.score })));
  }

  // Combine per-space ranks safely via RRF if >1 space; preserve raw cosine if 1 space
  const finalScores = new Map<string, { score: number; rawSemanticScore: number }>();
  if (perSpaceRankedLists.length === 1) {
    for (const item of perSpaceRankedLists[0]) {
      finalScores.set(item.chunkId, {
        score: Number(item.score.toFixed(4)),
        rawSemanticScore: Number(item.score.toFixed(4)),
      });
    }
  } else {
    const kRrf = 60;
    for (const list of perSpaceRankedLists) {
      list.forEach((item, idx) => {
        const contrib = 1 / (kRrf + idx + 1);
        const cur = finalScores.get(item.chunkId);
        finalScores.set(item.chunkId, {
          score: Number(((cur?.score ?? 0) + contrib).toFixed(6)),
          rawSemanticScore: Math.max(cur?.rawSemanticScore ?? 0, Number(item.score.toFixed(4))),
        });
      });
    }
  }

  const chunkIds = Array.from(finalScores.keys());
  if (chunkIds.length === 0) {
    return { hits: [], available: true };
  }

  const ph = chunkIds.map(() => "?").join(", ");
  const rows = db
    .prepare(
      `SELECT c.*, d.id AS d_id, d.kb_id AS d_kb_id, d.title AS d_title, d.source_type AS d_source_type,
              d.source_url AS d_source_url, d.active_revision AS d_active_rev,
              d.embedding_status AS d_emb_status, d.embedding_fingerprint AS d_emb_fp
       FROM knowledge_chunks c
       INNER JOIN knowledge_documents d ON d.id = c.document_id
       WHERE c.owner_scope = ? AND c.id IN (${ph})`
    )
    .all(actor.ownerScope, ...chunkIds) as Array<Record<string, unknown>>;

  const hits: KnowledgeSearchHit[] = rows
    .map((r) => {
      const ch = mapKnowledgeChunkRow(r);
      const sc = finalScores.get(ch.id)!;
      const doc = mapKnowledgeDocumentRow({
        id: r.d_id,
        kb_id: r.d_kb_id,
        owner_scope: actor.ownerScope,
        source_type: r.d_source_type,
        title: r.d_title,
        content_hash: "",
        active_revision: r.d_active_rev,
        source_url: r.d_source_url,
        extraction_status: "READY",
        keyword_status: "READY",
        embedding_status: r.d_emb_status,
        embedding_fingerprint: r.d_emb_fp,
        created_at: ch.createdAt,
        updated_at: ch.createdAt,
      });
      return {
        chunk: ch,
        document: {
          id: doc.id,
          kbId: doc.kbId,
          title: doc.title,
          sourceType: doc.sourceType,
          sourceUrl: doc.sourceUrl,
          activeRevision: doc.activeRevision,
          embeddingStatus: doc.embeddingStatus,
          embeddingFingerprint: doc.embeddingFingerprint,
        },
        score: sc.score,
        semanticScore: sc.rawSemanticScore,
        snippet: buildSnippet(ch.originalText, options.query),
        matchedBy: "semantic" as const,
      };
    })
    .sort((a, b) => b.score - a.score);

  return { hits, available: true };
}

export async function searchKnowledge(
  actor: AuthenticatedActor,
  options: KnowledgeSearchOptions,
  db?: DatabaseSync
): Promise<KnowledgeSearchResult> {
  const startedAt = Date.now();
  const repo = new SqliteKnowledgeRepository(db);
  const kbs = repo.resolveAuthorizedKbIds(actor, {
    kbIds: options.kbIds,
    workspaceId: options.workspaceId,
    projectId: options.projectId,
    includeArchived: options.includeArchived,
  });

  const requestedStrategy: RetrievalStrategy = options.strategy ?? "auto";
  const topK = Math.max(1, Math.min(30, options.topK ?? 6));
  const kbIds = kbs.map((k) => k.id);
  const traceId = `ktr_${randomUUID().replace(/-/g, "").slice(0, 12)}`;

  if (kbs.length === 0) {
    return {
      hits: [],
      trace: {
        traceId,
        requestedStrategy,
        actualStrategy: "keyword",
        kbIdsSearched: [],
        documentsSearched: 0,
        retrievedChunkCount: 0,
        selectedChunkCount: 0,
        omittedChunkCount: 0,
        estimatedContextTokens: 0,
        embeddingAvailable: false,
        embeddingFallbackReason: "No authorized knowledge bases selected",
        rerankMode: options.rerankMode ?? "deterministic",
        durationMs: Math.max(1, Date.now() - startedAt),
        truncationWarnings: [],
        citations: [],
      },
    };
  }

  let actualStrategy: "keyword" | "semantic" | "hybrid" = "keyword";
  let embeddingAvailable = false;
  let embeddingFallbackReason: string | undefined;
  let candidateHits: KnowledgeSearchHit[] = [];

  if (requestedStrategy === "keyword") {
    candidateHits = searchKnowledgeKeyword(actor, kbs, options, repo.db);
    actualStrategy = "keyword";
  } else {
    let semanticResult: {
      hits: KnowledgeSearchHit[];
      available: boolean;
      unavailableReason?: string;
    } = { hits: [], available: false, unavailableReason: "Embeddings unavailable" };

    try {
      semanticResult = await searchKnowledgeSemantic(actor, kbs, options, repo.db);
    } catch (err) {
      if (requestedStrategy === "semantic" && err instanceof ResearchError && err.kind === "invalid_request") {
        // Surface incompatible dimension / model errors loudly rather than hiding them
        throw err;
      }
      semanticResult = {
        hits: [],
        available: false,
        unavailableReason: err instanceof Error ? err.message : "Semantic search unavailable",
      };
    }

    embeddingAvailable = semanticResult.available;
    embeddingFallbackReason = semanticResult.unavailableReason;

    if (requestedStrategy === "semantic") {
      if (!semanticResult.available) {
        throw new ResearchError(
          semanticResult.unavailableReason || "Semantic retrieval unavailable without configured embeddings",
          "invalid_request",
          { statusCode: 400, retryable: false }
        );
      }
      actualStrategy = "semantic";
      candidateHits = semanticResult.hits;
    } else {
      // hybrid or auto: combine keyword + semantic with Reciprocal Rank Fusion when semantic succeeded
      const kwHits = searchKnowledgeKeyword(actor, kbs, options, repo.db);
      if (semanticResult.available && semanticResult.hits.length > 0) {
        actualStrategy = "hybrid";
        const kRrf = 60;
        const hitById = new Map<string, KnowledgeSearchHit>();
        const rrfScore = new Map<string, number>();

        kwHits.forEach((h, idx) => {
          hitById.set(h.chunk.id, { ...h });
          rrfScore.set(h.chunk.id, (rrfScore.get(h.chunk.id) ?? 0) + 1 / (kRrf + idx + 1));
        });
        semanticResult.hits.forEach((h, idx) => {
          const existing = hitById.get(h.chunk.id);
          if (existing) {
            hitById.set(h.chunk.id, {
              ...existing,
              semanticScore: h.semanticScore,
              matchedBy: "hybrid",
            });
          } else {
            hitById.set(h.chunk.id, { ...h });
          }
          rrfScore.set(h.chunk.id, (rrfScore.get(h.chunk.id) ?? 0) + 1 / (kRrf + idx + 1));
        });

        candidateHits = Array.from(hitById.values())
          .map((h) => ({
            ...h,
            score: Number(((rrfScore.get(h.chunk.id) ?? 0) * 30).toFixed(4)),
          }))
          .sort((a, b) => b.score - a.score);
      } else {
        actualStrategy = "keyword";
        candidateHits = kwHits;
      }
    }
  }

  const rerankMode = options.rerankMode ?? "deterministic";
  const reranked = await rerankRetrievalCandidates({
    query: options.query,
    hits: candidateHits,
    topK,
    diversifyByDocument: true,
    maxChunksPerDocument: 3,
    mode: rerankMode,
    signal: options.signal,
  });

  const citations: KnowledgeCitationRecord[] = reranked.map((h, idx) => ({
    citationId: `kcit_${randomUUID().replace(/-/g, "").slice(0, 10)}`,
    label: `K${idx + 1}`,
    kbId: h.chunk.kbId,
    documentId: h.chunk.documentId,
    revision: h.chunk.revision,
    chunkId: h.chunk.id,
    sourceTitle: h.document.title,
    sourceUrl: h.document.sourceUrl,
    pageNumber: h.chunk.pageNumber,
    sectionPath: h.chunk.sectionPath,
    quote: h.chunk.originalText.slice(0, 280),
    offsetStart: h.chunk.offsetStart,
    offsetEnd: h.chunk.offsetEnd,
    stale: h.chunk.revision !== h.document.activeRevision,
  }));

  const documentsSearched = Number(
    (
      repo.db
        .prepare(
          `SELECT COUNT(*) AS cnt FROM knowledge_documents
           WHERE owner_scope = ? AND kb_id IN (${kbIds.map(() => "?").join(", ")}) AND extraction_status != 'ARCHIVED'`
        )
        .get(actor.ownerScope, ...kbIds) as { cnt?: number } | undefined
    )?.cnt ?? 0
  );

  const estimatedContextTokens = reranked.reduce(
    (sum, h) => sum + estimateTokensConservative(h.chunk.originalText),
    0
  );
  const durationMs = Math.max(1, Date.now() - startedAt);

  const trace: KnowledgeRetrievalTrace = {
    traceId,
    requestedStrategy,
    actualStrategy,
    kbIdsSearched: kbIds,
    documentsSearched,
    retrievedChunkCount: candidateHits.length,
    selectedChunkCount: reranked.length,
    omittedChunkCount: Math.max(0, candidateHits.length - reranked.length),
    estimatedContextTokens,
    embeddingAvailable,
    embeddingFallbackReason,
    rerankMode,
    durationMs,
    truncationWarnings: [],
    citations,
  };

  // Persist bounded retrieval trace (never logs massive raw document text)
  try {
    repo.db
      .prepare(
        `INSERT INTO knowledge_retrieval_events (
          id, owner_scope, conversation_id, research_id, kb_ids_json,
          requested_strategy, actual_strategy, query_preview, retrieved_count, selected_count,
          duration_ms, citations_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        traceId,
        actor.ownerScope,
        options.conversationId ?? null,
        options.researchId ?? null,
        JSON.stringify(kbIds),
        requestedStrategy,
        actualStrategy,
        options.query.slice(0, 140),
        candidateHits.length,
        reranked.length,
        durationMs,
        JSON.stringify(citations.map((c) => ({ citationId: c.citationId, documentId: c.documentId, chunkId: c.chunkId, revision: c.revision }))),
        new Date().toISOString()
      );
  } catch {
    // non-fatal
  }

  return { hits: reranked, trace };
}
