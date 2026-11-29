import type {
  ApiKeys,
  CitationValidationSummary,
  ContradictionRecord,
  Evidence,
  ResearchClaim,
  ResearchIntent,
  ResearchPlan,
  ResearchSource,
} from "../types";
import type { ResearchBudgetManager } from "../budget/tracker";
import { findModel, getEngineEnvConfig, resolveStageModelChain } from "../config";
import { generateAIResponse } from "../providers";
import { buildReportWriterSystemPrompt } from "../prompts/research";
import { buildEvidenceSynthesisContext } from "../context-builder";
import { validateAndNormalizeReportCitations } from "../verify/citations";
import { sanitizeMarkdown } from "../fetch/url-security";

export interface GeneratedReportResult {
  markdown: string;
  modelUsed: string;
  providerUsed: string;
  isFallbackModel: boolean;
  citationValidation: CitationValidationSummary;
  isDeterministicFallbackReport: boolean;
}

/**
 * Generates an honest deterministic evidence summary report when AI synthesis
 * cannot run (e.g. model budget exhausted, provider down, or cancelled with partial data).
 */
export function buildDeterministicPartialReport(params: {
  intent: ResearchIntent;
  plan: ResearchPlan;
  sources: ResearchSource[];
  claims: ResearchClaim[];
  contradictions: ContradictionRecord[];
  limitations: string[];
  partialReason?: string;
}): string {
  const sourceIndexById = new Map(params.sources.map((s, idx) => [s.id, idx + 1]));
  const lines: string[] = [];

  lines.push(`# ${params.plan.objective}`, "");
  if (params.partialReason) {
    lines.push(
      `> **Partial Research Notice:** ${params.partialReason}`,
      ""
    );
  }

  lines.push("## Executive Summary", "");
  if (params.claims.length === 0) {
    lines.push(
      `No verified evidence claims were extracted for "${params.intent.centralQuestion}".`,
      ""
    );
  } else {
    lines.push(
      `Collected ${params.sources.length} source(s) and extracted ${params.claims.length} verified evidence-backed claim(s).`,
      ""
    );
  }

  for (const q of params.plan.subQuestions) {
    const qClaims = params.claims.filter((c) => c.researchQuestionId === q.id);
    lines.push(`## ${q.question}`, "");
    if (qClaims.length === 0) {
      lines.push("Insufficient verified evidence retrieved for this sub-question.", "");
      continue;
    }
    for (const c of qClaims.slice(0, 8)) {
      const cites = c.sourceIds
        .map((sid) => sourceIndexById.get(sid))
        .filter((n): n is number => n !== undefined)
        .map((n) => `[S${n}]`)
        .join("");
      const badge =
        c.verificationStatus === "supported"
          ? ""
          : ` (status: ${c.verificationStatus.replace(/_/g, " ")})`;
      const baseText = c.text.trim().replace(/[.!?]+$/, "");
      lines.push(`- ${baseText}${badge}${cites ? " " + cites : ""}.`);
    }
    lines.push("");
  }

  if (params.contradictions.length > 0) {
    lines.push("## Contradictory Findings", "");
    for (const contra of params.contradictions) {
      const contraCites = contra.sourceIds
        .map((sid) => sourceIndexById.get(sid))
        .filter((n): n is number => n !== undefined)
        .map((n) => `[S${n}]`)
        .join("");
      lines.push(`- **${contra.kind}**: ${contra.subject} (${contra.reason})${contraCites ? " " + contraCites : ""}.`);
    }
    lines.push("");
  }

  if (params.limitations.length > 0) {
    lines.push("## Research Limitations", "");
    for (const lim of params.limitations) {
      lines.push(`- ${lim}`);
    }
    lines.push("");
  }

  return lines.join("\n").trim();
}

export async function generateGroundedReport(params: {
  intent: ResearchIntent;
  plan: ResearchPlan;
  sources: ResearchSource[];
  claims: ResearchClaim[];
  evidence: Evidence[];
  contradictions: ContradictionRecord[];
  limitations: string[];
  partialReason?: string;
  selectedModel?: string;
  apiKeys: ApiKeys;
  budget: ResearchBudgetManager;
  signal?: AbortSignal;
}): Promise<GeneratedReportResult> {
  const env = getEngineEnvConfig();
  const { primary, fallbacks } = resolveStageModelChain(
    "synthesis",
    params.selectedModel,
    params.intent.intentType,
    params.apiKeys,
    env.allowPaidModelFallback
  );
  const candidates = [primary, ...fallbacks];

  // Do not call LLM writer if zero evidence AND zero sources and it's a web research run
  if (params.claims.length === 0 && params.sources.length === 0 && params.intent.requiresWebResearch) {
    const rawFallback = buildDeterministicPartialReport({
      intent: params.intent,
      plan: params.plan,
      sources: params.sources,
      claims: params.claims,
      contradictions: params.contradictions,
      limitations: [
        ...params.limitations,
        "No external sources or verified evidence were retrieved; refusing to fabricate ungrounded claims.",
      ],
      partialReason: params.partialReason ?? "Insufficient evidence retrieved",
    });
    const validated = validateAndNormalizeReportCitations({
      reportMarkdown: rawFallback,
      sources: params.sources,
      claims: params.claims,
      evidence: params.evidence,
    });
    return {
      markdown: sanitizeMarkdown(validated.normalizedMarkdown),
      modelUsed: primary.id,
      providerUsed: primary.provider,
      isFallbackModel: false,
      citationValidation: validated.validation,
      isDeterministicFallbackReport: true,
    };
  }

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (params.signal?.aborted) break;

    const reserve = params.budget.tryReserveAiCall({ forSynthesis: true });
    if (!reserve.allowed) break;

    const registered = findModel(candidate.id);
    const contextLen = registered?.context_length ?? 32768;
    const maxOutput = Math.min(
      registered?.max_output_tokens ?? 6144,
      params.budget.limits.reservedSynthesisOutputTokens
    );

      const assembled = buildEvidenceSynthesisContext({
        plan: params.plan,
        sources: params.sources,
        claims: params.claims,
        evidence: params.evidence,
        contradictions: params.contradictions,
        limitations: params.limitations,
        modelContextLength: contextLen,
        reservedOutputTokens: maxOutput,
      });
      const effectiveLimitations = [...params.limitations];
      if (assembled.omittedClaimCount > 0) {
        effectiveLimitations.push(
          `Synthesis context omitted ${assembled.omittedClaimCount} lower-priority claim(s) to fit the ${contextLen.toLocaleString()}-token model window.`
        );
      }

    const userPrompt = [
      `User Question: ${params.intent.centralQuestion}`,
      params.partialReason ? `Partial Research Status: ${params.partialReason}` : "",
      "",
      assembled.promptText,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const response = await generateAIResponse({
        model: candidate.id,
        provider: candidate.provider,
        messages: [
          { role: "system", content: buildReportWriterSystemPrompt(params.plan.language) },
          { role: "user", content: userPrompt },
        ],
        stream: false,
        maxTokens: maxOutput,
        temperature: 0.25,
        apiKeys: params.apiKeys,
        signal: params.signal,
        onHttpAttempt: () => params.budget.tryConsumeRetryHttpAttempt(true),
      });
      params.budget.commitAiCall(response);

      if (response.content.trim().length > 80) {
        const validated = validateAndNormalizeReportCitations({
          reportMarkdown: response.content,
          sources: params.sources,
          claims: params.claims,
          evidence: params.evidence,
        });

        // If report failed citation validation catastrophically and we have another attempt, append note
        let finalMd = sanitizeMarkdown(validated.normalizedMarkdown);
        if (effectiveLimitations.length > 0 && !/limitation/i.test(finalMd)) {
          finalMd +=
            "\n\n## Research Limitations\n\n" +
            effectiveLimitations.map((l) => `- ${l}`).join("\n");
        }

        return {
          markdown: finalMd,
          modelUsed: response.model_used || candidate.id,
          providerUsed: candidate.provider,
          isFallbackModel: i > 0,
          citationValidation: validated.validation,
          isDeterministicFallbackReport: false,
        };
      }
    } catch (err) {
      params.budget.commitAiCall(null);
      if (params.signal?.aborted) break;
      params.budget.recordRetry();
      void err;
    }
  }

  const deterministic = buildDeterministicPartialReport({
    intent: params.intent,
    plan: params.plan,
    sources: params.sources,
    claims: params.claims,
    contradictions: params.contradictions,
    limitations: params.limitations,
    partialReason:
      params.partialReason ?? "Report synthesized deterministically from verified evidence.",
  });
  const validated = validateAndNormalizeReportCitations({
    reportMarkdown: deterministic,
    sources: params.sources,
    claims: params.claims,
    evidence: params.evidence,
  });

  return {
    markdown: sanitizeMarkdown(validated.normalizedMarkdown),
    modelUsed: primary.id,
    providerUsed: primary.provider,
    isFallbackModel: false,
    citationValidation: validated.validation,
    isDeterministicFallbackReport: true,
  };
}
