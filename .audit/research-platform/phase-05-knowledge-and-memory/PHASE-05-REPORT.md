# ResAgent Phase 5 — Knowledge and Memory Implementation Report

## 1. Summary
Phase 5 implemented persistent Knowledge Bases, Reusable Multi-Source Ingestion & Background Indexing Jobs, Deterministic Offset/Structure-Preserving Chunking, Multi-Provider Embeddings, Lightweight SQLite Float32 Vector Store, FTS5 Keyword + Semantic + RRF Hybrid Retrieval, Deterministic Reranking, Grounded RAG Context & Citation Validation, Chat Knowledge-Only Mode, Deep Research KB Integration, Persistent Scoped AI Memory, and Branch-Isolated Conversation Summaries inside ResAgent on top of the Phase 1–4 SQLite (`node:sqlite`), ProviderGateway, and SSE orchestrator architecture:

1. **Shared Contracts, Zod Validation & Capability Matrix (`lib/core/knowledge.ts`, `lib/core/contracts.ts`, `lib/core/capabilities.ts`, `lib/engine/capabilities.ts`, `lib/core/projects.ts`, `lib/core/validation.ts`, `lib/engine/api/validation.ts`)**
   - Added browser-safe types for Knowledge Bases (`KNOWLEDGE_SCOPE_TYPES`, `KNOWLEDGE_SOURCE_TYPES`, `KNOWLEDGE_INDEX_STATUSES`, `KNOWLEDGE_RETRIEVAL_STRATEGIES`, `RAG_MODES`), Documents, Document Revisions, Offset/Page/Section-tracked Chunks, Embeddings, Ingestion Jobs, Retrieval Events, Activity Logs, Persistent AI Memory (`MEMORY_SCOPES`, `MEMORY_SOURCES`), Memory Preferences, Branch-Isolated Conversation Summaries, and future extension interfaces (`ExternalConnectorSourceAdapter`, `ExternalRerankerAdapter`, `VectorStoreBackend`, `AgentKnowledgeMemoryContext`).
   - Added optional `ProjectKnowledgePreferences` on `ProjectSettings` and `ProjectSettingsPatch`.
   - Activated granular Phase 5 capabilities (`knowledge_bases`, `knowledge_ingestion`, `knowledge_keyword_search`, `knowledge_hybrid_search`, `knowledge_chat_rag`, `memory_personal`, `memory_project`, `memory_suggestions`, `conversation_summaries` as `AVAILABLE` when DB is ready), truthfully reported `knowledge_embeddings` and `knowledge_semantic_search` as `NOT_CONFIGURED` vs `LIVE_VERIFICATION_DEFERRED` based on configured embedding providers/indexed vectors, reported `knowledge_research_rag` as `LIVE_VERIFICATION_DEFERRED`, and kept Phases 6–8 (`agents`, `skills`, `plugins`, `connectors`, `automations`) as `PLANNED`.
   - Extended `ResearchPostRequestSchema` with `knowledgeBaseIds`, `selectedDocumentIds`, `retrievalStrategy`, `ragMode`, `useMemory`, and `memoryScopeMode`.

2. **Database Schema Migration v7 (`lib/engine/run/migrations.ts`, `lib/engine/conversations/repository.ts`)**
   - Upgraded `LATEST_SCHEMA_VERSION` from `6` to `7` (`phase5_knowledge_and_memory`).
   - Added tables: `knowledge_bases`, `knowledge_documents`, `knowledge_document_versions`, `knowledge_chunks`, `knowledge_embeddings`, `knowledge_index_jobs`, `knowledge_retrieval_events`, `knowledge_activities`, `memory_preferences`, `memory_records`, `memory_embeddings`, and `conversation_summaries`.
   - Added optional FTS5 virtual table `knowledge_chunks_fts` (using `unicode61`) with graceful runtime fallback if unavailable.
   - Updated `SqliteConversationRepository` to mark branch `conversation_summaries.stale = 1` automatically when branch messages are appended or edited.

3. **Knowledge Ingestion, Chunking, Embeddings, Vector Store & Hybrid Retrieval (`lib/engine/knowledge/`)**
   - `lib/engine/knowledge/chunker.ts`: Deterministic `chunkDocumentText` preserving exact character offsets (`offsetStart`, `offsetEnd`), `[Page N]` markers, Markdown heading paths, and CSV header context.
   - `lib/engine/knowledge/vector-store.ts`: `SqliteVectorStore` implementing `VectorStoreBackend` with Float32 binary BLOB storage, cosine similarity ranking, vector space (`providerId`, `modelId`, `dimensions`) validation, and bounded candidate scans (`2500`).
   - `lib/engine/knowledge/embeddings.ts`: Embedding gateway (`generateEmbeddings`) supporting documented embedding APIs (`openai`, `gemini`, `nvidia`, `mistral`, `together`, `huggingface`, `ollama`, `lmstudio`, `custom_openai`) with encrypted BYOK credentials, `validateProviderBaseUrl` SSRF checks, paid-model fallback blocking, `usage_ledger` accounting, and `setEmbeddingProviderOverrideForTest`.
   - `lib/engine/knowledge/repository.ts`: `SqliteKnowledgeRepository` managing KB CRUD, document versions, chunks, index jobs, stale running job recovery (`recoverStaleRunningJobs`), activity records, and safe attachment-preserving deletions.
   - `lib/engine/knowledge/ingestion.ts`: Unified `ingestDocumentToKnowledgeBase` supporting uploads, attachments, project files, project notes, saved sources, research reports, research evidence, pasted text, and SSRF-validated manual URLs (marking unretrieved remote URLs explicitly `PENDING`/`BLOCKED` rather than fabricating text), SHA-256 deduplication, version increment on change, `DefaultKnowledgeBaseIngestionBridge`, and `JobHandlerRegistry` handlers (`knowledge.ingest_document`, `knowledge.reindex_document`).
   - `lib/engine/knowledge/rerank.ts`: Deterministic exact-phrase + lexical coverage + section header + term-proximity reranker (`rerankRetrievalCandidates`) with `registerExternalReranker` extension hook.
   - `lib/engine/knowledge/search.ts`: FTS5 BM25 + token fallback keyword search (`searchKnowledgeKeyword`), space-grouped semantic search (`searchKnowledgeSemantic`), Reciprocal Rank Fusion hybrid retrieval (`searchKnowledge`), project/KB authorization checks, and `knowledge_retrieval_events` audit tracing.
   - `lib/engine/knowledge/rag.ts`: Token-budgeted RAG context assembly (`assembleKnowledgeContext`) with untrusted content isolation boundaries, strict `[K#]` citation validation (`validateKnowledgeCitationsInText`), and repeatable grounded document analysis (`runKnowledgeAnalysisOperation`).

4. **Persistent AI Memory & Branch-Isolated Summaries (`lib/engine/memory/`)**
   - `lib/engine/memory/repository.ts`: `SqliteMemoryRepository` and `SqliteConversationSummaryRepository` with secret/credential & high-risk PII pattern filtering, scope/source taxonomy (`PERSONAL`, `WORKSPACE`, `PROJECT`, `CONVERSATION` / `USER_CONFIRMED`, `USER_CREATED`, `AI_SUGGESTED`, `IMPORTED`, `SUMMARY_DERIVED`), enable/disable toggles, conflict/supersede links, TTL expiration cleanup, vector-embedding cascade deletion, and safe Clear Personal / Clear Project isolation.
   - `lib/engine/memory/service.ts`: `retrieveRelevantMemories`, `formatMemoryContextBlock`, `parseExplicitUserMemoryCommand`, `extractOptInMemorySuggestion`, and `generateConversationBranchSummary`.

5. **Chat, Deep Research Orchestration, HTTP APIs & Modular Frontend UI**
   - `app/api/research/route.ts`: Integrated `knowledgeBaseIds`, `selectedDocumentIds`, `retrievalStrategy`, `ragMode` (`knowledge_only` disables web search and enforces KB-only grounding), `useMemory`, `memoryScopeMode`, active branch summary injection, explicit memory commands/suggestions, and `[K#]` citation inspection metadata.
   - `lib/engine/orchestrator.ts`, `lib/engine/run/worker.ts`, `lib/engine/types.ts`: Seeded Knowledge Base corpus passages per unique `documentId` into the 3-layer evidence/claim/verification/contradiction/citation/quality pipeline without inflating independent source counts from multi-chunk hits, enabling knowledge-only Deep Research runs without Docker.
   - Added 10 authenticated Same-Origin API routes: `/api/knowledge`, `/api/knowledge/[kbId]`, `/api/knowledge/[kbId]/documents`, `/api/knowledge/[kbId]/documents/[docId]/chunks`, `/api/knowledge/search`, `/api/knowledge/analyze`, `/api/memory`, `/api/memory/[memoryId]`, `/api/memory/preferences`, and `/api/conversations/[id]/summary`.
   - Updated `/api/openapi.json` to `0.6.0-phase5`.
   - Added frontend hooks (`hooks/use-knowledge.ts`, `hooks/use-memory.ts`) and components (`components/knowledge/knowledge-drawer.tsx`, `components/knowledge/knowledge-context-bar.tsx`, `components/memory/memory-manager-dialog.tsx`), integrated into `hooks/use-chat-session.ts`, `components/chat/chat-header.tsx`, `components/chat/chat-message-bubble.tsx`, and `app/page.tsx`.

## 2. Verification Summary (Isolated Temp DB)
All checks were executed with `RESEARCH_DATABASE_PATH` and `RESEARCH_UPLOADS_DIR` pointed to isolated temporary directories; `data/resagent.db` remained bit-for-bit untouched (`size: 266240`, `mtime: 2026-11-29T18:14:08.795Z`, `user_version: 5`, `runs: 1`).
- `npm run typecheck`: PASSED (`tsc --noEmit`, 0 errors).
- `npm run lint`: PASSED (`eslint`, 0 errors, 0 warnings).
- Focused Vitest across 7 suites (`47/47` tests passed):
  - `tests/phase5-knowledge-and-memory.test.ts` (7/7)
  - `tests/phase4-projects-and-workspaces.test.ts` (14/14)
  - `tests/phase3-advanced-deep-research.test.ts` (5/5)
  - `tests/phase2-unified-ai-core.test.ts` (6/6)
  - `tests/phase1-foundation.test.ts` (3/3)
  - `tests/db-migrations-and-budgets.test.ts` (6/6)
  - `tests/security-routes.test.ts` (6/6)
- `npm run build`: PASSED (`next build` compiled 75 application routes cleanly: 6 static + 69 API routes).
- Live remote embedding API calls, live external rerankers, unmocked live Deep Research on KBs, and interactive browser E2E remain deferred (`LIVE_VERIFICATION_DEFERRED`).
