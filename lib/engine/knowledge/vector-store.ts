import type { DatabaseSync } from "node:sqlite";
import type { VectorStoreBackend } from "../../core/knowledge";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";

export const VECTOR_STORE_LIMITS = {
  minDimensions: 8,
  maxDimensions: 4096,
  maxScanCandidates: 2500,
  maxTopK: 50,
} as const;

function getDbHandle(db?: DatabaseSync): DatabaseSync {
  if (db) return db;
  const repo = getResearchRepository() as unknown as {
    getDatabaseHandle?: () => DatabaseSync;
  };
  if (typeof repo?.getDatabaseHandle !== "function") {
    throw new ResearchError("SQLite repository unavailable", "persistence_failure");
  }
  return repo.getDatabaseHandle();
}

export function encodeFloat32Vector(vector: number[]): {
  blob: Buffer;
  dimensions: number;
  norm: number;
} {
  if (
    !Array.isArray(vector) ||
    vector.length < VECTOR_STORE_LIMITS.minDimensions ||
    vector.length > VECTOR_STORE_LIMITS.maxDimensions
  ) {
    throw new ResearchError(
      `Invalid vector dimensions (${Array.isArray(vector) ? vector.length : 0})`,
      "invalid_request",
      { statusCode: 400, retryable: false }
    );
  }

  const f32 = new Float32Array(vector.length);
  let sumSq = 0;
  for (let i = 0; i < vector.length; i++) {
    const val = vector[i];
    if (typeof val !== "number" || !Number.isFinite(val)) {
      throw new ResearchError(
        `Non-finite vector component at index ${i}`,
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }
    f32[i] = val;
    sumSq += val * val;
  }

  const norm = Math.sqrt(sumSq);
  const blob = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
  return { blob, dimensions: vector.length, norm };
}

export function decodeFloat32Vector(blob: Uint8Array, expectedDimensions: number): Float32Array {
  const byteLength = expectedDimensions * 4;
  if (blob.byteLength !== byteLength) {
    throw new ResearchError("Stored vector BLOB length mismatch", "persistence_failure", {
      retryable: false,
    });
  }
  const copy = new Uint8Array(blob.byteLength);
  copy.set(blob);
  return new Float32Array(copy.buffer);
}

export function computeCosineSimilarity(
  a: Float32Array | number[],
  aNorm: number,
  b: Float32Array | number[],
  bNorm: number
): number {
  if (a.length !== b.length || aNorm <= 0 || bNorm <= 0) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  const score = dot / (aNorm * bNorm);
  if (!Number.isFinite(score)) return 0;
  return Math.max(-1, Math.min(1, score));
}

/**
 * Bounded exact cosine vector search stored inside SQLite Float32 BLOB columns.
 * Always filters by ownerScope, authorized kbIds, and compatible embedding fingerprint
 * prior to scanning up to `VECTOR_STORE_LIMITS.maxScanCandidates` candidates.
 *
 * NOTE: This is NOT an ANN index; large corpora belong in pgvector/Qdrant in Phase 10.
 */
export class SqliteVectorStore implements VectorStoreBackend {
  readonly backendId = "sqlite_float32_exact_scan";
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = getDbHandle(db);
  }

  upsertVectors(params: {
    ownerScope: string;
    kbId: string;
    documentId: string;
    revision: number;
    providerId: string;
    modelId: string;
    fingerprint: string;
    items: Array<{ chunkId: string; chunkHash?: string; vector: number[] }>;
  }): number {
    if (params.items.length === 0) return 0;
    const now = new Date().toISOString();
    let expectedDim: number | null = null;

    const stmt = this.db.prepare(`
      INSERT OR REPLACE INTO knowledge_embeddings (
        chunk_id, kb_id, document_id, owner_scope, revision, chunk_hash,
        provider_id, model_id, fingerprint, dimensions, vector_blob, norm, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let inserted = 0;
    for (const item of params.items) {
      const encoded = encodeFloat32Vector(item.vector);
      if (expectedDim === null) {
        expectedDim = encoded.dimensions;
      } else if (encoded.dimensions !== expectedDim) {
        throw new ResearchError(
          `Inconsistent batch vector dimensions: expected ${expectedDim}, got ${encoded.dimensions}`,
          "invalid_request",
          { statusCode: 400, retryable: false }
        );
      }

      stmt.run(
        item.chunkId,
        params.kbId,
        params.documentId,
        params.ownerScope,
        params.revision,
        item.chunkHash ?? "",
        params.providerId,
        params.modelId,
        params.fingerprint,
        encoded.dimensions,
        encoded.blob,
        encoded.norm,
        now
      );
      inserted += 1;
    }

    return inserted;
  }

  findExistingVectorsByChunkHash(params: {
    ownerScope: string;
    fingerprint: string;
    chunkHashes: string[];
  }): Map<string, { dimensions: number; blob: Buffer; norm: number }> {
    const result = new Map<string, { dimensions: number; blob: Buffer; norm: number }>();
    const uniqueHashes = Array.from(new Set(params.chunkHashes.filter(Boolean))).slice(0, 200);
    if (uniqueHashes.length === 0) return result;

    const placeholders = uniqueHashes.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT chunk_hash, dimensions, vector_blob, norm
         FROM knowledge_embeddings
         WHERE owner_scope = ? AND fingerprint = ? AND chunk_hash IN (${placeholders})
         LIMIT 400`
      )
      .all(params.ownerScope, params.fingerprint, ...uniqueHashes) as Array<Record<string, unknown>>;

    for (const r of rows) {
      const hash = String(r.chunk_hash ?? "");
      if (!hash || result.has(hash) || !(r.vector_blob instanceof Uint8Array)) continue;
      result.set(hash, {
        dimensions: Number(r.dimensions),
        blob: Buffer.from(r.vector_blob),
        norm: Number(r.norm),
      });
    }
    return result;
  }

  detectIncompatibleFingerprints(params: {
    ownerScope: string;
    kbIds: string[];
    expectedFingerprint: string;
  }): Array<{ kbId: string; foundFingerprint: string; dimensions: number }> {
    if (params.kbIds.length === 0) return [];
    const ph = params.kbIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(
        `SELECT DISTINCT kb_id, fingerprint, dimensions
         FROM knowledge_embeddings
         WHERE owner_scope = ? AND kb_id IN (${ph}) AND fingerprint != ?`
      )
      .all(params.ownerScope, ...params.kbIds, params.expectedFingerprint) as Array<
      Record<string, unknown>
    >;
    return rows.map((r) => ({
      kbId: String(r.kb_id),
      foundFingerprint: String(r.fingerprint),
      dimensions: Number(r.dimensions),
    }));
  }

  searchNearest(params: {
    ownerScope: string;
    kbIds: string[];
    fingerprint: string;
    queryVector: number[];
    topK: number;
    minScore?: number;
    maxCandidates?: number;
    documentIds?: string[];
  }): Array<{ chunkId: string; kbId: string; documentId: string; score: number }> {
    if (params.kbIds.length === 0) return [];
    const qEncoded = encodeFloat32Vector(params.queryVector);
    const qVec = new Float32Array(params.queryVector);
    const safeTopK = Math.max(1, Math.min(VECTOR_STORE_LIMITS.maxTopK, params.topK));
    const candidateCap = Math.max(
      safeTopK,
      Math.min(VECTOR_STORE_LIMITS.maxScanCandidates, params.maxCandidates ?? VECTOR_STORE_LIMITS.maxScanCandidates)
    );
    const minScore = params.minScore ?? -1;

    const kbPh = params.kbIds.map(() => "?").join(", ");
    const clauses = [
      "e.owner_scope = ?",
      `e.kb_id IN (${kbPh})`,
      "e.fingerprint = ?",
      "e.dimensions = ?",
      "d.active_revision = e.revision",
      "d.extraction_status != 'ARCHIVED'",
    ];
    const args: Array<string | number> = [
      params.ownerScope,
      ...params.kbIds,
      params.fingerprint,
      qEncoded.dimensions,
    ];

    if (params.documentIds && params.documentIds.length > 0) {
      const docPh = params.documentIds.map(() => "?").join(", ");
      clauses.push(`e.document_id IN (${docPh})`);
      args.push(...params.documentIds);
    }

    // Verify if there are vectors in this KB for the same fingerprint with incompatible dimensions
    const dimMismatchRow = this.db
      .prepare(
        `SELECT dimensions FROM knowledge_embeddings
         WHERE owner_scope = ? AND kb_id IN (${kbPh}) AND fingerprint = ? AND dimensions != ?
         LIMIT 1`
      )
      .get(params.ownerScope, ...params.kbIds, params.fingerprint, qEncoded.dimensions) as
      | { dimensions?: number }
      | undefined;

    if (dimMismatchRow) {
      throw new ResearchError(
        `Incompatible vector dimensions: query has ${qEncoded.dimensions}, stored index has ${dimMismatchRow.dimensions}`,
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    args.push(candidateCap);

    const rows = this.db
      .prepare(
        `SELECT e.chunk_id, e.kb_id, e.document_id, e.dimensions, e.vector_blob, e.norm
         FROM knowledge_embeddings e
         INNER JOIN knowledge_documents d ON d.id = e.document_id
         WHERE ${clauses.join(" AND ")}
         LIMIT ?`
      )
      .all(...args) as Array<Record<string, unknown>>;

    const scored: Array<{ chunkId: string; kbId: string; documentId: string; score: number }> = [];
    for (const r of rows) {
      if (!(r.vector_blob instanceof Uint8Array)) continue;
      const vec = decodeFloat32Vector(r.vector_blob, Number(r.dimensions));
      const score = computeCosineSimilarity(qVec, qEncoded.norm, vec, Number(r.norm));
      if (score >= minScore) {
        scored.push({
          chunkId: String(r.chunk_id),
          kbId: String(r.kb_id),
          documentId: String(r.document_id),
          score,
        });
      }
    }

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, safeTopK);
  }

  deleteDocumentVectors(documentId: string): number {
    const res = this.db
      .prepare("DELETE FROM knowledge_embeddings WHERE document_id = ?")
      .run(documentId);
    return Number(res.changes ?? 0);
  }

  deleteKbVectors(kbId: string): number {
    const res = this.db
      .prepare("DELETE FROM knowledge_embeddings WHERE kb_id = ?")
      .run(kbId);
    return Number(res.changes ?? 0);
  }
}
