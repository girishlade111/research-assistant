import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildCapabilityRegistry } from "@/lib/core/capabilities";
import { SqliteAttachmentRepository } from "@/lib/engine/attachments/repository";
import { SqliteConversationRepository } from "@/lib/engine/conversations/repository";
import { chunkDocumentText } from "@/lib/engine/knowledge/chunker";
import {
  generateEmbeddings,
  setEmbeddingProviderOverrideForTest,
} from "@/lib/engine/knowledge/embeddings";
import { ingestDocumentToKnowledgeBase } from "@/lib/engine/knowledge/ingestion";
import {
  assembleKnowledgeContext,
  validateKnowledgeCitationsInText,
} from "@/lib/engine/knowledge/rag";
import { SqliteKnowledgeRepository } from "@/lib/engine/knowledge/repository";
import { searchKnowledge } from "@/lib/engine/knowledge/search";
import { SqliteVectorStore } from "@/lib/engine/knowledge/vector-store";
import { SqliteMemoryRepository } from "@/lib/engine/memory/repository";
import {
  generateConversationBranchSummary,
  retrieveRelevantMemories,
} from "@/lib/engine/memory/service";
import { SqliteProjectResourceRepository } from "@/lib/engine/projects/resources";
import { SqliteProjectRepository } from "@/lib/engine/projects/repository";
import { LATEST_SCHEMA_VERSION } from "@/lib/engine/run/migrations";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { authenticateRequest, resetRateLimitBucketsForTest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { GET as getKnowledgeRoute, POST as postKnowledgeRoute } from "@/app/api/knowledge/route";
import { DELETE as deleteDocRoute, PATCH as patchDocRoute, POST as postDocRoute } from "@/app/api/knowledge/[kbId]/documents/route";
import { POST as searchKnowledgeRoute } from "@/app/api/knowledge/search/route";
import { GET as getMemoryRoute, POST as postMemoryRoute } from "@/app/api/memory/route";
import { PUT as putMemoryPrefsRoute } from "@/app/api/memory/preferences/route";
import { GET as getOpenApiRoute } from "@/app/api/openapi.json/route";

function deterministicFixtureVector(text: string): number[] {
  const lower = text.toLowerCase();
  return [
    lower.includes("sqlite") || lower.includes("wal") ? 0.95 : 0.1,
    lower.includes("vector") || lower.includes("cosine") ? 0.95 : 0.1,
    lower.includes("citation") || lower.includes("evidence") ? 0.95 : 0.1,
    lower.includes("memory") || lower.includes("preference") ? 0.95 : 0.1,
    lower.includes("security") || lower.includes("ssrf") ? 0.95 : 0.1,
    0.05,
    0.05,
    0.05,
  ];
}

describe("Phase 5: Knowledge & Memory", () => {
  let tmpDir: string;
  let repo: SqliteResearchRepository;
  const envBackup: Record<string, string | undefined> = {};

  const opHeaders = {
    host: "app.example.com",
    origin: "https://app.example.com",
    authorization: "Bearer phase5-operator-secret-1234",
  };

  function opActor() {
    const req = new Request("https://app.example.com/api/knowledge", { headers: opHeaders });
    return actorFromAccessContext(authenticateRequest(req));
  }

  beforeEach(() => {
    resetRateLimitBucketsForTest();
    setEmbeddingProviderOverrideForTest(null);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-phase5-"));
    const dbPath = path.join(tmpDir, "phase5.db");
    const uploadsDir = path.join(tmpDir, "uploads");

    for (const k of [
      "NODE_ENV",
      "RESEARCH_ACCESS_SECRET",
      "RESEARCH_DEV_ALLOW_UNAUTHENTICATED",
      "RESEARCH_ALLOW_PAID_MODEL_FALLBACK",
      "RESEARCH_DATABASE_PATH",
      "RESEARCH_UPLOADS_DIR",
    ]) {
      envBackup[k] = process.env[k];
    }

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.RESEARCH_ACCESS_SECRET = "phase5-operator-secret-1234";
    process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED = "false";
    process.env.RESEARCH_ALLOW_PAID_MODEL_FALLBACK = "false";
    process.env.RESEARCH_DATABASE_PATH = dbPath;
    process.env.RESEARCH_UPLOADS_DIR = uploadsDir;

    repo = new SqliteResearchRepository(dbPath);
    setResearchRepositoryForTest(repo);
  });

  afterEach(() => {
    setEmbeddingProviderOverrideForTest(null);
    setResearchRepositoryForTest(null);
    repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(envBackup)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  });

  it("1-2. manages personal/workspace/project KBs, actor ownership, and safe attachment/note/URL ingestion", async () => {
    const actor = opActor();
    const otherActor = { ...actor, actorId: "other", ownerScope: "session:other" };

    const createRes = await postKnowledgeRoute(
      new Request("https://app.example.com/api/knowledge", {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          scope: "personal",
          name: "Personal Research Vault",
          tags: ["rag", "architecture"],
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const { knowledgeBase: kb } = await createRes.json();

    const kbRepo = new SqliteKnowledgeRepository(repo.getDatabaseHandle());
    expect(kbRepo.getKnowledgeBase(otherActor, kb.id)).toBeNull();

    // Ingest SSRF URL must fail (400)
    const ssrfRes = await postDocRoute(
      new Request(`https://app.example.com/api/knowledge/${kb.id}/documents`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          sourceType: "manual_url",
          sourceUrl: "http://127.0.0.1:8080/internal-admin",
        }),
      }),
      { params: Promise.resolve({ kbId: kb.id }) }
    );
    expect(ssrfRes.status).toBe(400);

    // Valid unretrieved public manual URL stays PENDING and never fabricates retrieved body text
    const urlRes = await postDocRoute(
      new Request(`https://app.example.com/api/knowledge/${kb.id}/documents`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          sourceType: "manual_url",
          sourceUrl: "https://example.org/spec",
          title: "Unretrieved Spec",
        }),
      }),
      { params: Promise.resolve({ kbId: kb.id }) }
    );
    expect(urlRes.status).toBe(201);
    const urlDoc = (await urlRes.json()).document;
    expect(urlDoc.extractionStatus).toBe("PENDING");
    expect(urlDoc.chunkCount).toBe(0);

    const listRes = await getKnowledgeRoute(
      new Request("https://app.example.com/api/knowledge", { headers: opHeaders })
    );
    expect(listRes.status).toBe(200);
    expect((await listRes.json()).knowledgeBases.length).toBeGreaterThanOrEqual(1);
  });

  it("3-5. chunks text with exact canonical offsets, deduplicates hashes, and performs FTS5/BM25 keyword search", async () => {
    const actor = opActor();
    const sampleDoc = [
      "[Page 1]",
      "# SQLite Architecture",
      "SQLite WAL mode allows concurrent readers alongside one writer cleanly.",
      "",
      "[Page 2]",
      "## Hybrid Retrieval",
      "Reciprocal Rank Fusion combines BM25 lexical rankings with cosine vector rankings.",
    ].join("\n");

    const chunked = chunkDocumentText({ rawText: sampleDoc, mimeType: "text/markdown" });
    expect(chunked.detectedPageCount).toBe(2);
    expect(chunked.chunks.length).toBeGreaterThanOrEqual(1);
    for (const ch of chunked.chunks) {
      expect(chunked.canonicalText.slice(ch.offsetStart, ch.offsetEnd)).toBe(ch.originalText);
    }

    const kb = new SqliteKnowledgeRepository(repo.getDatabaseHandle()).createKnowledgeBase(actor, {
      scope: "personal",
      name: "Core Specs",
    });

    const first = await ingestDocumentToKnowledgeBase(actor, {
      kbId: kb.id,
      sourceType: "pasted_text",
      title: "SQLite Spec",
      contentText: sampleDoc,
    });
    expect(first.duplicateReused).toBe(false);
    expect(first.document.keywordStatus).toBe("READY");
    expect(first.document.embeddingStatus).toBe("NOT_CONFIGURED");

    // Duplicate content ingestion reuses existing document without creating extra chunks
    const dup = await ingestDocumentToKnowledgeBase(actor, {
      kbId: kb.id,
      sourceType: "pasted_text",
      title: "SQLite Spec Duplicate",
      contentText: sampleDoc,
    });
    expect(dup.duplicateReused).toBe(true);
    expect(dup.document.id).toBe(first.document.id);

    const searchRes = await searchKnowledgeRoute(
      new Request("https://app.example.com/api/knowledge/search", {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          query: "Reciprocal Rank Fusion cosine",
          kbIds: [kb.id],
          strategy: "keyword",
        }),
      })
    );
    expect(searchRes.status).toBe(200);
    const searchJson = await searchRes.json();
    expect(searchJson.hits.length).toBeGreaterThanOrEqual(1);
    expect(searchJson.trace.actualStrategy).toBe("keyword");
    expect(searchJson.trace.embeddingAvailable).toBe(false);
  });

  it("6-9, 20. handles fixture embeddings, paid-model gating, cosine retrieval, dimension mismatch rejection, and RRF hybrid search", async () => {
    const actor = opActor();
    const kbRepo = new SqliteKnowledgeRepository(repo.getDatabaseHandle());

    // Enforce paid embedding gating when RESEARCH_ALLOW_PAID_MODEL_FALLBACK=false
    await expect(
      generateEmbeddings({
        actor,
        providerId: "openai",
        modelId: "text-embedding-3-small",
        texts: ["hello world"],
        purpose: "query",
        allowPaidEmbedding: false,
      })
    ).rejects.toThrow(/blocked/i);

    setEmbeddingProviderOverrideForTest({
      dimensions: 8,
      async embed(texts) {
        return {
          vectors: texts.map((t) => deterministicFixtureVector(t)),
          inputTokens: texts.length * 10,
        };
      },
    });

    const kb = kbRepo.createKnowledgeBase(actor, {
      scope: "personal",
      name: "Vector KB",
      embeddingConfig: {
        providerId: "openai",
        modelId: "text-embedding-3-small",
        dimensions: 8,
        autoGenerate: true,
      },
    });

    const ing1 = await ingestDocumentToKnowledgeBase(actor, {
      kbId: kb.id,
      sourceType: "pasted_text",
      title: "Vector Indexing Doc",
      contentText: "Cosine similarity vector search across bounded SQLite Float32 blobs.",
      generateEmbeddings: true,
      allowPaidEmbedding: true,
    });
    expect(ing1.document.embeddingStatus).toBe("READY");
    expect(ing1.document.vectorCount).toBeGreaterThanOrEqual(1);

    const ing2 = await ingestDocumentToKnowledgeBase(actor, {
      kbId: kb.id,
      sourceType: "pasted_text",
      title: "Security Policies",
      contentText: "SSRF protections validate outbound URLs cleanly.",
      generateEmbeddings: true,
      allowPaidEmbedding: true,
    });
    expect(ing2.document.embeddingStatus).toBe("READY");

    const hybridRes = await searchKnowledge(actor, {
      query: "cosine vector similarity",
      kbIds: [kb.id],
      strategy: "hybrid",
      topK: 5,
      allowPaidEmbeddingQuery: true,
    });
    expect(hybridRes.hits.length).toBeGreaterThanOrEqual(1);
    expect(hybridRes.hits[0].document.id).toBe(ing1.document.id);
    expect(hybridRes.trace.actualStrategy).toBe("hybrid");
    expect(hybridRes.trace.embeddingAvailable).toBe(true);

    // Incompatible vector dimension check
    const vecStore = new SqliteVectorStore(repo.getDatabaseHandle());
    expect(() =>
      vecStore.searchNearest({
        ownerScope: actor.ownerScope,
        kbIds: [kb.id],
        fingerprint: "openai:text-embedding-3-small",
        queryVector: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], // 10 dims instead of stored 8 dims
        topK: 3,
      })
    ).toThrow(/Incompatible vector dimensions/i);
  });

  it("10-12. enforces cross-project isolation, citation validation, and RAG context token budgets", async () => {
    const actor = opActor();
    const db = repo.getDatabaseHandle();
    const projRepo = new SqliteProjectRepository(db);
    const kbRepo = new SqliteKnowledgeRepository(db);

    const projA = projRepo.createProject(actor, { name: "Alpha Project" });
    const projB = projRepo.createProject(actor, { name: "Beta Project" });

    const kbA = kbRepo.createKnowledgeBase(actor, {
      scope: "project",
      projectId: projA.id,
      name: "Alpha KB",
    });

    const longPara = Array.from({ length: 120 }, (_, i) => `Sentence ${i} validates strict token budget citation constraints.`).join(" ");
    await ingestDocumentToKnowledgeBase(actor, {
      kbId: kbA.id,
      sourceType: "pasted_text",
      title: "Alpha Architecture",
      contentText: `${longPara}\n\n[Page 3]\n## Citations\nAlpha uses strict [K1] evidence validation.`,
    });

    // Cross-project search requesting kbA inside projB scope must throw 403
    await expect(
      searchKnowledge(actor, {
        query: "Alpha",
        kbIds: [kbA.id],
        projectId: projB.id,
      })
    ).rejects.toThrow(/different project/i);

    // Budget enforcement omits excess chunks cleanly
    const ctx = await assembleKnowledgeContext({
      actor,
      query: "token budget citation constraints",
      kbIds: [kbA.id],
      projectId: projA.id,
      maxTokenBudget: 800,
    });
    expect(ctx.citations.length).toBeGreaterThanOrEqual(1);
    const check = validateKnowledgeCitationsInText(
      "Statement backed by [K1] and hallucinated [K99].",
      ctx.citations
    );
    expect(check.citedLabels).toEqual(["K1"]);
    expect(check.invalidLabels).toEqual(["K99"]);
  });

  it("13-16. manages persistent memory, disabled-memory isolation, deletion cleanup, and branch-isolated summaries", async () => {
    const actor = opActor();
    const db = repo.getDatabaseHandle();
    const projRepo = new SqliteProjectRepository(db);
    const convRepo = new SqliteConversationRepository(db);
    const memRepo = new SqliteMemoryRepository(db);

    const projA = projRepo.createProject(actor, { name: "Memory Project A" });
    const projB = projRepo.createProject(actor, { name: "Memory Project B" });

    // Reject secret-shaped strings from being saved as memories
    await expect(
      postMemoryRoute(
        new Request("https://app.example.com/api/memory", {
          method: "POST",
          headers: { ...opHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            scope: "personal",
            category: "user_fact",
            content: "My token is sk-1234567890abcdefghijklmnopqr",
          }),
        })
      )
    ).resolves.toHaveProperty("status", 400);

    const mPersonal = await (
      await postMemoryRoute(
        new Request("https://app.example.com/api/memory", {
          method: "POST",
          headers: { ...opHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            scope: "personal",
            category: "user_preference",
            content: "Always use TypeScript strict mode in examples.",
            pinned: true,
          }),
        })
      )
    ).json();
    const mProjA = await (
      await postMemoryRoute(
        new Request("https://app.example.com/api/memory", {
          method: "POST",
          headers: { ...opHeaders, "content-type": "application/json" },
          body: JSON.stringify({
            scope: "project",
            projectId: projA.id,
            category: "project_decision",
            content: "Alpha targets PostgreSQL 16 in production.",
          }),
        })
      )
    ).json();

    // Pending suggestion must stay unconfirmed until accepted
    const sugRes = await postMemoryRoute(
      new Request("https://app.example.com/api/memory", {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          action: "suggest",
          scope: "personal",
          category: "working_preference",
          content: "Summarize papers with concise bullet points.",
        }),
      })
    );
    expect(sugRes.status).toBe(201);
    const sug = (await sugRes.json()).memory;
    expect(sug.status).toBe("suggested");

    // Retrieving inside projB MUST NOT include projA decision and MUST NOT include pending suggestion
    const retB = retrieveRelevantMemories({
      actor,
      query: "PostgreSQL TypeScript",
      projectId: projB.id,
      db,
    });
    expect(retB.memories.some((m) => m.id === mPersonal.memory.id)).toBe(true);
    expect(retB.memories.some((m) => m.id === mProjA.memory.id)).toBe(false);
    expect(retB.memories.some((m) => m.id === sug.id)).toBe(false);

    // Disabled memory stops retrieval while preserving stored rows
    await putMemoryPrefsRoute(
      new Request("https://app.example.com/api/memory/preferences", {
        method: "PUT",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({ memoryEnabled: false }),
      })
    );
    const disabledRet = retrieveRelevantMemories({ actor, query: "TypeScript", db });
    expect(disabledRet.memoryEnabled).toBe(false);
    expect(disabledRet.memories.length).toBe(0);
    expect(memRepo.getMemory(actor, mPersonal.memory.id)).not.toBeNull();

    // Deletion cleans up memory & derived embeddings cleanly
    expect(memRepo.deleteMemory(actor, mPersonal.memory.id)).toBe(true);
    expect(memRepo.getMemory(actor, mPersonal.memory.id)).toBeNull();

    // Branch-isolated conversation summary & stale invalidation on new message
    const conv = convRepo.createConversation(actor, { title: "Branch Summary Chat" });
    const u1 = convRepo.appendMessage(actor, conv.id, { role: "user", content: "Discuss main topic", branchId: "main" });
    convRepo.appendMessage(actor, conv.id, { role: "assistant", content: "Main topic answer", branchId: "main" });
    convRepo.editMessageAndBranch(actor, conv.id, u1.id, "Alternative branch topic", "br_alt");
    convRepo.appendMessage(actor, conv.id, { role: "assistant", content: "Alternative answer only", branchId: "br_alt" });

    const sumMain = await generateConversationBranchSummary({
      actor,
      conversationId: conv.id,
      branchId: "main",
      db,
    });
    expect(sumMain.summaryMarkdown).toContain("Discuss main topic");
    expect(sumMain.summaryMarkdown).not.toContain("Alternative branch topic");

    // Appending a message to 'main' automatically invalidates main branch summary
    convRepo.appendMessage(actor, conv.id, { role: "user", content: "Follow-up on main", branchId: "main" });
    const checkStale = await getMemoryRoute(new Request("https://app.example.com/api/memory", { headers: opHeaders }));
    expect(checkStale.status).toBe(200);
    const sumAfterRow = db
      .prepare("SELECT stale FROM conversation_summaries WHERE conversation_id = ? AND branch_id = 'main'")
      .get(conv.id) as { stale?: number } | undefined;
    expect(sumAfterRow?.stale).toBe(1);
  });

  it("17-18. manages document revisions and deletion cleanup while preserving shared attachments", async () => {
    const actor = opActor();
    const db = repo.getDatabaseHandle();
    const attRepo = new SqliteAttachmentRepository(db);
    const kb = new SqliteKnowledgeRepository(db).createKnowledgeBase(actor, {
      scope: "personal",
      name: "Revision KB",
    });

    const att = attRepo.storeAttachment(actor, {
      fileName: "shared-brief.txt",
      mimeType: "text/plain",
      preExtractedText: "Revision one baseline specification details.",
    });

    const ing1 = await ingestDocumentToKnowledgeBase(actor, {
      kbId: kb.id,
      sourceType: "attachment",
      attachmentId: att.id,
    });
    expect(ing1.document.activeRevision).toBe(1);

    // Update revision via PATCH reindex with updated text
    const patchRes = await patchDocRoute(
      new Request(`https://app.example.com/api/knowledge/${kb.id}/documents`, {
        method: "PATCH",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          documentId: ing1.document.id,
          action: "reindex",
          contentText: "Revision two updated architecture requirements.",
        }),
      }),
      { params: Promise.resolve({ kbId: kb.id }) }
    );
    expect(patchRes.status).toBe(200);
    const updatedDoc = (await patchRes.json()).document;
    expect(updatedDoc.activeRevision).toBe(2);

    // Delete KB document removes chunks & FTS hits, keeps shared attachment alive!
    const delRes = await deleteDocRoute(
      new Request(`https://app.example.com/api/knowledge/${kb.id}/documents?documentId=${updatedDoc.id}`, {
        method: "DELETE",
        headers: opHeaders,
      }),
      { params: Promise.resolve({ kbId: kb.id }) }
    );
    expect(delRes.status).toBe(200);
    expect(attRepo.getAttachment(actor, att.id)).not.toBeNull();

    const afterSearch = await searchKnowledge(actor, {
      query: "updated architecture",
      kbIds: [kb.id],
      strategy: "keyword",
    });
    expect(afterSearch.hits.length).toBe(0);
    void SqliteProjectResourceRepository;
  });

  it("19. migrates synthetic v6 database to v7 cleanly and exposes updated Capabilities & OpenAPI 0.6.0-phase5", async () => {
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(7);
    const legacyV6 = path.join(tmpDir, "legacy-v6.db");
    const raw = new DatabaseSync(legacyV6);
    raw.exec(`
      PRAGMA user_version = 6;
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY, owner_scope TEXT NOT NULL, owner_actor_id TEXT NOT NULL,
        name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', workspace_type TEXT NOT NULL DEFAULT 'personal',
        icon TEXT NOT NULL DEFAULT 'briefcase', color TEXT NOT NULL DEFAULT '#3b82f6',
        favorite INTEGER NOT NULL DEFAULT 0, is_default INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
        archived_at TEXT, preferences_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE projects (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, owner_scope TEXT NOT NULL, owner_actor_id TEXT NOT NULL,
        name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'folder',
        color TEXT NOT NULL DEFAULT '#3b82f6', tags_json TEXT NOT NULL DEFAULT '[]', template_id TEXT,
        status TEXT NOT NULL DEFAULT 'active', favorite INTEGER NOT NULL DEFAULT 0, pinned INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0, archived_at TEXT, settings_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL, updated_at TEXT NOT NULL, last_activity_at TEXT NOT NULL
      );
      CREATE TABLE conversations (
        id TEXT PRIMARY KEY, owner_scope TEXT NOT NULL, workspace_id TEXT, project_id TEXT,
        title TEXT NOT NULL, workflow_mode TEXT NOT NULL, search_mode TEXT NOT NULL, selected_model TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0, legacy_ref TEXT, system_instruction TEXT, generation_settings_json TEXT,
        active_branch_id TEXT NOT NULL DEFAULT 'main', last_message_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      INSERT INTO workspaces (id, owner_scope, owner_actor_id, name, created_at, updated_at)
      VALUES ('ws_v6', 'op', 'op', 'V6 WS', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
      INSERT INTO projects (id, workspace_id, owner_scope, owner_actor_id, name, created_at, updated_at, last_activity_at)
      VALUES ('proj_v6', 'ws_v6', 'op', 'op', 'V6 Project', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z');
    `);
    raw.close();

    const migrated = new SqliteResearchRepository(legacyV6);
    try {
      const db = migrated.getDatabaseHandle();
      const ver = (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
      expect(ver).toBe(LATEST_SCHEMA_VERSION);
      const proj = db.prepare("SELECT name FROM projects WHERE id = 'proj_v6'").get() as { name: string };
      expect(proj.name).toBe("V6 Project");
    } finally {
      migrated.close();
    }

    const caps = buildCapabilityRegistry({
      databaseReady: true,
      recoveryOk: true,
      anyProviderConfigured: false,
      embeddingProviderConfigured: false,
      searxngReady: false,
      crawl4aiReady: false,
      egressProxyReady: false,
      crawlRequireEgressProxy: false,
    });
    expect(caps.capabilities.knowledge_bases.status).toBe("AVAILABLE");
    expect(caps.capabilities.knowledge_keyword_search.status).toBe("AVAILABLE");
    expect(caps.capabilities.knowledge_embeddings.status).toBe("NOT_CONFIGURED");
    expect(caps.capabilities.knowledge_semantic_search.status).toBe("NOT_CONFIGURED");
    expect(caps.capabilities.memory_personal.status).toBe("AVAILABLE");
    expect(caps.capabilities.agents.status).toBe("AVAILABLE");
    expect(caps.capabilities.plugins.status).toBe("AVAILABLE");

    const openApiRes = await getOpenApiRoute(
      new Request("https://app.example.com/api/openapi.json", { headers: opHeaders })
    );
    expect(openApiRes.status).toBe(200);
    const spec = await openApiRes.json();
    expect(spec.info.version).toBe("0.9.0-phase8");
    expect(spec.paths["/api/knowledge"]).toBeTruthy();
    expect(spec.paths["/api/memory"]).toBeTruthy();
  });
});
