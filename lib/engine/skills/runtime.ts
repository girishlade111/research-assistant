import type { AgentExecutionRecord } from "../../core/agents";
import type { AuthenticatedActor } from "../../core/contracts";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { assembleKnowledgeContext, validateKnowledgeCitationsInText } from "../knowledge/rag";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { generateAIResponse } from "../providers";
import { buildSeedCatalog } from "../models/registry";
import { assertRoutingDecision, routeModelForTask } from "../routing/router";
import { SqliteProjectRepository } from "../projects/repository";
import { wrapUntrustedSource } from "../security/prompt-defense";
import { assertPermission } from "../security/authz";
import { getUsageRepository } from "../usage/repository";
import type { ApiKeys, ProviderId } from "../types";
import { SqliteExecutionRepository } from "../agents/executions";
import { SqliteSkillRepository } from "./repository";
import { substituteSkillVariables } from "./parser";

export async function executeSkillRuntime(params: {
  actor: AuthenticatedActor;
  skillId: string;
  inputs?: Record<string, unknown>;
  workspaceId?: string;
  projectId?: string;
  conversationId?: string;
  kbIds?: string[];
  modelOverride?: string;
  allowPaidModel?: boolean;
  mockMode?: boolean;
  apiKeys: ApiKeys;
  signal?: AbortSignal;
}): Promise<AgentExecutionRecord> {
  assertPermission(params.actor, "conversations:write");
  const skillRepo = new SqliteSkillRepository();
  const execRepo = new SqliteExecutionRepository();
  const skill = skillRepo.requireSkill(params.actor, params.skillId);

  if (skill.status !== "ACTIVE") {
    throw new ResearchError(`Skill "${skill.name}" is ${skill.status} and cannot be executed`, "invalid_request", {
      statusCode: 400,
    });
  }

  if (skill.projectId && skill.projectId !== params.projectId) {
    new SqliteProjectRepository().requireProject(params.actor, skill.projectId);
  }

  const substituted = substituteSkillVariables(
    skill.instructionsMarkdown,
    skill.variables,
    params.inputs ?? {}
  );
  if (substituted.missingRequired.length > 0) {
    throw new ResearchError(
      `Missing required skill parameters: ${substituted.missingRequired.join(", ")}`,
      "invalid_request",
      { statusCode: 400 }
    );
  }
  if (substituted.unresolvedPlaceholders.length > 0 && skill.variables.some((v) => v.required && substituted.unresolvedPlaceholders.includes(v.name))) {
    throw new ResearchError(
      `Unresolved required placeholders: ${substituted.unresolvedPlaceholders.join(", ")}`,
      "invalid_request",
      { statusCode: 400 }
    );
  }

  // Progressive loading: fetch ONLY authorized reference resources for this activated skill (never inert scripts as code)
  const resources = skillRepo
    .listSkillResources(params.actor, skill.id)
    .filter((r) => r.resourceKind !== "script_inert")
    .slice(0, 4);

  const exec = execRepo.createExecution(params.actor, {
    executionType: "skill",
    workspaceId: params.workspaceId ?? skill.workspaceId,
    projectId: params.projectId ?? skill.projectId,
    conversationId: params.conversationId,
    skillId: skill.id,
    skillVersion: skill.activeVersion,
    status: "RUNNING",
    resumable: false,
    inputPrompt: substituted.resolvedText,
    inputMetadata: { inputs: substituted.resolvedInputs },
    snapshot: { skillId: skill.id, version: skill.activeVersion, outputFormat: skill.outputFormat },
  });

  execRepo.appendEvent(params.actor, exec.id, "skill_loaded", `Loaded skill "${skill.name}" (v${skill.activeVersion})`, {
    skillId: skill.id,
    version: skill.activeVersion,
  });

  const startedAt = Date.now();
  try {
    let kbContextBlock = "";
    let citationsMeta: AgentExecutionRecord["citations"] = [];
    const targetKbIds = params.kbIds?.length
      ? params.kbIds
      : skill.knowledgeRequired
        ? new SqliteKnowledgeRepository()
            .listKnowledgeBases(params.actor, { projectId: params.projectId })
            .map((k) => k.id)
        : [];

    if (targetKbIds.length > 0) {
      const assembled = await assembleKnowledgeContext({
        actor: params.actor,
        query: substituted.resolvedText.slice(0, 800),
        kbIds: targetKbIds,
        projectId: params.projectId,
        workspaceId: params.workspaceId,
        conversationId: params.conversationId,
        strategy: "auto",
        maxTokenBudget: 2400,
      });
      kbContextBlock = assembled.contextText;
      citationsMeta = assembled.citations.map((c) => ({
        label: c.label,
        sourceTitle: c.sourceTitle,
        url: c.sourceUrl,
      }));
    }

    const refText = resources
      .map((r) =>
        wrapUntrustedSource({
          sourceId: `${skill.id}:${r.relativePath}`,
          title: `skill-resource:${r.relativePath}`,
          domain: "local-skill",
          originKind: "uploaded_document",
          content: r.contentText.slice(0, 2000),
        })
      )
      .join("\n\n");

    const systemPrompt = [
      "You are executing an authorized skill workflow inside ResAgent.",
      `Target output format: ${skill.outputFormat}.`,
      skill.executionConstraints ? `Constraints: ${skill.executionConstraints}` : "",
      skill.citationRequired
        ? "Cite retrieved knowledge passages accurately using [K#] labels when referencing them."
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const userPrompt = [
      wrapUntrustedSource({
        sourceId: skill.id,
        title: `skill-instructions:${skill.slug}`,
        domain: "local-skill",
        originKind: "uploaded_document",
        content: substituted.resolvedText,
      }),
      refText ? `SKILL REFERENCES:\n${refText}` : "",
      kbContextBlock ? `KNOWLEDGE CONTEXT:\n${kbContextBlock}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    if (params.mockMode) {
      const mockOut = `[Mock Skill Execution: ${skill.name} v${skill.activeVersion}]\n\nInputs: ${JSON.stringify(
        substituted.resolvedInputs
      )}\nFormat: ${skill.outputFormat}`;
      skillRepo.markSkillUsed(params.actor, skill.id);
      execRepo.appendEvent(params.actor, exec.id, "execution_completed", "Mock skill preview completed", {});
      return execRepo.updateExecution(params.actor, exec.id, {
        status: "COMPLETED",
        completedSteps: 1,
        outputText: mockOut,
        citations: citationsMeta,
        modelUsed: "mock-preview",
        providerUsed: "mock",
        usage: { ...exec.usage, elapsedMs: Date.now() - startedAt },
      });
    }

    const env = getEngineEnvConfig();
    const decision = routeModelForTask({
      requestedModel: params.modelOverride,
      strategy: "balanced",
      taskCategory: "document_analysis",
      allowPaidModelFallback: Boolean(params.allowPaidModel || env.allowPaidModelFallback),
      actor: params.actor,
      catalog: buildSeedCatalog(),
      apiKeys: params.apiKeys,
    });
    const chosenModel = assertRoutingDecision(decision);

    const aiRes = await generateAIResponse({
      model: chosenModel.id,
      provider: chosenModel.provider as ProviderId,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      stream: false,
      apiKeys: params.apiKeys,
      maxTokens: 1800,
      temperature: 0.2,
      signal: params.signal,
    });

    getUsageRepository().recordUsage(params.actor, {
      conversationId: params.conversationId,
      providerId: aiRes.provider,
      requestedModel: aiRes.requested_model ?? chosenModel.id,
      actualModel: aiRes.model_used,
      taskCategory: "tool_execution",
      inputTokens: aiRes.usage.prompt_tokens,
      outputTokens: aiRes.usage.completion_tokens,
      reasoningTokens: aiRes.usage.reasoning_tokens ?? null,
      cachedTokens: aiRes.usage.cached_tokens ?? null,
      totalTokens: aiRes.usage.total_tokens,
      actualCostUsd: aiRes.actualCostUsd ?? null,
      estimatedCostUsd: aiRes.estimatedCostUsd ?? null,
      durationMs: aiRes.durationMs ?? 0,
      status: "COMPLETED",
    });

    if (skill.citationRequired && citationsMeta.length > 0) {
      validateKnowledgeCitationsInText(
        aiRes.content,
        citationsMeta.map((c, idx) => ({
          citationId: `k_${idx}`,
          label: c.label,
          kbId: "",
          documentId: "",
          revision: 1,
          chunkId: "",
          sourceTitle: c.sourceTitle,
          quote: "",
          offsetStart: 0,
          offsetEnd: 0,
          stale: false,
        }))
      );
    }

    skillRepo.markSkillUsed(params.actor, skill.id);
    execRepo.appendEvent(params.actor, exec.id, "execution_completed", `Skill "${skill.name}" completed`, {
      model: aiRes.model_used,
    });

    return execRepo.updateExecution(params.actor, exec.id, {
      status: "COMPLETED",
      completedSteps: 1,
      outputText: aiRes.content,
      citations: citationsMeta,
      modelUsed: aiRes.model_used,
      providerUsed: aiRes.provider,
      usage: {
        ...exec.usage,
        modelCalls: 1,
        inputTokens: aiRes.usage.prompt_tokens,
        outputTokens: aiRes.usage.completion_tokens,
        totalTokens: aiRes.usage.total_tokens,
        elapsedMs: Date.now() - startedAt,
        knownCostUsd: aiRes.actualCostUsd ?? null,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    execRepo.appendEvent(params.actor, exec.id, "execution_failed", msg, {});
    return execRepo.updateExecution(params.actor, exec.id, {
      status: "FAILED",
      errorCode: err instanceof ResearchError ? err.kind : "execution_failed",
      errorMessage: msg,
      usage: { ...exec.usage, elapsedMs: Date.now() - startedAt },
    });
  }
}
