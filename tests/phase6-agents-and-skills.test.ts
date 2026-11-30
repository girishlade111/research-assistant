import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { buildCapabilityRegistry } from "@/lib/core/capabilities";
import { authenticateRequest, resetRateLimitBucketsForTest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { applySchemaMigrations, LATEST_SCHEMA_VERSION, SCHEMA_MIGRATIONS } from "@/lib/engine/run/migrations";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { setProviderExecuteOverrideForTest } from "@/lib/engine/providers/gateway";
import { SqliteAgentRepository } from "@/lib/engine/agents/repository";
import { SqliteSkillRepository } from "@/lib/engine/skills/repository";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { SqliteKnowledgeRepository } from "@/lib/engine/knowledge/repository";
import { ingestDocumentToKnowledgeBase } from "@/lib/engine/knowledge/ingestion";
import { SqliteMemoryRepository } from "@/lib/engine/memory/repository";
import { SqliteProjectRepository } from "@/lib/engine/projects/repository";
import { SqliteProjectResourceRepository } from "@/lib/engine/projects/resources";
import { SqliteWorkspaceRepository } from "@/lib/engine/workspaces/repository";
import { parseSkillMdPackage, substituteSkillVariables } from "@/lib/engine/skills/parser";
import { ToolExecutor } from "@/lib/engine/tools/executor";
import { defaultToolRegistry } from "@/lib/engine/tools/registry";
import { safeEvaluateMathExpression } from "@/lib/engine/tools/builtin-tools";
import { AgentRunner } from "@/lib/engine/agents/runner";
import { SqliteWorkflowRepository, validateWorkflowDag } from "@/lib/engine/workflows/repository";
import { executeWorkflowRuntime } from "@/lib/engine/workflows/runner";
import { GET as getAgentsRoute, POST as postAgentsRoute } from "@/app/api/agents/route";
import { GET as getAgentDetailRoute, PATCH as patchAgentRoute } from "@/app/api/agents/[agentId]/route";
import { POST as duplicateAgentRoute } from "@/app/api/agents/[agentId]/duplicate/route";
import { POST as restoreAgentVersionRoute } from "@/app/api/agents/[agentId]/versions/route";
import { GET as exportAgentRoute } from "@/app/api/agents/[agentId]/export/route";
import { POST as importAgentRoute } from "@/app/api/agents/import/route";
import { POST as executeAgentRoute } from "@/app/api/agents/[agentId]/execute/route";
import { GET as getSkillsRoute, POST as postSkillsRoute } from "@/app/api/skills/route";
import { POST as importSkillRoute } from "@/app/api/skills/import/route";
import { POST as decideApprovalRoute } from "@/app/api/tools/approvals/[approvalId]/route";
import { GET as getToolsRoute } from "@/app/api/tools/route";
import { GET as getWorkflowsRoute } from "@/app/api/workflows/route";
import { GET as getOpenApiRoute } from "@/app/api/openapi.json/route";

const tempRoots: string[] = [];
const reposToClose: SqliteResearchRepository[] = [];

function makeTempEnv(): { headers: Record<string, string>; altHeaders: Record<string, string> } {
  resetRateLimitBucketsForTest();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-p6-"));
  tempRoots.push(dir);
  const dbPath = path.join(dir, "test.db");
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  process.env.RESEARCH_DATABASE_PATH = dbPath;
  process.env.RESEARCH_UPLOADS_DIR = path.join(dir, "uploads");
  process.env.RESEARCH_ACCESS_SECRET = "phase6-operator-secret-1234";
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
      authorization: "Bearer phase6-operator-secret-1234",
    },
    altHeaders: {
      origin: "https://app.example.com",
      host: "app.example.com",
      cookie: "resagent_session=other_session",
    },
  };
}

function opActor(headers: Record<string, string>) {
  return actorFromAccessContext(authenticateRequest(new Request("https://app.example.com/api/agents", { headers })));
}

afterEach(() => {
  setProviderExecuteOverrideForTest(null);
  setResearchRepositoryForTest(null);
  while (reposToClose.length > 0) {
    try {
      reposToClose.pop()!.close();
    } catch {
      // ignore close errors
    }
  }
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup locks
    }
  }
});

describe("Phase 6: Agents, Skills, Tools, Approvals & Workflows", () => {
  it("1-3. creates custom agents, clones 12 built-ins without mutating globals, enforces ownership, and preserves version snapshots", async () => {
    const { headers } = makeTempEnv();

    const listRes = await getAgentsRoute(new Request("https://app.example.com/api/agents", { headers }));
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { items: Array<{ id: string; agentType: string }> };
    expect(listData.items.filter((a) => a.agentType === "BUILTIN").length).toBeGreaterThanOrEqual(12);

    const mutBuiltin = await patchAgentRoute(
      new Request("https://app.example.com/api/agents/builtin_general_assistant", {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ name: "Hacked" }),
      }),
      { params: Promise.resolve({ agentId: "builtin_general_assistant" }) }
    );
    expect(mutBuiltin.status).toBe(403);

    const createRes = await postAgentsRoute(
      new Request("https://app.example.com/api/agents", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Policy Analyst",
          description: "Inspects internal policy guidelines",
          instructions: { role: "Auditor", objective: "Audit clauses", customInstructions: "" },
          enabledTools: ["calculator", "knowledge_search"],
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const { agent } = (await createRes.json()) as { agent: { id: string; version: number } };
    expect(agent.version).toBe(1);

    // Ownership isolation against another actor
    const alpha = opActor(headers);
    const beta = { ...alpha, actorId: "beta", ownerScope: "session:beta", sessionId: "beta" };
    expect(new SqliteAgentRepository().getAgent(beta, agent.id)).toBeNull();

    const updRes = await patchAgentRoute(
      new Request(`https://app.example.com/api/agents/${agent.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ description: "Updated v2 description", changeNote: "Refine desc" }),
      }),
      { params: Promise.resolve({ agentId: agent.id }) }
    );
    expect(updRes.status).toBe(200);
    expect((await updRes.json()).agent.version).toBe(2);

    const restRes = await restoreAgentVersionRoute(
      new Request(`https://app.example.com/api/agents/${agent.id}/versions`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ versionNumber: 1 }),
      }),
      { params: Promise.resolve({ agentId: agent.id }) }
    );
    expect(restRes.status).toBe(200);
    expect((await restRes.json()).agent.description).toBe("Inspects internal policy guidelines");

    const cloneRes = await duplicateAgentRoute(
      new Request("https://app.example.com/api/agents/builtin_coding_agent/duplicate", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ name: "My Coding Clone" }),
      }),
      { params: Promise.resolve({ agentId: "builtin_coding_agent" }) }
    );
    expect(cloneRes.status).toBe(201);

    const expRes = await exportAgentRoute(
      new Request(`https://app.example.com/api/agents/${agent.id}/export`, { headers }),
      { params: Promise.resolve({ agentId: agent.id }) }
    );
    const bundle = await expRes.json();
    expect(JSON.stringify(bundle)).not.toContain("sk-or-test");

    const impRes = await importAgentRoute(
      new Request("https://app.example.com/api/agents/import", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ bundle, activateImmediately: false }),
      })
    );
    expect(impRes.status).toBe(201);
    expect((await impRes.json()).agent.status).toBe("DRAFT");

    const detailRes = await getAgentDetailRoute(
      new Request(`https://app.example.com/api/agents/${agent.id}`, { headers }),
      { params: Promise.resolve({ agentId: agent.id }) }
    );
    expect(detailRes.status).toBe(200);
  });

  it("4-8. manages 24 built-in skills, safe SKILL.md parsing, variable validation, non-executable scripts, and path traversal rejection", async () => {
    const { headers } = makeTempEnv();
    const actor = opActor(headers);

    const listRes = await getSkillsRoute(new Request("https://app.example.com/api/skills", { headers }));
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { items: Array<{ skillType: string }> };
    expect(listData.items.filter((s) => s.skillType === "BUILTIN").length).toBeGreaterThanOrEqual(24);

    const badPathRes = await importSkillRoute(
      new Request("https://app.example.com/api/skills/import", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          rawSkillMd: "---\nname: evil-skill\ndescription: Bad path\n---\nInstructions",
          resources: [{ relativePath: "../../etc/passwd", contentText: "root:x" }],
        }),
      })
    );
    expect(badPathRes.status).toBe(400);

    expect(() =>
      parseSkillMdPackage({
        rawSkillMd: "---\nname: !!js/function 'function(){}'\ndescription: x\n---\nBody",
      })
    ).toThrow();

    const importRes = await importSkillRoute(
      new Request("https://app.example.com/api/skills/import", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          rawSkillMd:
            "---\nname: audit-skill\ndescription: Verify {{component}}\nmetadata:\n  category: development\n  requested_tools: [calculator]\n---\n\nCheck {{component}} carefully.",
          resources: [
            { relativePath: "references/guide.md", contentText: "# Reference\nRule 1" },
            { relativePath: "scripts/helper.py", contentText: "print('should never execute')" },
          ],
          activateImmediately: false,
        }),
      })
    );
    expect(importRes.status).toBe(201);
    const imported = (await importRes.json()) as {
      skill: { id: string; status: string };
      inertScriptsDetected: boolean;
      warnings: string[];
    };
    expect(imported.skill.status).toBe("DRAFT");
    expect(imported.inertScriptsDetected).toBe(true);
    expect(imported.warnings.length).toBeGreaterThan(0);

    const resFiles = new SqliteSkillRepository().listSkillResources(actor, imported.skill.id);
    expect(resFiles.every((f) => f.executable === false)).toBe(true);

    const skRes = await postSkillsRoute(
      new Request("https://app.example.com/api/skills", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Custom Checklist",
          description: "Audit variable handling",
          instructionsMarkdown: "Inspect {{target}} with priority {{priority}}",
          variables: [
            { name: "target", label: "Target", type: "string", required: true },
            { name: "priority", label: "Priority", type: "enum", required: true, enumOptions: ["high", "low"] },
          ],
        }),
      })
    );
    expect(skRes.status).toBe(201);

    const subOk = substituteSkillVariables(
      "Inspect {{target}} with priority {{priority}}",
      [
        { name: "target", label: "Target", type: "string", required: true },
        { name: "priority", label: "Priority", type: "enum", required: true, enumOptions: ["high", "low"] },
      ],
      { target: "API Gateway", priority: "high" }
    );
    expect(subOk.missingRequired).toEqual([]);
    expect(subOk.resolvedText).toBe("Inspect API Gateway with priority high");

    const subMissing = substituteSkillVariables(
      "Inspect {{target}}",
      [{ name: "target", label: "Target", type: "string", required: true }],
      {}
    );
    expect(subMissing.missingRequired).toEqual(["target"]);
  });

  it("9-13. enforces tool argument validation, unauthorized tool rejection, argument-bound approval & replay protection, KB isolation, and disabled memory", async () => {
    const { headers } = makeTempEnv();

    const toolsRes = await getToolsRoute(new Request("https://app.example.com/api/tools", { headers }));
    expect(toolsRes.status).toBe(200);
    const toolsJson = (await toolsRes.json()) as {
      tools: Array<{ id: string; availability: string }>;
    };
    expect(toolsJson.tools.length).toBeGreaterThanOrEqual(30);
    expect(toolsJson.tools.find((t) => t.id === "code_execution_sandbox")?.availability).toBe("UNAVAILABLE");
    expect(safeEvaluateMathExpression("(12 + 8) * 3 / 2")).toBe(30);

    const alphaActor = opActor(headers);
    const betaActor = { ...alphaActor, actorId: "beta", sessionId: "beta", ownerScope: "session:beta" };

    const ws = new SqliteWorkspaceRepository().ensureDefaultWorkspace(alphaActor);
    const proj = new SqliteProjectRepository().createProject(alphaActor, { workspaceId: ws.id, name: "P6 Alpha Proj" });
    const kbRepo = new SqliteKnowledgeRepository();
    const alphaKb = kbRepo.createKnowledgeBase(alphaActor, { name: "Alpha KB", scope: "project", projectId: proj.id });
    await ingestDocumentToKnowledgeBase(alphaActor, {
      kbId: alphaKb.id,
      title: "Alpha Spec",
      sourceType: "pasted_text",
      contentText: "Maximum retry delay is 45 seconds cleanly bounded.",
    });

    const betaKb = kbRepo.createKnowledgeBase(betaActor, { name: "Beta Secret KB", scope: "personal" });
    await ingestDocumentToKnowledgeBase(betaActor, {
      kbId: betaKb.id,
      title: "Beta Confidential",
      sourceType: "pasted_text",
      contentText: "TOP_SECRET_BETA_TOKEN",
    });

    const memRepo = new SqliteMemoryRepository();
    memRepo.createMemory(alphaActor, {
      scope: "personal",
      category: "user_preference",
      content: "ALWAYS_REMEMBER_DISABLE_CHECK",
    });
    memRepo.updatePreferences(alphaActor, { memoryEnabled: false });

    const execRepo = new SqliteExecutionRepository();
    const toolExecutor = new ToolExecutor(defaultToolRegistry, execRepo);

    const fakeExec = execRepo.createExecution(alphaActor, {
      executionType: "agent",
      projectId: proj.id,
      inputPrompt: "test",
      snapshot: {},
    });
    await expect(
      toolExecutor.executeToolCall({
        actor: alphaActor,
        executionId: fakeExec.id,
        toolId: "project_note_create",
        argumentsJson: { title: "x", contentMarkdown: "y" },
        permittedToolIds: new Set(["calculator"]),
        approvalPolicy: {
          requireApprovalForLocalWrites: true,
          requireApprovalForExternalReads: false,
          requireApprovalForExternalWrites: true,
          requireApprovalForDestructive: true,
          allowDelegation: false,
          allowedDelegateAgentIds: [],
        },
        ctx: { actor: alphaActor, projectId: proj.id, signal: new AbortController().signal, permissions: alphaActor.permissions },
      })
    ).rejects.toThrow();

    let turn = 0;
    setProviderExecuteOverrideForTest(async ({ options }) => {
      turn += 1;
      const joinedPrompt = options.messages.map((m) => m.content).join("\n");
      expect(joinedPrompt).not.toContain("ALWAYS_REMEMBER_DISABLE_CHECK");
      expect(joinedPrompt).not.toContain("TOP_SECRET_BETA_TOKEN");

      if (turn === 1) {
        return {
          content: "",
          toolCalls: [
            {
              id: "call_write_note",
              name: "project_note_create",
              arguments: { projectId: proj.id, title: "Approved Agent Note", contentMarkdown: "Created cleanly" },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 15, total_tokens: 55 },
          model_used: "mock-tool-model",
          provider: "openrouter",
          durationMs: 10,
        };
      }
      return {
        content: "Note creation finished cleanly.",
        usage: { prompt_tokens: 50, completion_tokens: 15, total_tokens: 65 },
        model_used: "mock-tool-model",
        provider: "openrouter",
        durationMs: 10,
      };
    });

    const writerAgent = new SqliteAgentRepository().createAgent(alphaActor, {
      name: "Note Writer",
      description: "Creates approved project notes",
      projectId: proj.id,
      scope: "PROJECT",
      instructions: { role: "Writer", objective: "Create notes", customInstructions: "" },
      enabledTools: ["project_note_create", "knowledge_search"],
      knowledgeConfig: { enabled: true, allowedKbIds: [alphaKb.id, betaKb.id], includeProjectResources: true },
    });
    expect(writerAgent.knowledgeConfig.allowedKbIds).toEqual([alphaKb.id]);

    const runRes = await executeAgentRoute(
      new Request(`https://app.example.com/api/agents/${writerAgent.id}/execute`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ prompt: "Maximum retry delay?", projectId: proj.id }),
      }),
      { params: Promise.resolve({ agentId: writerAgent.id }) }
    );
    expect(runRes.status).toBe(200);
    const runJson = (await runRes.json()) as {
      execution: { id: string; status: string };
      approvals: Array<{ id: string }>;
    };
    expect(runJson.execution.status).toBe("WAITING_FOR_APPROVAL");
    const approvalId = runJson.approvals[0].id;

    const approveRes = await decideApprovalRoute(
      new Request(`https://app.example.com/api/tools/approvals/${approvalId}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ decision: "approve", resumeExecution: true }),
      }),
      { params: Promise.resolve({ approvalId }) }
    );
    expect(approveRes.status).toBe(200);
    expect((await approveRes.json()).execution.status).toBe("COMPLETED");
    const notes = new SqliteProjectResourceRepository().listNotes(alphaActor, proj.id);
    expect(notes.some((n) => n.title === "Approved Agent Note")).toBe(true);

    const replayRes = await decideApprovalRoute(
      new Request(`https://app.example.com/api/tools/approvals/${approvalId}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ decision: "approve", resumeExecution: true }),
      }),
      { params: Promise.resolve({ approvalId }) }
    );
    expect(replayRes.status).toBe(409);
  });

  it("14-18. runs bounded multi-turn tool loop, enforces delegation permission intersection, cycle/depth prevention, and shared budgets", async () => {
    const { headers } = makeTempEnv();
    const actor = opActor(headers);

    const agRepo = new SqliteAgentRepository();
    const child = agRepo.createAgent(actor, {
      name: "Delegate Child",
      description: "Subagent",
      instructions: { role: "Helper", objective: "Calculate things", customInstructions: "" },
      enabledTools: ["calculator", "project_note_create"],
      limits: { maxSteps: 8, maxModelCalls: 8, maxTokenBudget: 50000 },
    });

    const parent = agRepo.createAgent(actor, {
      name: "Coordinator Parent",
      description: "Parent coordinator",
      instructions: { role: "Lead", objective: "Delegate cleanly", customInstructions: "" },
      enabledTools: ["calculator", "agent_delegate"],
      limits: { maxSteps: 6, maxModelCalls: 6, maxDelegationDepth: 1, maxDelegatedAgents: 2, maxTokenBudget: 20000 },
      approvalPolicy: {
        requireApprovalForLocalWrites: true,
        requireApprovalForExternalReads: false,
        requireApprovalForExternalWrites: true,
        requireApprovalForDestructive: true,
        allowDelegation: true,
        allowedDelegateAgentIds: [child.id],
      },
    });

    let stepNum = 0;
    setProviderExecuteOverrideForTest(async ({ options }) => {
      stepNum += 1;
      const declaredNames = (options.tools ?? []).map((t) => t.name);
      if (stepNum === 1) {
        return {
          content: "",
          toolCalls: [{ id: "del_1", name: "agent_delegate", arguments: { targetAgentId: child.id, task: "Compute 9*9" } }],
          usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 },
          model_used: "mock-model",
          provider: "openrouter",
        };
      }
      if (stepNum === 2) {
        expect(declaredNames).toContain("calculator");
        expect(declaredNames).not.toContain("project_note_create");
        return {
          content: "",
          toolCalls: [{ id: "calc_1", name: "calculator", arguments: { expression: "9*9" } }],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
          model_used: "mock-model",
          provider: "openrouter",
        };
      }
      if (stepNum === 3) {
        return {
          content: "81",
          usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
          model_used: "mock-model",
          provider: "openrouter",
        };
      }
      return {
        content: "Delegated answer is 81.",
        usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 },
        model_used: "mock-model",
        provider: "openrouter",
      };
    });

    const runner = new AgentRunner();
    const exec = await runner.run({
      actor,
      agentId: parent.id,
      prompt: "Ask child to compute 9*9",
      apiKeys: { openrouterKey: "sk-or-test" },
    });
    expect(exec.status).toBe("COMPLETED");
    expect(exec.outputText).toBe("Delegated answer is 81.");
    expect(exec.usage.totalTokens).toBe(135);
    expect(exec.usage.delegatedAgents).toBe(1);

    const cyclic = agRepo.createAgent(actor, {
      name: "Cyclic Agent",
      description: "Loops",
      instructions: { role: "Loop", objective: "Self loop", customInstructions: "" },
      enabledTools: ["agent_delegate"],
      approvalPolicy: {
        requireApprovalForLocalWrites: true,
        requireApprovalForExternalReads: false,
        requireApprovalForExternalWrites: true,
        requireApprovalForDestructive: true,
        allowDelegation: true,
        allowedDelegateAgentIds: [],
      },
    });
    setProviderExecuteOverrideForTest(async () => ({
      content: "",
      toolCalls: [{ id: "cyc_1", name: "agent_delegate", arguments: { targetAgentId: cyclic.id, task: "loop" } }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      model_used: "mock-model",
      provider: "openrouter",
    }));
    const cycExec = await runner.run({
      actor,
      agentId: cyclic.id,
      prompt: "Loop test",
      apiKeys: { openrouterKey: "sk-or-test" },
    });
    expect(cycExec.status).toBe("FAILED");
    expect(cycExec.errorMessage).toContain("Delegation cycle prevented");
  });

  it("19-23. validates workflow cycles, runs workflows with cancellation/terminal accuracy, migrates synthetic v7->v8 cleanly, and updates Capabilities & OpenAPI 0.7.0-phase6", async () => {
    const { headers } = makeTempEnv();
    const actor = opActor(headers);

    const badDag = validateWorkflowDag(
      [
        { id: "a", type: "user_input", label: "A", dependsOn: ["b"] },
        { id: "b", type: "aggregate", label: "B", dependsOn: ["a"] },
      ],
      []
    );
    expect(badDag.valid).toBe(false);

    const wfRes = await getWorkflowsRoute(new Request("https://app.example.com/api/workflows", { headers }));
    expect(wfRes.status).toBe(200);
    const wfList = (await wfRes.json()) as { items: Array<{ id: string }> };
    expect(wfList.items.length).toBeGreaterThanOrEqual(8);

    const customWf = new SqliteWorkflowRepository().createWorkflow(actor, {
      name: "Calc Then Format",
      description: "Deterministic pipeline",
      nodes: [
        { id: "step1", type: "tool", label: "Math", toolId: "calculator", toolArgs: { expression: "{{expr}}" }, dependsOn: [] },
        { id: "step2", type: "aggregate", label: "Format", promptTemplate: "Computed={{prev.step1}}", dependsOn: ["step1"] },
      ],
      inputSchema: [{ name: "expr", label: "Expression", required: true }],
    });

    const wfExec = await executeWorkflowRuntime({
      actor,
      workflowId: customWf.id,
      inputs: { expr: "21 * 2" },
      apiKeys: {},
    });
    expect(wfExec.status).toBe("COMPLETED");
    expect(wfExec.outputText).toContain("42");

    const cancelAbort = new AbortController();
    cancelAbort.abort();
    const cancelledWf = await executeWorkflowRuntime({
      actor,
      workflowId: customWf.id,
      inputs: { expr: "5 + 5" },
      apiKeys: {},
      signal: cancelAbort.signal,
    });
    expect(cancelledWf.status).toBe("CANCELLED");

    const synthDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-v7-mig-"));
    tempRoots.push(synthDir);
    const synthDb = new DatabaseSync(path.join(synthDir, "v7.db"));
    applySchemaMigrations(synthDb, SCHEMA_MIGRATIONS.filter((m) => m.version <= 7));
    synthDb
      .prepare(
        "INSERT INTO knowledge_bases (id, owner_scope, owner_actor_id, scope, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run("kb_legacy", "session:x", "operator", "personal", "Legacy KB", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");

    const upgrade = applySchemaMigrations(synthDb, SCHEMA_MIGRATIONS);
    expect(upgrade.previousVersion).toBe(7);
    expect(upgrade.currentVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(LATEST_SCHEMA_VERSION).toBe(10);
    expect(
      (synthDb.prepare("SELECT name FROM knowledge_bases WHERE id = 'kb_legacy'").get() as { name: string }).name
    ).toBe("Legacy KB");
    synthDb.close();

    const caps = buildCapabilityRegistry({
      databaseReady: true,
      recoveryOk: true,
      anyProviderConfigured: true,
      embeddingProviderConfigured: false,
      searxngReady: false,
      crawl4aiReady: false,
      egressProxyReady: false,
      crawlRequireEgressProxy: false,
    });
    expect(caps.capabilities.agents.status).toBe("AVAILABLE");
    expect(caps.capabilities.skills.status).toBe("AVAILABLE");
    expect(caps.capabilities.tool_registry.status).toBe("AVAILABLE");
    expect(caps.capabilities.tool_approvals.status).toBe("AVAILABLE");
    expect(caps.capabilities.workflows.status).toBe("AVAILABLE");
    expect(caps.capabilities.plugins.status).toBe("AVAILABLE");
    expect(caps.capabilities.connectors.status).toBe("AVAILABLE");
    expect(caps.capabilities.automations.status).toBe("AVAILABLE");

    const openApiRes = await getOpenApiRoute(
      new Request("https://app.example.com/api/openapi.json", { headers })
    );
    expect(openApiRes.status).toBe(200);
    const spec = await openApiRes.json();
    expect(spec.info.version).toBe("0.9.0-phase8");
    expect(spec.paths["/api/agents"]).toBeTruthy();
    expect(spec.paths["/api/skills"]).toBeTruthy();
    expect(spec.paths["/api/workflows"]).toBeTruthy();
    expect(spec.paths["/api/executions"]).toBeTruthy();
  });
});
