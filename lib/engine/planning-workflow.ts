import type {
  ApiKeys,
  LLMMessage,
  ResearchResult,
  StreamCallback,
} from "./types";
import { resolveModelChain } from "./config";
import { generateAIResponse } from "./providers";

const PLANNING_SYSTEM = `You are ResAgent in Planning Mode, an analytical research planner.

Your role is to collaborate with the user to craft a precise, actionable research plan before running the step-by-step research pipeline.

# PLANNING STRATEGY
1. Understand the Goal: Read the request carefully. If vague, ask 2-3 focused clarifying questions.
2. Build the Plan Iteratively: Refine the scope, depth, and constraints as the user answers.
3. Propose a Final Plan: When clear, present a structured plan using:
   - ### Research Objective
   - ### Research Roadmap (numbered subtopics)
   - ### Methodology & Sources
   - ### Ready to Research? (ask the user to reply "start", "proceed", or "go ahead" to begin)

# RULES
- Do NOT perform full research yet; only plan.
- Use clean markdown headers and bullet lists.
- Keep responses concise, structured, and direct.`;

const TRANSITION_SYSTEM = `You are a workflow classifier. Decide if the user's latest message confirms starting research after planning.

Return ONLY valid JSON:
{"decision":"begin_research"|"stay_planning","reason":"brief explanation"}`;

function buildPlanningMessages(query: string, conversationHistory?: LLMMessage[]): LLMMessage[] {
  const historySlice = (conversationHistory ?? []).slice(-8);
  return [
    { role: "system", content: PLANNING_SYSTEM },
    ...historySlice,
    { role: "user", content: query },
  ];
}

function heuristicTransition(query: string): boolean | null {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return null;

  const beginPatterns = [
    /^(start|begin|proceed|go ahead|do it|yes|ok|okay|looks good|continue)[\s!.]*$/i,
    /\b(start|begin|proceed|continue|go ahead|move forward)\b.*\b(research|analysis|analyze|investigate|report)\b/i,
    /\bdo the research\b/i,
    /\bstart researching\b/i,
  ];

  const stayPatterns = [
    /\b(plan|outline|brainstorm|scope|clarify|refine|change|modify|add|remove|focus|narrow|expand|include|exclude|emphasize|prioritize|cover|limit|specifically|instead)\b/i,
    /\?$/,
  ];

  if (beginPatterns.some((p) => p.test(normalized))) return true;
  if (stayPatterns.some((p) => p.test(normalized))) return false;
  return null;
}

export async function detectPlanningTransition(
  query: string,
  apiKeys: ApiKeys,
  conversationHistory?: LLMMessage[],
  signal?: AbortSignal
): Promise<{ shouldBeginResearch: boolean; reason: string }> {
  const heuristic = heuristicTransition(query);
  if (heuristic !== null) {
    return {
      shouldBeginResearch: heuristic,
      reason: heuristic ? "User confirmed research start" : "User is still refining plan",
    };
  }

  const { primary, fallbacks } = resolveModelChain("auto", "general", apiKeys);
  const candidates = [primary, ...fallbacks];
  const recentHistory = (conversationHistory ?? [])
    .slice(-4)
    .map((m) => `${m.role.toUpperCase()}: ${m.content.slice(0, 300)}`)
    .join("\n");

  for (const model of candidates) {
    try {
      const res = await generateAIResponse({
        model: model.id,
        provider: model.provider,
        messages: [
          { role: "system", content: TRANSITION_SYSTEM },
          { role: "user", content: `Prior:\n${recentHistory}\n\nLatest: ${query}` },
        ],
        stream: false,
        maxTokens: 100,
        temperature: 0.1,
        jsonMode: model.provider === "openrouter",
        apiKeys,
        signal,
      });
      const raw = res.content.replace(/```json?\s*/g, "").replace(/```/g, "").trim();
      const parsed = JSON.parse(raw) as { decision?: string; reason?: string };
      return {
        shouldBeginResearch: parsed.decision === "begin_research",
        reason: String(parsed.reason ?? ""),
      };
    } catch {
      continue;
    }
  }

  return { shouldBeginResearch: false, reason: "Continuing planning" };
}

export async function runPlanningChat(
  query: string,
  selectedModel: string | undefined,
  apiKeys: ApiKeys,
  conversationHistory?: LLMMessage[],
  onChunk?: StreamCallback,
  signal?: AbortSignal
): Promise<ResearchResult> {
  const startTime = Date.now();
  const { primary, fallbacks } = resolveModelChain(selectedModel, "general", apiKeys);
  const candidates = [primary, ...fallbacks];

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    try {
      const response = await generateAIResponse({
        model: candidate.id,
        provider: candidate.provider,
        messages: buildPlanningMessages(query, conversationHistory),
        stream: Boolean(onChunk),
        onChunk,
        maxTokens: 2500,
        temperature: 0.4,
        apiKeys,
        signal,
      });

      return {
        overview: response.content,
        keyInsights: [],
        details: "",
        comparison: "",
        expertInsights: [],
        conclusion: "",
        sources: [],
        references: [],
        metadata: {
          model: response.model_used || candidate.id,
          provider: candidate.provider,
          searchProvider: "none",
          intent: "general",
          workflowMode: "planning",
          switchedFromPlanning: false,
          tokensUsed: response.usage.total_tokens,
          durationMs: Date.now() - startTime,
          isFallback: i > 0,
          steps: [],
        },
      };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  throw lastError instanceof Error ? lastError : new Error("Planning generation failed");
}
