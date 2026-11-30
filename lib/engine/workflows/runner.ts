import type { AgentExecutionRecord } from "../../core/agents";
import type { AuthenticatedActor, ToolExecutionContext } from "../../core/contracts";
import type { WorkflowNodeDefinition } from "../../core/workflows";
import { ResearchError } from "../errors";
import { assembleKnowledgeContext } from "../knowledge/rag";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { executeSkillRuntime } from "../skills/runtime";
import { ToolExecutor } from "../tools/executor";
import { defaultToolRegistry } from "../tools/registry";
import { AgentRunner, SharedExecutionBudgetTracker } from "../agents/runner";
import { SqliteExecutionRepository } from "../agents/executions";
import type { ApiKeys } from "../types";
import { evaluateWorkflowConditionClause, SqliteWorkflowRepository, validateWorkflowDag } from "./repository";

function renderTemplate(template: string, inputs: Record<string, unknown>, prevOutputs: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) => {
    if (key.startsWith("prev.")) {
      const nodeId = key.slice(5);
      return prevOutputs[nodeId] ?? "";
    }
    if (inputs[key] !== undefined && inputs[key] !== null) {
      return typeof inputs[key] === "string" ? (inputs[key] as string) : JSON.stringify(inputs[key]);
    }
    return "";
  });
}

function renderToolArgs(
  rawArgs: Record<string, unknown> | undefined,
  inputs: Record<string, unknown>,
  prevOutputs: Record<string, string>
): Record<string, unknown> {
  if (!rawArgs) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    out[k] = typeof v === "string" ? renderTemplate(v, inputs, prevOutputs) : v;
  }
  return out;
}

export async function executeWorkflowRuntime(params: {
  actor: AuthenticatedActor;
  workflowId: string;
  inputs?: Record<string, unknown>;
  workspaceId?: string;
  projectId?: string;
  conversationId?: string;
  allowPaidModel?: boolean;
  mockMode?: boolean;
  apiKeys: ApiKeys;
  signal?: AbortSignal;
}): Promise<AgentExecutionRecord> {
  const wfRepo = new SqliteWorkflowRepository();
  const execRepo = new SqliteExecutionRepository();
  const wf = wfRepo.requireWorkflow(params.actor, params.workflowId);

  const dagCheck = validateWorkflowDag(wf.nodes, wf.edges);
  if (!dagCheck.valid) {
    throw new ResearchError(`Invalid workflow DAG: ${dagCheck.errors.join("; ")}`, "invalid_request", {
      statusCode: 400,
    });
  }

  const inputs = params.inputs ?? {};
  for (const field of wf.inputSchema) {
    const val = inputs[field.name] ?? field.defaultValue;
    if (field.required && (val === undefined || val === null || String(val).trim() === "")) {
      throw new ResearchError(`Workflow input "${field.name}" is required`, "invalid_request", { statusCode: 400 });
    }
  }

  const sharedBudget = new SharedExecutionBudgetTracker({
    maxSteps: wf.policy.maxSteps,
    maxModelCalls: Math.min(24, wf.policy.maxSteps),
    maxToolCalls: 24,
    maxDelegationDepth: 2,
    maxDelegatedAgents: 6,
    maxConcurrentDelegations: Math.min(3, wf.policy.maxParallelNodes),
    maxTokenBudget: wf.policy.maxTokenBudget,
    maxDurationMs: 180_000,
    maxCostUsd: null,
  });

  const exec = execRepo.createExecution(params.actor, {
    executionType: "workflow",
    workspaceId: params.workspaceId ?? wf.workspaceId,
    projectId: params.projectId ?? wf.projectId,
    conversationId: params.conversationId,
    workflowId: wf.id,
    workflowVersion: wf.version,
    status: "RUNNING",
    resumable: false,
    inputPrompt: JSON.stringify(inputs),
    inputMetadata: { inputs, orchestrationMode: wf.policy.orchestrationMode },
    snapshot: {
      workflowId: wf.id,
      version: wf.version,
      nodes: wf.nodes,
      policy: wf.policy,
    },
  });

  execRepo.appendEvent(params.actor, exec.id, "execution_started", `Started workflow "${wf.name}" (v${wf.version})`, {
    workflowId: wf.id,
    orchestrationMode: wf.policy.orchestrationMode,
  });

  const prevOutputs: Record<string, string> = {};
  const nodeFailures: string[] = [];
  const completedSet = new Set<string>();
  const agentRunner = new AgentRunner();
  const toolExecutor = new ToolExecutor(defaultToolRegistry, execRepo);
  let stepSeq = 0;

  try {
    // Execute DAG level-by-level respecting dependencies and maxParallelNodes
    while (completedSet.size < wf.nodes.length) {
      const flags = execRepo.isCancelOrPauseRequested(exec.id);
      if (params.signal?.aborted || flags.cancelRequested) {
        return execRepo.updateExecution(params.actor, exec.id, {
          status: "CANCELLED",
          completedSteps: stepSeq,
          outputText: Object.values(prevOutputs).join("\n\n") || undefined,
          usage: sharedBudget.getUsageSnapshot(),
        });
      }

      const readyNodes = wf.nodes.filter(
        (n) => !completedSet.has(n.id) && n.dependsOn.every((dep) => completedSet.has(dep))
      );
      if (readyNodes.length === 0) {
        throw new ResearchError("Workflow deadlock detected", "invalid_request");
      }

      const batchSize =
        wf.policy.orchestrationMode === "PARALLEL" ? Math.max(1, wf.policy.maxParallelNodes) : 1;
      const batch = readyNodes.slice(0, batchSize);

      const runSingleNode = async (node: WorkflowNodeDefinition): Promise<void> => {
        if (!sharedBudget.tryConsumeStep()) {
          throw new ResearchError("Workflow maxSteps budget exceeded", "budget_exhausted");
        }
        const startedAt = new Date().toISOString();
        let nodeOutput = "";

        try {
          if (node.type === "user_input") {
            nodeOutput = JSON.stringify(inputs);
          } else if (node.type === "condition") {
            const passed = node.condition
              ? evaluateWorkflowConditionClause(node.condition, { ...inputs, ...prevOutputs })
              : true;
            nodeOutput = passed ? "true" : "false";
          } else if (node.type === "aggregate" || node.type === "output") {
            nodeOutput = node.promptTemplate
              ? renderTemplate(node.promptTemplate, inputs, prevOutputs)
              : Object.entries(prevOutputs)
                  .map(([k, v]) => `### ${k}\n${v}`)
                  .join("\n\n");
          } else if (node.type === "knowledge") {
            const q = renderTemplate(node.promptTemplate || "{{topic}}", inputs, prevOutputs) || "summary";
            const kbIds =
              node.knowledgeKbIds?.length
                ? node.knowledgeKbIds
                : new SqliteKnowledgeRepository()
                    .listKnowledgeBases(params.actor, { projectId: params.projectId ?? wf.projectId })
                    .map((k) => k.id);
            if (kbIds.length === 0) {
              nodeOutput = "No authorized Knowledge Bases selected or available in scope.";
            } else {
              const rag = await assembleKnowledgeContext({
                actor: params.actor,
                query: q,
                kbIds,
                projectId: params.projectId ?? wf.projectId,
                workspaceId: params.workspaceId ?? wf.workspaceId,
                conversationId: params.conversationId,
                strategy: "auto",
                maxTokenBudget: 2400,
              });
              nodeOutput = rag.contextText || "No matching passages found.";
            }
          } else if (node.type === "tool") {
            const toolId = node.toolId ?? "";
            const toolArgs = renderToolArgs(node.toolArgs, inputs, prevOutputs);
            const allAvailable = new Set(
              defaultToolRegistry.listAll(params.actor).map((t) => t.id)
            );
            const toolCtx: ToolExecutionContext = {
              actor: params.actor,
              conversationId: params.conversationId,
              workspaceId: params.workspaceId ?? wf.workspaceId,
              projectId: params.projectId ?? wf.projectId,
              executionId: exec.id,
              signal: params.signal ?? new AbortController().signal,
              permissions: params.actor.permissions,
              apiKeys: params.apiKeys,
            };
            const res = await toolExecutor.executeToolCall({
              actor: params.actor,
              executionId: exec.id,
              toolId,
              argumentsJson: toolArgs,
              permittedToolIds: allAvailable,
              approvalPolicy: {
                requireApprovalForLocalWrites: true,
                requireApprovalForExternalReads: false,
                requireApprovalForExternalWrites: true,
                requireApprovalForDestructive: true,
                allowDelegation: false,
                allowedDelegateAgentIds: [],
              },
              ctx: toolCtx,
              consumeToolBudget: () => sharedBudget.tryConsumeToolCall(),
            });
            if (res.status === "WAITING_FOR_APPROVAL") {
              throw new ResearchError(`Tool "${toolId}" requires explicit approval`, "unauthorized");
            }
            nodeOutput =
              res.status === "COMPLETED"
                ? JSON.stringify(res.output ?? {})
                : `Tool ${res.status}: ${res.errorMessage ?? "unavailable"}`;
          } else if (node.type === "skill") {
            const prompt = renderTemplate(node.promptTemplate || "", inputs, prevOutputs);
            const skRes = await executeSkillRuntime({
              actor: params.actor,
              skillId: node.skillId!,
              inputs: { ...inputs, input: prompt },
              workspaceId: params.workspaceId ?? wf.workspaceId,
              projectId: params.projectId ?? wf.projectId,
              conversationId: params.conversationId,
              allowPaidModel: params.allowPaidModel,
              mockMode: params.mockMode,
              apiKeys: params.apiKeys,
              signal: params.signal,
            });
            nodeOutput = skRes.outputText ?? skRes.errorMessage ?? skRes.status;
          } else if (node.type === "agent" || node.type === "research") {
            const prompt = renderTemplate(
              node.promptTemplate || "Complete assigned task for {{topic}}",
              inputs,
              prevOutputs
            );
            const agRes = await agentRunner.run({
              actor: params.actor,
              agentId: node.agentId ?? "builtin_general_assistant",
              prompt,
              apiKeys: params.apiKeys,
              workspaceId: params.workspaceId ?? wf.workspaceId,
              projectId: params.projectId ?? wf.projectId,
              conversationId: params.conversationId,
              allowPaidModel: params.allowPaidModel,
              mockMode: params.mockMode,
              signal: params.signal,
              parentExecutionId: exec.id,
              rootExecutionId: exec.rootExecutionId ?? exec.id,
              delegationDepth: 1,
              parentBudget: sharedBudget,
            });
            if (agRes.status === "FAILED" || agRes.status === "CANCELLED") {
              throw new Error(agRes.errorMessage || `Node agent failed (${agRes.status})`);
            }
            nodeOutput = agRes.outputText ?? "";
          }

          prevOutputs[node.id] = nodeOutput;
          stepSeq += 1;
          execRepo.appendStep(params.actor, exec.id, {
            stepIndex: stepSeq,
            nodeId: node.id,
            stepType: "workflow_node",
            title: node.label,
            status: "COMPLETED",
            outputSummary: nodeOutput.slice(0, 260),
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Math.max(1, Date.now() - Date.parse(startedAt)),
          });
          execRepo.appendEvent(params.actor, exec.id, "workflow_step_completed", `Completed node "${node.label}"`, {
            nodeId: node.id,
            stepIndex: stepSeq,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          nodeFailures.push(`${node.label}: ${msg}`);
          stepSeq += 1;
          execRepo.appendStep(params.actor, exec.id, {
            stepIndex: stepSeq,
            nodeId: node.id,
            stepType: "workflow_node",
            title: node.label,
            status: "FAILED",
            errorMessage: msg,
            startedAt,
            completedAt: new Date().toISOString(),
            durationMs: Math.max(1, Date.now() - Date.parse(startedAt)),
          });
          if (wf.policy.stopOnFirstError && !node.continueOnFailure) {
            throw err;
          }
          prevOutputs[node.id] = `[Node failed: ${msg}]`;
        } finally {
          completedSet.add(node.id);
        }
      };

      await Promise.all(batch.map((n) => runSingleNode(n)));
    }

    const lastNode = wf.nodes[wf.nodes.length - 1];
    const finalText = prevOutputs[lastNode.id] ?? Object.values(prevOutputs).join("\n\n");
    const status = nodeFailures.length > 0 ? "PARTIAL" : "COMPLETED";
    execRepo.appendEvent(params.actor, exec.id, "execution_completed", `Workflow "${wf.name}" finished (${status})`, {
      failures: nodeFailures.length,
    });

    return execRepo.updateExecution(params.actor, exec.id, {
      status,
      completedSteps: stepSeq,
      outputText: finalText,
      outputStructured: { nodeOutputs: prevOutputs, failures: nodeFailures },
      errorMessage: nodeFailures.length > 0 ? nodeFailures.join("; ") : undefined,
      usage: sharedBudget.getUsageSnapshot(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    execRepo.appendEvent(params.actor, exec.id, "execution_failed", msg, {});
    return execRepo.updateExecution(params.actor, exec.id, {
      status: params.signal?.aborted ? "CANCELLED" : "FAILED",
      completedSteps: stepSeq,
      outputText: Object.values(prevOutputs).join("\n\n") || undefined,
      errorMessage: msg,
      usage: sharedBudget.getUsageSnapshot(),
    });
  }
}
