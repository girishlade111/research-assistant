import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LATEST_SCHEMA_VERSION } from "@/lib/engine/run/migrations";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { resetRateLimitBucketsForTest } from "@/lib/engine/security/access";
import {
  buildConfigForPreset,
  RESEARCH_PRESET_IDS,
  type EditableResearchPlan,
} from "@/lib/core/research";
import { assessResearchIntake, buildPlanDraftFromIntake } from "@/lib/engine/research/intake";
import {
  SqliteResearchPlanRepository,
  validatePlanTaskGraph,
} from "@/lib/engine/research/plans-repository";
import {
  runTaskDagWaves,
  SqliteResearchTaskRepository,
} from "@/lib/engine/research/task-graph";
import { SqliteResearchWorkspaceRepository } from "@/lib/engine/research/workspace-repository";
import { formatCitation } from "@/lib/engine/report/formatter";
import { exportResearchBundle, sanitizeCsvCell } from "@/lib/engine/report/exports";
import { runDeepResearchOrchestrator } from "@/lib/engine/orchestrator";
import { GET as getPresets } from "@/app/api/research/presets/route";
import { POST as postIntake } from "@/app/api/research/intake/route";
import {
  GET as getPlanDetail,
  PATCH as patchPlanDetail,
} from "@/app/api/research/plans/[planId]/route";
import { POST as approvePlanRoute } from "@/app/api/research/plans/[planId]/approve/route";
import { GET as getWorkspace, POST as postWorkspace } from "@/app/api/research/[id]/workspace/route";
import { POST as postManualSource } from "@/app/api/research/[id]/sources/add/route";
import { GET as getVersions, POST as postVersions } from "@/app/api/research/[id]/versions/route";
import { POST as postFollowUp } from "@/app/api/research/[id]/followup/route";
import { GET as getExport } from "@/app/api/research/[id]/export/route";
import { POST as postPause } from "@/app/api/research/[id]/pause/route";
import { GET as getOpenApi } from "@/app/api/openapi.json/route";

describe("Phase 3: Advanced Deep Research & Workspace", () => {
  let tmpDir: string;
  let repo: SqliteResearchRepository;
  const envBackup: Record<string, string | undefined> = {};

  const opHeaders = {
    host: "app.example.com",
    authorization: "Bearer phase3-operator-secret-1234",
  };
  const otherHeaders = {
    host: "app.example.com",
    authorization: "Bearer phase3-other-secret-9999",
  };

  beforeEach(() => {
    resetRateLimitBucketsForTest();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-phase3-"));
    repo = new SqliteResearchRepository(path.join(tmpDir, "phase3.db"));
    setResearchRepositoryForTest(repo);

    for (const k of [
      "NODE_ENV",
      "RESEARCH_ACCESS_SECRET",
      "RESEARCH_DEV_ALLOW_UNAUTHENTICATED",
      "GEMINI_API_KEY",
      "OPENROUTER_API_KEY",
      "NVIDIA_API_KEY",
    ]) {
      envBackup[k] = process.env[k];
    }
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.RESEARCH_ACCESS_SECRET = "phase3-operator-secret-1234";
    process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED = "false";
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    delete process.env.NVIDIA_API_KEY;
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(envBackup)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  });

  it("applies v5 schema migration with Phase 3 tables and columns cleanly", () => {
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(5);
    expect(repo.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    const db = repo.getDatabaseHandle();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => String(r.name));
    expect(tables).toContain("research_plan_drafts");
    expect(tables).toContain("research_tasks");
    expect(tables).toContain("research_annotations");
    expect(tables).toContain("research_report_versions");

    const runCols = db
      .prepare("PRAGMA table_info(research_runs)")
      .all()
      .map((c) => String(c.name));
    expect(runCols).toContain("preset");
    expect(runCols).toContain("plan_draft_id");
    expect(runCols).toContain("termination_reason");
    expect(runCols).toContain("pause_requested");
  });

  it("exposes all 9 presets with server-clamped bounds and non-blocking intake clarification", async () => {
    expect(RESEARCH_PRESET_IDS.length).toBe(9);
    const clamped = buildConfigForPreset("custom", {
      maxRounds: 99,
      maxSearchQueries: 500,
      maxSelectedSources: 200,
      crawlConcurrency: 40,
      preferredDomains: [" ArXiv.org ", "docs.python.org"],
    });
    expect(clamped.maxRounds).toBe(3);
    expect(clamped.maxSearchQueries).toBe(20);
    expect(clamped.maxSelectedSources).toBe(30);
    expect(clamped.crawlConcurrency).toBe(4);
    expect(clamped.preferredDomains).toEqual(["arxiv.org", "docs.python.org"]);

    const presetsRes = await getPresets(
      new Request("https://app.example.com/api/research/presets", { headers: opHeaders })
    );
    expect(presetsRes.status).toBe(200);
    const presetsJson = (await presetsRes.json()) as { presetIds: string[] };
    expect(presetsJson.presetIds).toHaveLength(9);

    const shortAssess = assessResearchIntake({ question: "Edge AI", preset: "standard" });
    expect(shortAssess.needsClarification).toBe(true);
    expect(shortAssess.questions.length).toBeGreaterThan(0);

    const intakeRes = await postIntake(
      new Request("https://app.example.com/api/research/intake", {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          question: "Compare QUIC vs HTTP/2 transport latency in mobile networks during 2025",
          preset: "comparative",
          skippedClarification: true,
        }),
      })
    );
    expect(intakeRes.status).toBe(200);
    const intakeJson = (await intakeRes.json()) as {
      draft: { id: string; status: string; plan: EditableResearchPlan };
    };
    expect(intakeJson.draft.status).toBe("AWAITING_APPROVAL");
    expect(intakeJson.draft.plan.tasks.length).toBeGreaterThanOrEqual(3);
  });

  it("enforces DAG acyclicity, plan editing, immutable approval snapshots, and v+1 revisions", async () => {
    const cycleCheck = validatePlanTaskGraph([
      {
        id: "t1",
        title: "A",
        description: "",
        taskType: "search",
        expectedSourceTypes: ["web"],
        dependsOn: ["t2"],
        queries: [],
        priority: 1,
      },
      {
        id: "t2",
        title: "B",
        description: "",
        taskType: "search",
        expectedSourceTypes: ["web"],
        dependsOn: ["t1"],
        queries: [],
        priority: 2,
      },
    ]);
    expect(cycleCheck.valid).toBe(false);
    expect(cycleCheck.error).toContain("cycle");

    const built = buildPlanDraftFromIntake({
      question: "Analyze WebAssembly component model security isolation",
      preset: "technical",
      skippedClarification: true,
    });
    const planRepo = new SqliteResearchPlanRepository(repo.getDatabaseHandle());
    const created = planRepo.createDraft({
      ownerScope: "sess-a",
      title: built.title,
      intake: { question: "Analyze WebAssembly component model", preset: "technical" },
      plan: built.plan,
    });

    const edited = planRepo.updateDraft(created.id, "sess-a", {
      title: "Updated Wasm Security Plan",
      revisionPrompt: "Prioritize WASI preview 2 specs",
    });
    expect(edited?.version).toBe(2);
    expect(edited?.plan.constraints.some((c) => c.includes("WASI preview 2"))).toBe(true);

    const approved = planRepo.approveDraft(created.id, "sess-a");
    expect(approved?.status).toBe("APPROVED");
    expect(approved?.approvedSnapshot?.objective).toBe(edited?.plan.objective);

    expect(() =>
      planRepo.updateDraft(created.id, "sess-a", { title: "Illegal direct edit" })
    ).toThrow(/Cannot mutate plan/);

    const revised = planRepo.reviseAsNewDraft(created.id, "sess-a", {
      title: "Revised Wasm Plan v3",
    });
    expect(revised?.parentPlanId).toBe(created.id);
    expect(revised?.version).toBe(3);
    expect(revised?.status).toBe("AWAITING_APPROVAL");
  });

  it("executes ready task waves in parallel and supports approved-plan orchestration + pause", async () => {
    const built = buildPlanDraftFromIntake({
      question: "Local document verification test",
      preset: "document",
      sourceMode: "documents",
      skippedClarification: true,
    });
    const taskRepo = new SqliteResearchTaskRepository(repo.getDatabaseHandle());
    const runId = "res_dag_test_1";
    const now = new Date().toISOString();
    repo.createRun({
      id: runId,
      sessionId: "sess_op",
      query: "Local document verification test",
      workflowMode: "research",
      mode: "corpus",
      preset: "document",
      selectedModel: "auto",
      webSearchEnabled: false,
      state: "QUEUED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    });

    taskRepo.seedFromApprovedPlan(runId, "sess_op", built.plan);
    const executedOrder: string[] = [];
    const doneTasks = await runTaskDagWaves({
      repo: taskRepo,
      researchId: runId,
      concurrency: 2,
      executeTask: async (task) => {
        executedOrder.push(task.planTaskId);
        return { status: "COMPLETED" };
      },
    });
    expect(doneTasks.every((t) => t.status === "COMPLETED")).toBe(true);
    expect(executedOrder[executedOrder.length - 1]).toBe("task-synth-1");

    // Fixture-backed orchestrator run with approved plan & local attachment
    const orchRunId = "res_orch_phase3";
    repo.createRun({
      id: orchRunId,
      sessionId: "sess_op",
      query: "Verify local evidence pipeline",
      workflowMode: "research",
      mode: "corpus",
      preset: "document",
      selectedModel: "auto",
      webSearchEnabled: false,
      state: "QUEUED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    });

    const result = await runDeepResearchOrchestrator({
      researchId: orchRunId,
      sessionId: "sess_op",
      query: "Verify local evidence pipeline",
      workflowMode: "research",
      mode: "corpus",
      preset: "document",
      approvedPlan: built.plan,
      researchConfig: built.plan.config,
      webSearchEnabled: false,
      files: [
        {
          fileName: "notes.txt",
          fileType: "text",
          content: "SQLite WAL mode provides concurrent readers and atomic transactions.",
        },
      ],
      apiKeys: {},
      repository: repo,
    });
    expect(result.metadata.preset).toBe("document");
    expect(repo.getPlan(orchRunId)?.objective).toBe(built.plan.objective);
    expect(taskRepo.listByResearch(orchRunId).length).toBe(built.plan.tasks.length);
  });

  it("enforces actor ownership, SSRF manual URL validation, source exclusion invalidation, versioning, and safe CSV/BibTeX/RIS exports", async () => {
    // Obtain operator session via intake endpoint first so sessionId matches authenticated actor
    const intakeRes = await postIntake(
      new Request("https://app.example.com/api/research/intake", {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          question: "Test operator research workspace lifecycle",
          preset: "document",
          skippedClarification: true,
        }),
      })
    );
    const { draft } = (await intakeRes.json()) as {
      draft: { id: string; ownerScope: string };
    };

    const approveRes = await approvePlanRoute(
      new Request(`https://app.example.com/api/research/plans/${draft.id}/approve`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({ startExecution: false }),
      }),
      { params: Promise.resolve({ planId: draft.id }) }
    );
    expect(approveRes.status).toBe(200);

    // Unauthenticated / invalid secret cannot access operator draft
    const otherPlanRes = await getPlanDetail(
      new Request(`https://app.example.com/api/research/plans/${draft.id}`, {
        headers: otherHeaders,
      }),
      { params: Promise.resolve({ planId: draft.id }) }
    );
    expect(otherPlanRes.status).toBe(401);

    // Valid authenticated actor cannot access a draft owned by a different session scope
    const otherPlanBuilt = buildPlanDraftFromIntake({
      question: "Other session private research plan",
      preset: "quick",
      skippedClarification: true,
    });
    const otherDraft = new SqliteResearchPlanRepository(repo.getDatabaseHandle()).createDraft({
      ownerScope: "other-session-scope",
      title: otherPlanBuilt.title,
      intake: { question: "Other session private research plan", preset: "quick" },
      plan: otherPlanBuilt.plan,
    });
    const crossScopePlanRes = await getPlanDetail(
      new Request(`https://app.example.com/api/research/plans/${otherDraft.id}`, {
        headers: opHeaders,
      }),
      { params: Promise.resolve({ planId: otherDraft.id }) }
    );
    expect(crossScopePlanRes.status).toBe(404);

    // Seed an owned completed run for workspace inspection & exports
    const runId = "res_ws_test_1";
    const now = new Date().toISOString();
    repo.createRun({
      id: runId,
      sessionId: draft.ownerScope,
      title: "SQLite Telemetry Review",
      query: "Analyze telemetry storage performance",
      workflowMode: "research",
      mode: "corpus",
      preset: "technical",
      selectedModel: "auto",
      webSearchEnabled: false,
      state: "COMPLETED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    });
    repo.saveSources(
      runId,
      [
        {
          id: "src-1",
          citationKey: "S1",
          title: "=cmd|'/C calc'!A0 SQLite Docs",
          snippet: "SQLite handles 50k reads/sec in WAL mode.",
          url: "https://sqlite.org/wal.html",
          canonicalUrl: "https://sqlite.org/wal.html",
          domain: "sqlite.org",
          author: "D. Richard Hipp",
          publishedAt: "2025-01-15",
          fetchedAt: "2026-11-29T10:00:00Z",
          sourceType: "official_docs",
          crawlStatus: "success",
          credibilityLabel: "strong_supporting",
          evidenceCount: 1,
        },
      ],
      [
        {
          sourceId: "src-1",
          category: "strong_supporting",
          reasons: ["Official docs"],
          sourceType: "official_docs",
          primarySourceProximity: "primary",
          hasAuthor: true,
          hasPublicationDate: true,
          independentGroupId: "sqlite.org",
        },
      ]
    );
    repo.saveEvidenceList(runId, [
      {
        id: "ev-1",
        sourceId: "src-1",
        documentId: "doc-1",
        researchQuestionId: "sq-1",
        claimText: "WAL mode supports concurrent readers.",
        exactQuote: "SQLite handles 50k reads/sec in WAL mode.",
        sourceContentHash: "hash1",
        extractedAt: now,
        quoteVerified: true,
        originKind: "web",
      },
    ]);
    repo.saveClaims(runId, [
      {
        id: "cl-1",
        text: "WAL mode supports concurrent readers.",
        researchQuestionId: "sq-1",
        supportingEvidenceIds: ["ev-1"],
        contradictingEvidenceIds: [],
        sourceIds: ["src-1"],
        independentSourceCount: 1,
        verificationStatus: "supported",
        contested: false,
      },
    ]);
    repo.saveReport(runId, {
      overview: "## Summary\n\nWAL mode supports concurrent readers [1].",
      keyInsights: [],
      details: "",
      comparison: "",
      expertInsights: [],
      conclusion: "",
      sources: repo.getSources(runId),
      references: repo.getSources(runId),
      metadata: {
        researchId: runId,
        status: "COMPLETED",
        model: "auto",
        provider: "openrouter",
        searchProvider: "none",
        isDegradedSearch: false,
        intent: "research",
        workflowMode: "research",
        tokensUsed: 100,
        durationMs: 500,
        isFallback: false,
        steps: [],
        claimsTotal: 1,
        claimsVerified: 1,
        contradictionsDetected: 0,
        limitations: [],
        generatedAt: now,
        query: "Analyze telemetry storage performance",
      },
    });

    // SSRF block test on manual URL addition
    const ssrfRes = await postManualSource(
      new Request(`https://app.example.com/api/research/${runId}/sources/add`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({ url: "http://169.254.169.254/latest/meta-data/" }),
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(ssrfRes.status).toBe(400);

    // Exclude source -> invalidates dependent claims & report version
    const excludeRes = await postWorkspace(
      new Request(`https://app.example.com/api/research/${runId}/workspace`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          targetType: "source",
          targetId: "src-1",
          inclusionState: "excluded",
          note: "Exclude benchmark temporarily",
        }),
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(excludeRes.status).toBe(200);

    const wsRes = await getWorkspace(
      new Request(`https://app.example.com/api/research/${runId}/workspace`, {
        headers: opHeaders,
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(wsRes.status).toBe(200);
    const wsJson = (await wsRes.json()) as {
      workspace: {
        claims: Array<{ needsReview?: boolean }>;
        reportVersions: Array<{ needsReview: boolean }>;
      };
    };
    expect(wsJson.workspace.claims[0]?.needsReview).toBe(true);
    expect(wsJson.workspace.reportVersions[0]?.needsReview).toBe(true);

    // User edit versioning & restore
    const verRes = await postVersions(
      new Request(`https://app.example.com/api/research/${runId}/versions`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          markdown: "## Summary\n\nEdited user synthesis [1].",
          citationStyle: "apa",
          changeNote: "Manual polish",
        }),
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(verRes.status).toBe(201);
    const verJson = (await verRes.json()) as {
      version: { versionNumber: number; authorKind: string; needsReview: boolean };
    };
    expect(verJson.version.versionNumber).toBe(2);
    expect(verJson.version.authorKind).toBe("user");
    expect(verJson.version.needsReview).toBe(true);

    // CSV formula escaping & BibTeX/RIS citation integrity
    expect(sanitizeCsvCell("=cmd|'/C calc'!A0")).toBe(`"'=cmd|'/C calc'!A0"`);
    const csvRes = await getExport(
      new Request(`https://app.example.com/api/research/${runId}/export?format=csv_sources`, {
        headers: opHeaders,
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(csvRes.status).toBe(200);
    const csvText = await csvRes.text();
    expect(csvText).toContain(`"'=cmd|'/C calc'!A0 SQLite Docs"`);

    const wsSnapshot = new SqliteResearchWorkspaceRepository(repo).getWorkspaceSnapshot(
      runId,
      draft.ownerScope
    )!;
    const bib = exportResearchBundle(wsSnapshot, "bibtex");
    expect(bib.content).toContain("@misc{");
    expect(bib.content).toContain("D. Richard Hipp");

    const apaLine = formatCitation(
      {
        id: "x",
        title: "Missing Author Doc",
        snippet: "",
        url: "https://example.org/doc",
        canonicalUrl: "https://example.org/doc",
        domain: "example.org",
      },
      "apa",
      0
    );
    expect(apaLine).toContain("(n.d.)");

    // Follow-up evidence Q&A when source restored
    await postWorkspace(
      new Request(`https://app.example.com/api/research/${runId}/workspace`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          targetType: "source",
          targetId: "src-1",
          inclusionState: "included",
        }),
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    const followRes = await postFollowUp(
      new Request(`https://app.example.com/api/research/${runId}/followup`, {
        method: "POST",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({ question: "concurrent readers WAL mode", mode: "evidence_only" }),
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(followRes.status).toBe(200);
    const followJson = (await followRes.json()) as { answer: string; citedSourceIndices: number[] };
    expect(followJson.citedSourceIndices).toContain(1);
    expect(followJson.answer).toContain("[1]");

    // Pause endpoint & OpenAPI spec
    const pauseRunId = "res_pause_1";
    repo.createRun({
      id: pauseRunId,
      sessionId: draft.ownerScope,
      query: "Active job",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "SEARCHING",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    });
    const pauseRes = await postPause(
      new Request(`https://app.example.com/api/research/${pauseRunId}/pause`, {
        method: "POST",
        headers: opHeaders,
      }),
      { params: Promise.resolve({ id: pauseRunId }) }
    );
    expect(pauseRes.status).toBe(200);
    expect(repo.isPauseRequested(pauseRunId)).toBe(true);

    // Unauthorized actor cannot inspect workspace, and valid actor cannot access another owner's run
    const unauthWs = await getWorkspace(
      new Request(`https://app.example.com/api/research/${runId}/workspace`, {
        headers: otherHeaders,
      }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(unauthWs.status).toBe(401);

    repo.createRun({
      id: "res_foreign_owner",
      sessionId: "other-session-scope",
      query: "Foreign run",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: false,
      state: "COMPLETED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    });
    const foreignWs = await getWorkspace(
      new Request("https://app.example.com/api/research/res_foreign_owner/workspace", {
        headers: opHeaders,
      }),
      { params: Promise.resolve({ id: "res_foreign_owner" }) }
    );
    expect([403, 404]).toContain(foreignWs.status);

    // Check OpenAPI spec version
    const openApiRes = await getOpenApi(
      new Request("https://app.example.com/api/openapi.json", { headers: opHeaders })
    );
    expect(openApiRes.status).toBe(200);
    const openApiJson = (await openApiRes.json()) as { info: { version: string }; paths: Record<string, unknown> };
    expect(openApiJson.info.version).toBe("0.6.0-phase5");
    expect(openApiJson.paths["/api/research/intake"]).toBeTruthy();
    expect(openApiJson.paths["/api/research/{id}/export"]).toBeTruthy();

    // Check getVersions and patchPlanDetail unused import cleanliness
    const listVerRes = await getVersions(
      new Request(`https://app.example.com/api/research/${runId}/versions`, { headers: opHeaders }),
      { params: Promise.resolve({ id: runId }) }
    );
    expect(listVerRes.status).toBe(200);

    const patchRes = await patchPlanDetail(
      new Request(`https://app.example.com/api/research/plans/${draft.id}`, {
        method: "PATCH",
        headers: { ...opHeaders, "content-type": "application/json" },
        body: JSON.stringify({ title: "Forked Plan v+1" }),
      }),
      { params: Promise.resolve({ planId: draft.id }) }
    );
    expect(patchRes.status).toBe(200);
  });
});
