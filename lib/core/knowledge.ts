import type { AuthenticatedActor } from "./contracts";

export const KNOWLEDGE_SCOPES = ["personal", "workspace", "project"] as const;
export type KnowledgeScope = (typeof KNOWLEDGE_SCOPES)[number];

export const KNOWLEDGE_DOCUMENT_STATES = [
  "PENDING",
  "EXTRACTING",
  "CHUNKING",
  "INDEXING_KEYWORDS",
  "GENERATING_EMBEDDINGS",
  "READY",
  "PARTIAL",
  "FAILED",
  "BLOCKED",
  "STALE",
  "ARCHIVED",
] as const;
export type KnowledgeDocumentState = (typeof KNOWLEDGE_DOCUMENT_STATES)[number];

export const KNOWLEDGE_SOURCE_TYPES = [
  "upload",
  "attachment",
  "project_file",
  "project_note",
  "saved_source",
  "research_report",
  "research_evidence",
  "pasted_text",
  "manual_url",
  "connector",
] as const;
export type KnowledgeSourceType = (typeof KNOWLEDGE_SOURCE_TYPES)[number];

export const RETRIEVAL_STRATEGIES = ["keyword", "semantic", "hybrid", "auto"] as const;
export type RetrievalStrategy = (typeof RETRIEVAL_STRATEGIES)[number];

export const RAG_MODES = [
  "knowledge_only",
  "hybrid_chat",
  "project_knowledge",
  "document_compare",
  "multi_document_synthesis",
  "research_evidence",
  "connector_future",
] as const;
export type RagMode = (typeof RAG_MODES)[number];

export const KNOWLEDGE_ANALYSIS_OPERATIONS = [
  "summarize_doc",
  "summarize_multi",
  "compare_docs",
  "extract_concepts",
  "extract_definitions",
  "recurring_themes",
  "study_notes",
  "generate_questions",
  "structured_extract",
  "identify_disagreements",
  "literature_overview",
  "source_outline",
] as const;
export type KnowledgeAnalysisOperation = (typeof KNOWLEDGE_ANALYSIS_OPERATIONS)[number];

export const KNOWLEDGE_JOB_STATUSES = [
  "QUEUED",
  "RUNNING",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
  "CANCELLED",
] as const;
export type KnowledgeJobStatus = (typeof KNOWLEDGE_JOB_STATUSES)[number];

export interface KnowledgeEmbeddingConfig {
  providerId?: string;
  modelId?: string;
  fingerprint?: string;
  dimensions?: number;
  autoGenerate: boolean;
  batchSize: number;
}

export interface KnowledgeRetrievalConfig {
  defaultStrategy: RetrievalStrategy;
  topK: number;
  minScore: number;
  neighborWindow: number;
  diversifyByDocument: boolean;
  maxChunksPerDocument: number;
  rerankMode: "deterministic" | "none" | "external_optional";
}

export interface KnowledgeIngestionConfig {
  targetChunkTokens: number;
  maxChunkTokens: number;
  overlapTokens: number;
  minChunkTokens: number;
}

export interface KnowledgeBaseRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  scope: KnowledgeScope;
  workspaceId?: string;
  projectId?: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  tags: string[];
  favorite: boolean;
  archived: boolean;
  archivedAt?: string;
  embeddingConfig: KnowledgeEmbeddingConfig;
  retrievalConfig: KnowledgeRetrievalConfig;
  ingestionConfig: KnowledgeIngestionConfig;
  status: "active" | "indexing" | "partial" | "archived";
  documentCount: number;
  chunkCount: number;
  vectorCount: number;
  lastIndexedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeBaseStats {
  documentCount: number;
  readyDocumentCount: number;
  partialDocumentCount: number;
  failedDocumentCount: number;
  blockedDocumentCount: number;
  chunkCount: number;
  vectorCount: number;
  totalEstimatedTokens: number;
  totalSizeBytes: number;
  keywordReadyCount: number;
  semanticReadyCount: number;
}

export interface KnowledgeDocumentRecord {
  id: string;
  kbId: string;
  ownerScope: string;
  sourceType: KnowledgeSourceType;
  resourceRefId?: string;
  attachmentId?: string;
  projectId?: string;
  researchId?: string;
  title: string;
  fileName?: string;
  mimeType: string;
  sizeBytes: number;
  contentHash: string;
  activeRevision: number;
  sourceUrl?: string;
  language?: string;
  pageCount?: number;
  extractionStatus: KnowledgeDocumentState;
  keywordStatus: "PENDING" | "READY" | "FAILED";
  embeddingStatus: "NOT_CONFIGURED" | "PENDING" | "READY" | "PARTIAL" | "FAILED" | "STALE";
  embeddingFingerprint?: string;
  chunkCount: number;
  vectorCount: number;
  truncated: boolean;
  errorMessage?: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeDocumentVersionRecord {
  id: string;
  documentId: string;
  kbId: string;
  revision: number;
  contentHash: string;
  canonicalText: string;
  chunkCount: number;
  pageCount?: number;
  truncated: boolean;
  createdAt: string;
}

export interface KnowledgeChunkRecord {
  id: string;
  kbId: string;
  documentId: string;
  revision: number;
  chunkIndex: number;
  originalText: string;
  normalizedText: string;
  contentHash: string;
  offsetStart: number;
  offsetEnd: number;
  pageNumber?: number;
  sectionPath?: string;
  sourceTitle: string;
  sourceUrl?: string;
  estimatedTokens: number;
  createdAt: string;
}

export interface KnowledgeCitationRecord {
  citationId: string;
  label: string;
  kbId: string;
  documentId: string;
  revision: number;
  chunkId: string;
  sourceTitle: string;
  sourceUrl?: string;
  pageNumber?: number;
  sectionPath?: string;
  quote: string;
  offsetStart: number;
  offsetEnd: number;
  stale: boolean;
  unavailable?: boolean;
}

export interface KnowledgeSearchHit {
  chunk: KnowledgeChunkRecord;
  document: Pick<
    KnowledgeDocumentRecord,
    | "id"
    | "kbId"
    | "title"
    | "sourceType"
    | "sourceUrl"
    | "activeRevision"
    | "embeddingStatus"
    | "embeddingFingerprint"
  >;
  score: number;
  keywordScore?: number;
  semanticScore?: number;
  rerankScore?: number;
  snippet: string;
  matchedBy: "keyword" | "semantic" | "hybrid";
}

export interface KnowledgeRetrievalTrace {
  traceId: string;
  requestedStrategy: RetrievalStrategy;
  actualStrategy: "keyword" | "semantic" | "hybrid";
  kbIdsSearched: string[];
  documentsSearched: number;
  retrievedChunkCount: number;
  selectedChunkCount: number;
  omittedChunkCount: number;
  estimatedContextTokens: number;
  embeddingAvailable: boolean;
  embeddingFallbackReason?: string;
  rerankMode: "deterministic" | "none" | "external_optional";
  durationMs: number;
  truncationWarnings: string[];
  citations: KnowledgeCitationRecord[];
}

export interface KnowledgeIngestionJobRecord {
  id: string;
  kbId: string;
  documentId?: string;
  ownerScope: string;
  jobType: "ingest_document" | "reindex_document" | "reindex_kb" | "generate_embeddings";
  status: KnowledgeJobStatus;
  progress: number;
  totalItems: number;
  processedItems: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface KnowledgeActivityRecord {
  id: string;
  ownerScope: string;
  kbId: string;
  documentId?: string;
  actionType: string;
  summary: string;
  createdAt: string;
}

// ── Persistent AI Memory & Conversation Summaries ─────────────

export const MEMORY_CATEGORIES = [
  "user_preference",
  "user_fact",
  "communication_preference",
  "working_preference",
  "project_decision",
  "project_requirement",
  "research_preference",
  "research_methodology",
  "research_terminology",
  "reusable_context",
  "conversation_summary",
] as const;
export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number];

export const MEMORY_SCOPES = ["personal", "workspace", "project", "agent", "conversation"] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

export const MEMORY_ORIGINS = [
  "USER_CONFIRMED",
  "USER_CREATED",
  "AI_SUGGESTED",
  "IMPORTED",
  "SUMMARY_DERIVED",
] as const;
export type MemoryOrigin = (typeof MEMORY_ORIGINS)[number];

export const MEMORY_STATUSES = [
  "active",
  "suggested",
  "superseded",
  "archived",
  "deleted",
] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

export interface MemoryRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  scope: MemoryScope;
  workspaceId?: string;
  projectId?: string;
  agentId?: string;
  conversationId?: string;
  category: MemoryCategory;
  content: string;
  contentHash: string;
  origin: MemoryOrigin;
  confidence: number;
  reviewState: "confirmed" | "pending_review" | "rejected";
  status: MemoryStatus;
  pinned: boolean;
  sourceRef?: {
    conversationId?: string;
    branchId?: string;
    messageId?: string;
    projectId?: string;
    note?: string;
  };
  conflictGroupId?: string;
  supersedesId?: string;
  expiresAt?: string;
  lastUsedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryPreferences {
  memoryEnabled: boolean;
  projectMemoryEnabled: boolean;
  autoSuggestEnabled: boolean;
  defaultRetentionDays: number | null;
  preferredEmbeddingProvider?: string;
  preferredEmbeddingModel?: string;
  updatedAt?: string;
}

export interface ConversationSummaryRecord {
  id: string;
  ownerScope: string;
  conversationId: string;
  branchId: string;
  revision: number;
  messageStartSeq: number;
  messageEndSeq: number;
  messageCount: number;
  summaryMarkdown: string;
  modelUsed?: string;
  stale: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryRetrievalResult {
  memories: MemoryRecord[];
  foundCount: number;
  includedCount: number;
  omittedCount: number;
  estimatedTokens: number;
  conflictWarnings: string[];
  memoryEnabled: boolean;
}

export function createDefaultKnowledgeSettings(): {
  embeddingConfig: KnowledgeEmbeddingConfig;
  retrievalConfig: KnowledgeRetrievalConfig;
  ingestionConfig: KnowledgeIngestionConfig;
} {
  return {
    embeddingConfig: {
      autoGenerate: false,
      batchSize: 16,
    },
    retrievalConfig: {
      defaultStrategy: "auto",
      topK: 6,
      minScore: 0.05,
      neighborWindow: 1,
      diversifyByDocument: true,
      maxChunksPerDocument: 3,
      rerankMode: "deterministic",
    },
    ingestionConfig: {
      targetChunkTokens: 350,
      maxChunkTokens: 600,
      overlapTokens: 50,
      minChunkTokens: 40,
    },
  };
}

// ── Future Phase 6-10 Extension Contracts ──────────────────────

export interface ExternalConnectorSourceAdapter {
  readonly connectorKind:
    | "google_drive"
    | "notion"
    | "onedrive"
    | "sharepoint"
    | "github"
    | "slack";
  listSyncCandidates(params: {
    actor: AuthenticatedActor;
    connectorId: string;
    cursor?: string;
  }): Promise<{
    items: Array<{
      externalId: string;
      title: string;
      mimeType: string;
      updatedAt: string;
    }>;
    nextCursor?: string;
  }>;
  revokeAccess(params: { actor: AuthenticatedActor; connectorId: string }): Promise<void>;
}

export interface ExternalRerankerAdapter {
  readonly rerankerId: string;
  rerank(params: {
    query: string;
    passages: Array<{ id: string; text: string }>;
    topK: number;
    signal?: AbortSignal;
  }): Promise<Array<{ id: string; score: number }>>;
}

export interface VectorStoreBackend {
  readonly backendId: string;
  upsertVectors(params: {
    ownerScope: string;
    kbId: string;
    documentId: string;
    revision: number;
    providerId: string;
    modelId: string;
    fingerprint: string;
    items: Array<{ chunkId: string; vector: number[] }>;
  }): number;
  searchNearest(params: {
    ownerScope: string;
    kbIds: string[];
    fingerprint: string;
    queryVector: number[];
    topK: number;
    minScore?: number;
    maxCandidates?: number;
  }): Array<{ chunkId: string; kbId: string; documentId: string; score: number }>;
  deleteDocumentVectors(documentId: string): number;
  deleteKbVectors(kbId: string): number;
}

export interface AgentKnowledgeMemoryContext {
  allowedKbIds: string[];
  canReadMemory: boolean;
  canSuggestMemory: boolean;
  canWriteConfirmedMemory: boolean;
}
