import type { ResearchPresetId } from "../../core/research";
import type { ApiKeys, FileContext } from "../types";
import { getEngineEnvConfig, resolveStageModelChain } from "../config";
import { generateAIResponse } from "../providers";
import { enqueueResearchJob } from "../run/worker";
import { getResearchWorkspaceRepository } from "./workspace-repository";
import { buildConfigForPreset } from "../../core/research";

export interface FollowUpOutcome {
  mode: "evidence_only" | "new_research";
  parentResearchId: string;
  answer?: string;
  citedSourceIndices?: number[];
  modelUsed?: string;
  insufficientEvidence?: boolean;
  childResearchId?: string;
  status?: string;
}

export async function executeResearchFollowUp(params: {
  researchId: string;
  sessionId: string;
  question: string;
  mode: "evidence_only" | "new_research";
  preset?: ResearchPresetId;
  model?: string;
  apiKeys: ApiKeys;
  files?: FileContext[];
}): Promise<FollowUpOutcome> {
  const workspaceRepo = getResearchWorkspaceRepository();
  const snapshot = workspaceRepo.getWorkspaceSnapshot(params.researchId, params.sessionId);
  if (!snapshot) {
    throw new Error("Parent research run not found");
  }

  if (params.mode === "new_research") {
    const preset: ResearchPresetId = params.preset ?? "standard";
    const config = buildConfigForPreset(preset);
    const parentSummary = snapshot.claims
      .slice(0, 6)
      .map((c) => `- ${c.text} (${c.verificationStatus})`)
      .join("\n");

    const contextualFile: FileContext[] = parentSummary
      ? [
          {
            fileName: `parent-research-${params.researchId}.txt`,
            fileType: "text",
            content: `Parent Research Question: ${snapshot.run.query}\nExisting Verified Claims:\n${parentSummary}`,
          },
        ]
      : [];

    const { run } = enqueueResearchJob({
      sessionId: params.sessionId,
      conversationId: snapshot.run.conversationId,
      title: `Follow-up: ${params.question.slice(0, 80)}`,
      query: params.question,
      workflowMode: "research",
      mode: config.searchMode,
      preset,
      researchConfig: config,
      parentResearchId: params.researchId,
      selectedModel: params.model || snapshot.run.selectedModel || "auto",
      webSearchEnabled: config.sourceMode !== "documents",
      files: [...contextualFile, ...(params.files ?? [])],
      apiKeys: params.apiKeys,
    });

    return {
      mode: "new_research",
      parentResearchId: params.researchId,
      childResearchId: run.id,
      status: run.state,
    };
  }

  // Evidence-only follow-up Q&A over already persisted sources & evidence (never invents external facts)
  const includedSources = snapshot.sources.filter((s) => s.inclusionState !== "excluded");
  const sourceIndexById = new Map<string, number>();
  includedSources.forEach((s, i) => sourceIndexById.set(s.id, i + 1));

  const queryTerms = params.question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const scoredEvidence = snapshot.evidence
    .filter((ev) => sourceIndexById.has(ev.sourceId))
    .map((ev) => {
      const hay = `${ev.claimText} ${ev.exactQuote}`.toLowerCase();
      const score = queryTerms.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      return { ev, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 12);

  if (scoredEvidence.length === 0) {
    return {
      mode: "evidence_only",
      parentResearchId: params.researchId,
      insufficientEvidence: true,
      citedSourceIndices: [],
      answer:
        "No matching evidence exists in the persisted sources for this follow-up question. Start a follow-up Deep Research run to gather new sources.",
    };
  }

  const evidenceBlock = scoredEvidence
    .map(({ ev }) => {
      const idx = sourceIndexById.get(ev.sourceId);
      return `[${idx}] Claim: ${ev.claimText}\nQuote: "${ev.exactQuote.slice(0, 220)}"`;
    })
    .join("\n\n");

  const citedIndices = Array.from(
    new Set(
      scoredEvidence
        .map(({ ev }) => sourceIndexById.get(ev.sourceId))
        .filter((n): n is number => typeof n === "number")
    )
  ).sort((a, b) => a - b);

  if (Object.values(params.apiKeys).some(Boolean)) {
    try {
      const env = getEngineEnvConfig();
      const { primary } = resolveStageModelChain(
        "synthesis",
        params.model || snapshot.run.selectedModel || "auto",
        "research",
        params.apiKeys,
        env.allowPaidModelFallback
      );
      const response = await generateAIResponse({
        model: primary.id,
        provider: primary.provider,
        stream: false,
        apiKeys: params.apiKeys,
        temperature: 0.2,
        maxTokens: 1200,
        messages: [
          {
            role: "system",
            content:
              "Answer strictly from the provided verified evidence snippets. Cite sources with [N]. If evidence does not answer the question, say clearly what is missing.",
          },
          {
            role: "user",
            content: `Follow-up question: ${params.question}\n\nVerified Evidence:\n${evidenceBlock}`,
          },
        ],
      });

      return {
        mode: "evidence_only",
        parentResearchId: params.researchId,
        answer: response.content.trim(),
        citedSourceIndices: citedIndices,
        modelUsed: primary.id,
        insufficientEvidence: scoredEvidence[0].score === 0,
      };
    } catch {
      // Deterministic grounded fallback below
    }
  }

  const bullets = scoredEvidence.slice(0, 6).map(({ ev }) => {
    const idx = sourceIndexById.get(ev.sourceId);
    return `- ${ev.claimText} [${idx}]`;
  });

  return {
    mode: "evidence_only",
    parentResearchId: params.researchId,
    insufficientEvidence: scoredEvidence[0].score === 0,
    citedSourceIndices: citedIndices,
    answer:
      scoredEvidence[0].score === 0
        ? `No directly matching evidence answered "${params.question}". Closest persisted findings:\n\n${bullets.join("\n")}`
        : `Based on persisted evidence from the parent run:\n\n${bullets.join("\n")}`,
  };
}
