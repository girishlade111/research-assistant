import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { buildCapabilityRegistry } from "@/lib/core/capabilities";
import { SqliteArtifactRepository } from "@/lib/engine/artifacts/repository";
import {
  ArtifactGenerator,
  UNAVAILABLE_CODE_SANDBOX,
  buildSandboxedHtmlPreview,
  generateDiagramFromText,
} from "@/lib/engine/artifacts/generator";
import { listAllBuiltinArtifactTemplates } from "@/lib/engine/artifacts/templates";
import { exportArtifactBinary } from "@/lib/engine/artifacts/exporters";
import {
  evaluateWorkbookFormulas,
  exportWorkbookToCsv,
  importCsvToWorkbook,
} from "@/lib/engine/artifacts/spreadsheet";
import {
  analyzeDatasetDeterministic,
  computePearsonCorrelation,
  parseCsvOrJsonToDataset,
  pivotDatasetSummary,
  renderChartSvg,
  transformDatasetDeterministic,
} from "@/lib/engine/artifacts/data-analysis";
import {
  SqliteAutomationRepository,
  registerAutomationEventBridge,
  tickDueAutomations,
  triggerAutomationRun,
} from "@/lib/engine/automations/repository";
import {
  computeNextRunAt,
  evaluateDueOccurrences,
  validateCronExpression,
} from "@/lib/engine/automations/scheduler";
import { SqliteNotificationRepository } from "@/lib/engine/notifications/repository";
import { getApplicationEventBus } from "@/lib/engine/events/bus";
import { applySchemaMigrations, LATEST_SCHEMA_VERSION, SCHEMA_MIGRATIONS } from "@/lib/engine/run/migrations";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { setProviderExecuteOverrideForTest } from "@/lib/engine/providers/gateway";
import { authenticateRequest, resetRateLimitBucketsForTest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { ensureBuiltinToolsRegistered } from "@/lib/engine/tools/builtin-tools";
import { ToolRegistry } from "@/lib/engine/tools/registry";
import { ToolExecutor } from "@/lib/engine/tools/executor";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { SqliteProjectRepository } from "@/lib/engine/projects/repository";
import { SqliteWorkspaceRepository } from "@/lib/engine/workspaces/repository";
import { GET as getArtifactsRoute, POST as postArtifactsRoute } from "@/app/api/artifacts/route";
import { POST as generateArtifactRoute } from "@/app/api/artifacts/generate/route";
import {
  DELETE as deleteArtifactRoute,
  GET as getArtifactDetailRoute,
  PATCH as patchArtifactRoute,
} from "@/app/api/artifacts/[artifactId]/route";
import { GET as exportArtifactRoute } from "@/app/api/artifacts/[artifactId]/export/route";
import { POST as dataAnalyzeRoute } from "@/app/api/data/analyze/route";
import { POST as dataChartsRoute } from "@/app/api/data/charts/route";
import { GET as getAutomationsRoute, POST as postAutomationsRoute } from "@/app/api/automations/route";
import {
  DELETE as deleteAutomationRoute,
  GET as getAutomationDetailRoute,
  PATCH as patchAutomationRoute,
} from "@/app/api/automations/[automationId]/route";
import {
  GET as getNotificationsRoute,
  POST as postNotificationsRoute,
  PUT as putNotificationsRoute,
} from "@/app/api/notifications/route";
import { GET as getCapabilitiesRoute } from "@/app/api/capabilities/route";
import { GET as getOpenApiRoute } from "@/app/api/openapi.json/route";

const tempRoots: string[] = [];
const reposToClose: SqliteResearchRepository[] = [];

function makeTempEnv(): { headers: Record<string, string>; altActor: ReturnType<typeof actorFromAccessContext> } {
  resetRateLimitBucketsForTest();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-p8-"));
  tempRoots.push(dir);
  const dbPath = path.join(dir, "test.db");

  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  process.env.RESEARCH_DATABASE_PATH = dbPath;
  process.env.RESEARCH_UPLOADS_DIR = path.join(dir, "uploads");
  process.env.RESEARCH_ARTIFACT_FILES_DIR = path.join(dir, "artifacts");
  process.env.RESEARCH_ACCESS_SECRET = "phase8-operator-secret-1234";
  process.env.RESEARCH_ENCRYPTION_KEY = "phase8-encryption-secret-32-chars!";
  process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED = "false";
  process.env.RESEARCH_ALLOW_PAID_MODEL_FALLBACK = "false";
  process.env.OPENROUTER_API_KEY = "sk-or-test-mock-key-0000000000";

  const repo = new SqliteResearchRepository(dbPath);
  reposToClose.push(repo);
  setResearchRepositoryForTest(repo);

  return {
    headers: {
      origin: "https://app.example.com",
      host: "app.example.com",
      authorization: "Bearer phase8-operator-secret-1234",
    },
    altActor: {
      actorId: "other_actor_99",
      kind: "operator",
      sessionId: "other_scope_99",
      ownerScope: "other_scope_99",
      authenticated: true,
      isLocalDevMode: false,
      permissions: ["conversations:read", "conversations:write", "capabilities:read"],
    },
  };
}

function opActor(headers: Record<string, string>) {
  return actorFromAccessContext(
    authenticateRequest(new Request("https://app.example.com/api/artifacts", { headers }))
  );
}

afterEach(() => {
  setProviderExecuteOverrideForTest(null);
  setResearchRepositoryForTest(null);
  while (reposToClose.length > 0) {
    try {
      reposToClose.pop()!.close();
    } catch {
      // ignore close error
    }
  }
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
});

describe("Phase 8: Research Productivity, Artifacts, Exports, Data Analysis & Automations", () => {
  it("1-4. manages artifact lifecycle, immutable versioning, verification downgrade on edit, job locks, duplicate & cross-scope isolation", async () => {
    const { headers, altActor } = makeTempEnv();
    const actor = opActor(headers);
    const artRepo = new SqliteArtifactRepository();
    const wsRepo = new SqliteWorkspaceRepository();
    const projRepo = new SqliteProjectRepository();
    const ws = wsRepo.ensureDefaultWorkspace(actor);
    const p1 = projRepo.createProject(actor, { workspaceId: ws.id, name: "Project One" });
    const p2 = projRepo.createProject(actor, { workspaceId: ws.id, name: "Project Two" });

    // Built-in templates check (12 docs + 8 presentations + 1 spreadsheet = 21+)
    const templates = listAllBuiltinArtifactTemplates();
    expect(templates.filter((t) => t.artifactType === "DOCUMENT").length).toBe(12);
    expect(templates.filter((t) => t.artifactType === "PRESENTATION").length).toBe(8);
    expect(templates.filter((t) => t.artifactType === "SPREADSHEET").length).toBe(1);

    // Create research-grounded artifact
    const created = artRepo.createArtifact(actor, {
      workspaceId: ws.id,
      projectId: p1.id,
      name: "Grounded Market Study",
      artifactType: "RESEARCH_REPORT",
      contentText: "# Market Study\n\nInitial cited finding [S1].",
      verificationStatus: "GROUNDED_RESEARCH",
      sourceRefs: [{ kind: "research_run", refId: "res_123", title: "Source Study" }],
    });
    expect(created.currentVersion).toBe(1);
    expect(created.verificationStatus).toBe("GROUNDED_RESEARCH");

    // Edit must create v2 and downgrade GROUNDED_RESEARCH -> EDITED_NEEDS_REVIEW
    const edited = artRepo.updateArtifact(actor, created.id, {
      contentText: "# Market Study\n\nManually edited text without verification.",
      changeSummary: "Edited Executive Summary",
    });
    expect(edited.currentVersion).toBe(2);
    expect(edited.verificationStatus).toBe("EDITED_NEEDS_REVIEW");

    // Diff & Restore v1
    const diff = artRepo.diffVersions(actor, created.id, 1, 2);
    expect(diff.addedLines.length).toBeGreaterThanOrEqual(1);
    expect(diff.removedLines.length).toBeGreaterThanOrEqual(1);

    const restored = artRepo.restoreVersion(actor, created.id, 1);
    expect(restored.currentVersion).toBe(3);
    expect(restored.contentText).toContain("Initial cited finding");

    // Duplicate & cross-project / cross-actor guards
    const dup = artRepo.duplicateArtifact(actor, created.id, "Cloned Study");
    expect(dup.id).not.toBe(created.id);
    expect(() => artRepo.requireArtifact(actor, created.id, p2.id)).toThrow();
    expect(artRepo.getArtifact(altActor, created.id)).toBeNull();

    // Job lock rejection check
    reposToClose[0]
      .getDatabaseHandle()
      .prepare("UPDATE artifact_versions SET locked_by_job_id = 'job_active_99' WHERE artifact_id = ? AND version = 3")
      .run(created.id);
    expect(() =>
      artRepo.updateArtifact(actor, created.id, { contentText: "Blocked overwrite" })
    ).toThrow(/locked/i);
  });

  it("5-8. produces genuine binary DOCX/PDF/XLSX/PPTX files, CWE-1236 safe CSV, and non-eval formula calculations", async () => {
    const { headers } = makeTempEnv();
    const actor = opActor(headers);
    const repo = new SqliteArtifactRepository();

    const doc = repo.createArtifact(actor, {
      name: "Board Memo",
      artifactType: "DOCUMENT",
      contentText: "# Board Update\n\n- Revenue grew 24% YoY.\n- Customer retention held at 94%.\n\n| Metric | Value |\n| --- | --- |\n| ARR | 4.2M |",
      verificationStatus: "UNVERIFIED",
    });

    const docxOut = await exportArtifactBinary(doc, "docx");
    expect(docxOut.buffer.subarray(0, 2).toString("ascii")).toBe("PK");
    expect(docxOut.buffer.includes(Buffer.from("word/document.xml"))).toBe(true);

    const docUnicode = repo.createArtifact(actor, {
      name: "Unicode Study",
      artifactType: "DOCUMENT",
      contentText: "# Unicode \u2014 Alpha \u2603 Snowman Summary\n\nBody paragraph.",
    });
    const pdfOut = await exportArtifactBinary(docUnicode, "pdf");
    expect(pdfOut.buffer.subarray(0, 5).toString("ascii")).toBe("%PDF-");
    expect(pdfOut.warnings.length).toBeGreaterThanOrEqual(1);

    // Spreadsheet formula evaluation & XLSX + CWE-1236 CSV export
    const workbook = evaluateWorkbookFormulas({
      title: "Financial Forecast",
      activeSheetId: "s1",
      sheets: [
        {
          id: "s1",
          name: "Forecast",
          freezeHeader: true,
          columns: [
            { key: "label", label: "Line Item", width: 20 },
            { key: "amount", label: "Amount", width: 15 },
            { key: "status", label: "Note", width: 20 },
          ],
          rows: [
            {
              label: { raw: "Q1", valueType: "string" },
              amount: { raw: 100, valueType: "number" },
              status: { raw: "=SUM(B2:B2)", formula: "=SUM(B2:B2)", valueType: "formula" },
            },
            {
              label: { raw: "Q2", valueType: "string" },
              amount: { raw: 200, valueType: "number" },
              status: { raw: "=AVERAGE(B2:B3)", formula: "=AVERAGE(B2:B3)", valueType: "formula" },
            },
            {
              label: { raw: "Check IF", valueType: "string" },
              amount: { raw: "=IF(B2>50, 99, 0)", formula: "=IF(B2>50, 99, 0)", valueType: "formula" },
              status: { raw: "=ROUND(12.345, 2)", formula: "=ROUND(12.345, 2)", valueType: "formula" },
            },
            {
              label: { raw: "Untrusted", valueType: "string" },
              amount: { raw: 0, valueType: "number" },
              status: { raw: "=cmd|' /C calc'!A0", valueType: "string" },
            },
          ],
        },
      ],
    });
    expect(workbook.sheets[0].rows[0].status.computed).toBe(100);
    expect(workbook.sheets[0].rows[1].status.computed).toBe(150);
    expect(workbook.sheets[0].rows[2].amount.computed).toBe(99);
    expect(workbook.sheets[0].rows[2].status.computed).toBe(12.35);

    // Untrusted CSV import must NOT treat leading '=' as formula
    const importedCsv = importCsvToWorkbook("Name,Payload\nAlice,=HYPERLINK(\"http://evil\")");
    expect(importedCsv.sheets[0].rows[0].col_1.valueType).toBe("string");
    expect(importedCsv.sheets[0].rows[0].col_1.formula).toBeUndefined();

    // CSV export prevents CWE-1236 formula execution
    const safeCsv = exportWorkbookToCsv(workbook);
    expect(safeCsv).toContain("\"'=cmd|' /C calc'!A0\"");

    // Circular formula detection
    const circular = evaluateWorkbookFormulas({
      title: "Cycle",
      activeSheetId: "s1",
      sheets: [
        {
          id: "s1",
          name: "Cycle",
          freezeHeader: true,
          columns: [
            { key: "a", label: "A", width: 12 },
            { key: "b", label: "B", width: 12 },
          ],
          rows: [
            {
              a: { raw: "=B2", formula: "=B2", valueType: "formula" },
              b: { raw: "=A2", formula: "=A2", valueType: "formula" },
            },
          ],
        },
      ],
    });
    expect(circular.sheets[0].rows[0].a.valueType).toBe("error");
    expect(circular.sheets[0].rows[0].a.error).toContain("CYCLE");

    const sheetArt = repo.createArtifact(actor, {
      name: "Forecast Workbook",
      artifactType: "SPREADSHEET",
      structuredData: workbook,
    });
    const xlsxOut = await exportArtifactBinary(sheetArt, "xlsx");
    expect(xlsxOut.buffer.subarray(0, 2).toString("ascii")).toBe("PK");
    expect(xlsxOut.buffer.includes(Buffer.from("xl/workbook.xml"))).toBe(true);

    const presArt = repo.createArtifact(actor, {
      name: "Executive Strategy Deck",
      artifactType: "PRESENTATION",
      structuredData: {
        title: "Executive Strategy",
        theme: "midnight",
        slideSize: "16:9",
        slides: [
          { id: "s1", layout: "title", title: "2026 Roadmap", subtitle: "Confidential" },
          { id: "s2", layout: "text", title: "Targets", bullets: ["Ship Phase 8", "Zero regressions"], notes: "Keep concise" },
        ],
      },
    });
    const pptxOut = await exportArtifactBinary(presArt, "pptx");
    expect(pptxOut.buffer.subarray(0, 2).toString("ascii")).toBe("PK");
    expect(pptxOut.buffer.includes(Buffer.from("ppt/presentation.xml"))).toBe(true);
  });

  it("9-12. executes deterministic data analysis, SVG charts, diagrams, sandboxed HTML preview, and unavailable sandbox contract", async () => {
    const { headers } = makeTempEnv();
    const actor = opActor(headers);

    const csv = "Region,Sales,Profit\nEast,10,2\nEast,20,4\nWest,30,6\nEast,10,2\nSouth,,8";
    const ds = parseCsvOrJsonToDataset({ title: "Sales CSV", csvText: csv });
    const profile = analyzeDatasetDeterministic(ds);
    expect(profile.rowCount).toBe(5);
    expect(profile.duplicateRowCount).toBe(1);
    const salesStat = profile.numericStats.find((s) => s.column === "Sales")!;
    expect(salesStat.count).toBe(4);
    expect(salesStat.missingCount).toBe(1);
    expect(salesStat.mean).toBe(17.5);
    expect(salesStat.sampleVariance).not.toBeNull();
    expect(salesStat.sampleVariance!).toBeGreaterThan(salesStat.populationVariance);

    const pivoted = pivotDatasetSummary(ds, {
      groupByColumn: "Region",
      valueColumn: "Sales",
      aggregation: "sum",
    });
    expect(pivoted.find((p) => p.group === "East")?.value).toBe(40);

    const transformed = transformDatasetDeterministic(ds, {
      deduplicate: true,
      filterColumn: "Region",
      filterOp: "eq",
      filterValue: "East",
    });
    expect(transformed.rows.length).toBe(2);

    const corr = computePearsonCorrelation(ds, "Sales", "Profit");
    expect(corr.correlation).toBe(1);

    const svg = renderChartSvg({
      chartType: "bar",
      title: "Sales <Script> Chart",
      labels: ["East", "West"],
      series: [{ name: "Rev", values: [40, 30] }],
    });
    expect(svg).toContain("<svg");
    expect(svg).toContain("&lt;Script&gt;");

    const diag = generateDiagramFromText("Flow", "flowchart", "Ingest -> Analyze -> Export");
    expect(diag.mermaidSource).toContain("flowchart LR");

    // HTML sandbox strips scripts, inline handlers, javascript: URIs
    const preview = buildSandboxedHtmlPreview(
      '<div>Hello<script>alert(1)</script><a href="javascript:steal()" onclick="evil()">x</a></div>'
    );
    expect(preview.scriptsStripped).toBe(true);
    expect(preview.sandboxAttribute).toBe("");
    expect(preview.safeSrcDoc).not.toContain("<script>");
    expect(preview.safeSrcDoc).not.toContain("onclick");
    expect(preview.safeSrcDoc).not.toContain("javascript:");
    expect(preview.safeSrcDoc).toContain("Content-Security-Policy");

    // Code execution sandbox stays UNAVAILABLE & functional artifact tools run via ToolExecutor
    const registry = new ToolRegistry();
    ensureBuiltinToolsRegistered(registry);
    const sandboxTool = registry.get("code_execution_sandbox")!;
    expect(sandboxTool.riskClass).toBe("UNAVAILABLE");
    expect(sandboxTool.isAvailable!().available).toBe(false);
    expect(UNAVAILABLE_CODE_SANDBOX.available).toBe(false);

    const execRepo = new SqliteExecutionRepository();
    const execRec = execRepo.createExecution(actor, {
      executionType: "agent",
      inputPrompt: "Generate chart",
      snapshot: {},
    });
    const executor = new ToolExecutor(registry, execRepo);
    const execChart = await executor.executeToolCall({
      actor,
      executionId: execRec.id,
      toolId: "chart_generate",
      argumentsJson: {
        name: "Agent Chart",
        spec: {
          chartType: "line",
          title: "Trend",
          labels: ["Jan", "Feb"],
          series: [{ name: "Users", values: [10, 25] }],
        },
      },
      permittedToolIds: new Set(["chart_generate"]),
      approvalPolicy: {
        requireApprovalForLocalWrites: false,
        requireApprovalForExternalReads: false,
        requireApprovalForExternalWrites: true,
        requireApprovalForDestructive: true,
        allowDelegation: false,
        allowedDelegateAgentIds: [],
      },
      ctx: { actor, executionId: execRec.id, signal: new AbortController().signal, permissions: actor.permissions },
    });
    expect(execChart.status).toBe("COMPLETED");

    // AI generation with mock gateway override
    setProviderExecuteOverrideForTest(async () => ({
      model_used: "google/gemini-2.0-flash-exp:free",
      provider: "openrouter",
      content: "# AI Generated Brief\n\nGrounded synthesis content.",
      usage: { prompt_tokens: 100, completion_tokens: 50, total_tokens: 150 },
    }));
    const aiDoc = await new ArtifactGenerator().generate(actor, {
      artifactType: "DOCUMENT",
      name: "AI Generated Spec",
      prompt: "Write a technical spec",
      apiKeys: { openrouterKey: "sk-or-test" },
      mockMode: false,
    });
    expect(aiDoc.contentText).toContain("AI Generated Brief");
  });

  it("13-17. runs scheduler calculations, occurrence dedup, budget & approval limits, event triggers without loops, and notifications", async () => {
    const { headers, altActor } = makeTempEnv();
    const actor = opActor(headers);
    const autoRepo = new SqliteAutomationRepository();
    const notifRepo = new SqliteNotificationRepository();

    expect(validateCronExpression("0 9 * * 1")).toBe(true);
    expect(validateCronExpression("invalid cron")).toBe(false);

    const next = computeNextRunAt(
      {
        mode: "schedule",
        frequency: "daily",
        hourUtc: 9,
        minuteUtc: 30,
        timezone: "America/New_York",
        missedRunPolicy: "skip",
        maxCatchUpRuns: 1,
        allowOverlap: false,
      },
      new Date("2026-11-29T10:00:00Z")
    );
    expect(next).toBeTruthy();

    // Missed-run skip policy skips stale past timestamp (>15 min lag) without catch-up storm
    const staleEval = evaluateDueOccurrences({
      trigger: {
        mode: "schedule",
        frequency: "daily",
        timezone: "UTC",
        missedRunPolicy: "skip",
        maxCatchUpRuns: 1,
        allowOverlap: false,
      },
      version: 1,
      nextRunAt: "2026-11-20T09:00:00.000Z",
      now: new Date("2026-11-29T10:00:00.000Z"),
    });
    expect(staleEval.dueOccurrences.length).toBe(0);

    // Create scheduled artifact automation with maxRunsPerDay=1 to test budget ceiling & occurrence dedup
    const aut = autoRepo.createAutomation(actor, {
      name: "Daily Summary Digest",
      automationType: "SCHEDULED_ARTIFACT_GENERATION",
      trigger: {
        mode: "schedule",
        frequency: "interval",
        intervalMinutes: 60,
        timezone: "UTC",
        missedRunPolicy: "catch_up_one",
        maxCatchUpRuns: 1,
        allowOverlap: false,
      },
      action: {
        targetResearchTopic: "AI Benchmarks",
        artifactType: "DOCUMENT",
        notifyOnComplete: true,
        notifyOnFailure: true,
      },
      budget: {
        maxRunsPerDay: 1,
        maxDurationMs: 60_000,
        maxModelCalls: 4,
        maxTokens: 10_000,
        allowPaidModel: false,
        requireApprovalForExternalWrites: true,
      },
    });

    // Force due in the past so tickDueAutomations runs it
    autoRepo.updateAutomation(actor, aut.id, {
      nextRunAt: new Date(Date.now() - 60_000).toISOString(),
    });
    const tick1 = await tickDueAutomations({ actor, mockMode: true });
    expect(tick1.triggered).toBe(1);

    // Duplicate same occurrenceKey must deduplicate cleanly
    const dupRun = await triggerAutomationRun({
      actor,
      automationId: aut.id,
      triggerType: "schedule",
      occurrenceKey: autoRepo.listRuns(actor, aut.id)[0]!.occurrenceKey,
      mockMode: true,
    });
    expect(dupRun.deduplicated).toBe(true);

    // Second manual run same day hits daily maxRunsPerDay=1 ceiling -> BLOCKED + budget_exhausted notification
    const blockedRun = await triggerAutomationRun({
      actor,
      automationId: aut.id,
      triggerType: "manual",
      mockMode: true,
    });
    expect(blockedRun.run.state).toBe("BLOCKED");

    // External delivery configured + requireApprovalForExternalWrites=true -> WAITING_FOR_APPROVAL
    const extAut = autoRepo.createAutomation(actor, {
      name: "External Mail Report",
      automationType: "MANUAL_AUTOMATION",
      trigger: {
        mode: "manual",
        timezone: "UTC",
        missedRunPolicy: "skip",
        maxCatchUpRuns: 1,
        allowOverlap: false,
      },
      action: {
        targetResearchTopic: "Weekly Metrics",
        artifactType: "MARKDOWN",
        externalDeliveryChannel: "email",
        externalDeliveryDestination: "team@example.com",
      },
    });
    const waitRes = await triggerAutomationRun({
      actor,
      automationId: extAut.id,
      triggerType: "manual",
      mockMode: true,
    });
    expect(waitRes.run.state).toBe("WAITING_FOR_APPROVAL");
    expect(waitRes.run.approvalId).toBeTruthy();

    // Event trigger + loop guard
    const evAut = autoRepo.createAutomation(actor, {
      name: "On Artifact Created Brief",
      automationType: "EVENT_TRIGGERED_AUTOMATION",
      trigger: {
        mode: "event",
        timezone: "UTC",
        missedRunPolicy: "skip",
        maxCatchUpRuns: 1,
        allowOverlap: false,
        eventTypes: ["research.completed"],
      },
      action: {
        targetResearchTopic: "Auto Post-Research Brief",
        artifactType: "MARKDOWN",
      },
    });
    const unsub = registerAutomationEventBridge({ mockMode: true });
    try {
      getApplicationEventBus().emit({
        eventType: "research.completed",
        resourceId: "res_999",
        actorScope: actor.ownerScope,
        payload: { topic: "Test" },
      });
      // Allow microtask queue to flush async event handler
      await new Promise((r) => setTimeout(r, 80));
      const evRuns = autoRepo.listRuns(actor, evAut.id);
      expect(evRuns.length).toBe(1);
    } finally {
      unsub();
    }

    // Notifications actor isolation & read/dismiss flow
    const notifs = notifRepo.listNotifications(actor);
    expect(notifs.items.length).toBeGreaterThanOrEqual(2);
    expect(notifs.unreadCount).toBeGreaterThanOrEqual(2);
    expect(notifRepo.listNotifications(altActor).items.length).toBe(0);
    notifRepo.markAllRead(actor);
    expect(notifRepo.listNotifications(actor).unreadCount).toBe(0);
  });

  it("18-20. verifies v9->v10 migration, HTTP routes (CSRF/auth/exports/data/automations/notifications), Capabilities & OpenAPI 0.9.0-phase8", async () => {
    const { headers } = makeTempEnv();

    // Verify clean v9 -> v10 schema migration upgrade
    const v9Db = new DatabaseSync(":memory:");
    applySchemaMigrations(v9Db, SCHEMA_MIGRATIONS.slice(0, 9));
    expect(
      (v9Db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version
    ).toBe(9);
    const upgrade = applySchemaMigrations(v9Db);
    expect(upgrade.previousVersion).toBe(9);
    expect(upgrade.currentVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(LATEST_SCHEMA_VERSION).toBe(10);
    const v10Tables = v9Db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all() as Array<{ name: string }>;
    const tableSet = new Set(v10Tables.map((t) => t.name));
    expect(tableSet.has("artifacts")).toBe(true);
    expect(tableSet.has("artifact_versions")).toBe(true);
    expect(tableSet.has("automations")).toBe(true);
    expect(tableSet.has("automation_runs")).toBe(true);
    expect(tableSet.has("notifications")).toBe(true);
    v9Db.close();

    // Unauthenticated API calls must return 401
    const unauth = await getArtifactsRoute(new Request("https://app.example.com/api/artifacts"));
    expect(unauth.status).toBe(401);

    // Cross-origin POST rejected (403)
    const crossOrigin = await postArtifactsRoute(
      new Request("https://app.example.com/api/artifacts", {
        method: "POST",
        headers: {
          ...headers,
          origin: "https://evil.example.com",
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: "X", artifactType: "DOCUMENT" }),
      })
    );
    expect(crossOrigin.status).toBe(403);

    // POST -> GET -> PATCH -> Export -> DELETE artifact API round-trip
    const createRes = await postArtifactsRoute(
      new Request("https://app.example.com/api/artifacts", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "API Research Memo",
          artifactType: "DOCUMENT",
          contentText: "# Memo\n\nLine 1",
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const createdJson = (await createRes.json()) as { artifact: { id: string } };
    const artId = createdJson.artifact.id;

    const patchRes = await patchArtifactRoute(
      new Request(`https://app.example.com/api/artifacts/${artId}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ contentText: "# Memo\n\nLine 1\nLine 2", changeSummary: "v2" }),
      }),
      { params: Promise.resolve({ artifactId: artId }) }
    );
    expect(patchRes.status).toBe(200);

    const detailRes = await getArtifactDetailRoute(
      new Request(`https://app.example.com/api/artifacts/${artId}`, { headers }),
      { params: Promise.resolve({ artifactId: artId }) }
    );
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as { versions: unknown[] };
    expect(detailJson.versions.length).toBe(2);

    const exportRes = await exportArtifactRoute(
      new Request(`https://app.example.com/api/artifacts/${artId}/export?format=docx`, { headers }),
      { params: Promise.resolve({ artifactId: artId }) }
    );
    expect(exportRes.status).toBe(200);
    const exportBuf = Buffer.from(await exportRes.arrayBuffer());
    expect(exportBuf.subarray(0, 2).toString("ascii")).toBe("PK");

    // POST /api/artifacts/generate (mockMode: true)
    const genRes = await generateArtifactRoute(
      new Request("https://app.example.com/api/artifacts/generate", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Generated Deck",
          artifactType: "PRESENTATION",
          prompt: "Summarize Q4 metrics",
          mockMode: true,
        }),
      })
    );
    expect(genRes.status).toBe(201);

    // Data analysis & Charts HTTP endpoints
    const analyzeRes = await dataAnalyzeRoute(
      new Request("https://app.example.com/api/data/analyze", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          csvText: "k,v\na,10\nb,20",
          operation: "profile",
          persistAsArtifact: true,
          artifactName: "API Dataset",
        }),
      })
    );
    expect(analyzeRes.status).toBe(200);
    const analyzeJson = (await analyzeRes.json()) as {
      codeExecutionUsed: boolean;
      artifact: { id: string };
    };
    expect(analyzeJson.codeExecutionUsed).toBe(false);
    expect(analyzeJson.artifact.id).toBeTruthy();

    const chartRes = await dataChartsRoute(
      new Request("https://app.example.com/api/data/charts", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          chartType: "bar",
          title: "HTTP Chart",
          labels: ["A", "B"],
          series: [{ name: "Score", values: [12, 18] }],
          persistAsArtifact: true,
        }),
      })
    );
    expect(chartRes.status).toBe(201);

    // Automations HTTP CRUD + list
    const autCreateRes = await postAutomationsRoute(
      new Request("https://app.example.com/api/automations", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "HTTP Automation",
          automationType: "SCHEDULED_ARTIFACT_GENERATION",
          trigger: {
            mode: "schedule",
            frequency: "daily",
            timezone: "UTC",
            missedRunPolicy: "skip",
            maxCatchUpRuns: 1,
            allowOverlap: false,
          },
          action: {
            targetResearchTopic: "Daily Briefing",
            artifactType: "DOCUMENT",
          },
        }),
      })
    );
    expect(autCreateRes.status).toBe(201);
    const autCreatedJson = (await autCreateRes.json()) as { automation: { id: string } };
    const autId = autCreatedJson.automation.id;

    expect(
      (
        await getAutomationsRoute(
          new Request("https://app.example.com/api/automations", { headers })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await getAutomationDetailRoute(
          new Request(`https://app.example.com/api/automations/${autId}`, { headers }),
          { params: Promise.resolve({ automationId: autId }) }
        )
      ).status
    ).toBe(200);
    expect(
      (
        await patchAutomationRoute(
          new Request(`https://app.example.com/api/automations/${autId}`, {
            method: "PATCH",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ actionCommand: "pause" }),
          }),
          { params: Promise.resolve({ automationId: autId }) }
        )
      ).status
    ).toBe(200);
    expect(
      (
        await deleteAutomationRoute(
          new Request(`https://app.example.com/api/automations/${autId}`, {
            method: "DELETE",
            headers,
          }),
          { params: Promise.resolve({ automationId: autId }) }
        )
      ).status
    ).toBe(200);

    // Notifications HTTP GET / PUT / POST
    expect(
      (
        await putNotificationsRoute(
          new Request("https://app.example.com/api/notifications", {
            method: "PUT",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ notifyOnArtifactGenerated: true }),
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await postNotificationsRoute(
          new Request("https://app.example.com/api/notifications", {
            method: "POST",
            headers: { ...headers, "content-type": "application/json" },
            body: JSON.stringify({ action: "mark_all_read" }),
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await getNotificationsRoute(
          new Request("https://app.example.com/api/notifications", { headers })
        )
      ).status
    ).toBe(200);

    // Delete artifact
    expect(
      (
        await deleteArtifactRoute(
          new Request(`https://app.example.com/api/artifacts/${artId}`, {
            method: "DELETE",
            headers,
          }),
          { params: Promise.resolve({ artifactId: artId }) }
        )
      ).status
    ).toBe(200);

    // Capability registry honesty check + OpenAPI 0.9.0-phase8
    const capRegistry = buildCapabilityRegistry({
      databaseReady: true,
      recoveryOk: true,
      anyProviderConfigured: false,
      searxngReady: false,
      crawl4aiReady: false,
      egressProxyReady: false,
      crawlRequireEgressProxy: false,
    });
    expect(capRegistry.capabilities.artifacts.status).toBe("AVAILABLE");
    expect(capRegistry.capabilities.automations.status).toBe("AVAILABLE");
    expect(capRegistry.capabilities.code_execution_sandbox.status).toBe("UNAVAILABLE");
    expect(capRegistry.capabilities.external_notifications.status).not.toBe("AVAILABLE");

    const capRes = await getCapabilitiesRoute(
      new Request("https://app.example.com/api/capabilities", { headers })
    );
    expect(capRes.status).toBe(200);

    const openApiRes = await getOpenApiRoute(
      new Request("https://app.example.com/api/openapi.json", { headers })
    );
    expect(openApiRes.status).toBe(200);
    const spec = (await openApiRes.json()) as {
      info: { version: string };
      paths: Record<string, unknown>;
    };
    expect(spec.info.version).toBe("0.9.0-phase8");
    expect(spec.paths["/api/artifacts"]).toBeTruthy();
    expect(spec.paths["/api/artifacts/{artifactId}/export"]).toBeTruthy();
    expect(spec.paths["/api/data/analyze"]).toBeTruthy();
    expect(spec.paths["/api/automations"]).toBeTruthy();
    expect(spec.paths["/api/notifications"]).toBeTruthy();
  });
});
