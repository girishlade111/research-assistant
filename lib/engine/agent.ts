import type {
  AgentStepEvent,
  IntentType,
  LLMMessage,
  ResearchResult,
  SearchResult,
  SingleAgentInput,
  WorkflowMode,
} from "./types";
import { MODE_CONFIG, TOKEN_LIMITS, resolveModelChain } from "./config";
import { searchWeb } from "./search-router";
import { buildContext } from "./context-builder";
import { generateAIResponse } from "./providers";
import { buildResultFromMarkdown } from "./response-normalizer";
import { detectPlanningTransition, runPlanningChat } from "./planning-workflow";

// ── Step 1 Helper: Intent & Search Query Extraction ────────────

function inferIntent(query: string): IntentType {
  const q = query.toLowerCase();
  if (/\b(code|debug|implement|typescript|javascript|python|react|next\.?js|sql|api|algorithm|function)\b/.test(q)) {
    return "coding";
  }
  if (/\b(compare|comparison|versus|vs\.?|difference between|pros and cons)\b/.test(q)) {
    return "comparison";
  }
  if (/\b(research|report|analysis|analyze|study|investigate|deep dive|trends|market)\b/.test(q)) {
    return "research";
  }
  if (/\b(how|why|explain|what is|what are)\b/.test(q)) {
    return "explanation";
  }
  return "general";
}

function isSimpleGreeting(query: string): boolean {
  const trimmed = query.trim().toLowerCase();
  return /^(hi+|hello|hey|thanks|thank you|ok|okay|good morning|good evening|good night|bye)[\s!?.]*$/.test(
    trimmed
  );
}

function extractSearchTerms(query: string): string[] {
  const cleaned = query
    .replace(/[^\w\s-]/g, " ")
    .replace(/\b(please|tell me|explain|research|analyze|what is|what are|how does|how do|about|the|for|and|with)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return [query.trim()];
  return [cleaned.slice(0, 120)];
}

// ── Step 3 Helper: System Prompt Construction ──────────────────

function buildSystemPrompt(
  workflowMode: WorkflowMode,
  hasWebSources: boolean,
  hasFiles: boolean
): string {
  if (workflowMode === "chat" && !hasWebSources && !hasFiles) {
    return `You are ResAgent, a clear, accurate, and concise AI assistant.

- Answer directly using clean markdown formatting.
- Use headings, bullet lists, or fenced code blocks with language tags when helpful.
- Never fabricate citations or URLs.
- Be accurate, structured, and avoid filler.`;
  }

  return `You are ResAgent, a single unified research agent that reasons step-by-step and produces thorough, well-structured answers.

${hasWebSources ? "You have been provided verified web search results in the context. Cite sources inline as [1], [2], etc. matching the source numbers provided. Only cite URLs that appear in the provided sources." : "No external web sources were retrieved for this query. Rely on verified knowledge and clearly note where current live data would be needed."}
${hasFiles ? "Attached user file contents are included in the context. Treat them as primary evidence." : ""}

FORMAT GUIDELINES:
- Write clean, readable markdown (use ## headings, ### subheadings, bullet points, tables for comparisons, and fenced code blocks where appropriate).
- Structure complex answers logically: brief overview first, detailed analysis, key takeaways, and conclusion.
- Do not include emojis in headings or body text.
- Be factual, specific, and transparent about any data limitations.`;
}

// ── Unified Single Step-by-Step Agent ──────────────────────────

export async function runSingleAgent(input: SingleAgentInput): Promise<ResearchResult> {
  const startTime = Date.now();
  const {
    query,
    workflowMode: initialWorkflowMode,
    mode,
    selectedModel,
    webSearchEnabled = true,
    files = [],
    conversationHistory = [],
    apiKeys,
    signal,
    onStatus,
    onStep,
    onToken,
    onWorkflowMode,
  } = input;

  const steps: AgentStepEvent[] = [];
  const emitStep = (step: AgentStepEvent) => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) steps[idx] = step;
    else steps.push(step);
    onStep?.(step);
  };

  let activeWorkflowMode = initialWorkflowMode;
  let switchedFromPlanning = false;

  // Handle planning mode transition check first
  if (activeWorkflowMode === "planning") {
    const transition = await detectPlanningTransition(
      query,
      apiKeys,
      conversationHistory,
      signal
    );
    if (transition.shouldBeginResearch) {
      activeWorkflowMode = "research";
      switchedFromPlanning = true;
      onWorkflowMode?.({
        mode: "research",
        autoSwitched: true,
        reason: transition.reason,
      });
    } else {
      onStatus?.("Drafting research plan...");
      return runPlanningChat(
        query,
        selectedModel,
        apiKeys,
        conversationHistory,
        onToken ? (chunk) => { if (chunk) onToken(chunk); } : undefined,
        signal
      );
    }
  }

  // ── STEP 1: Understand Query & Plan Steps ────────────────────
  const step1Start = Date.now();
  emitStep({
    id: "understand",
    title: "Understand query",
    detail: "Analyzing intent, history, and attachments",
    status: "running",
  });
  onStatus?.("Analyzing query...");

  const intent = inferIntent(query);
  const simpleGreeting = isSimpleGreeting(query);
  const shouldSearch =
    !simpleGreeting &&
    webSearchEnabled &&
    mode !== "corpus" &&
    (activeWorkflowMode === "research" || webSearchEnabled);

  const searchTerms = shouldSearch ? extractSearchTerms(query) : [];

  emitStep({
    id: "understand",
    title: "Understand query",
    detail: shouldSearch
      ? `Intent: ${intent} | Search term: "${searchTerms[0]}"`
      : `Intent: ${intent} | Direct response`,
    status: "done",
    durationMs: Date.now() - step1Start,
  });

  // ── STEP 2: Web Search & Context Gathering ───────────────────
  const step2Start = Date.now();
  let searchResults: SearchResult[] = [];
  let searchProvider = "none";

  if (shouldSearch) {
    emitStep({
      id: "search",
      title: "Search sources",
      detail: `Searching web for "${searchTerms[0]}"`,
      status: "running",
    });
    onStatus?.("Searching sources...");

    const maxSources = MODE_CONFIG[mode]?.maxSources ?? 6;
    const searchOutcome = await searchWeb(
      {
        query,
        mode,
        maxResults: maxSources,
        searchTerms,
      },
      signal
    );
    searchResults = searchOutcome.results;
    searchProvider = searchOutcome.provider;

    emitStep({
      id: "search",
      title: "Search sources",
      detail:
        searchResults.length > 0
          ? `Collected ${searchResults.length} source${searchResults.length === 1 ? "" : "s"}`
          : "No external web sources returned; using model knowledge",
      status: "done",
      durationMs: Date.now() - step2Start,
    });
  } else {
    emitStep({
      id: "search",
      title: "Search sources",
      detail: simpleGreeting
        ? "Skipped for conversational message"
        : "Web search disabled",
      status: "skipped",
      durationMs: 0,
    });
  }

  // ── STEP 3: Context Assembly & Preparation ───────────────────
  const step3Start = Date.now();
  emitStep({
    id: "analyze",
    title: "Analyze context",
    detail: "Ranking sources and assembling prompt context",
    status: "running",
  });
  onStatus?.("Analyzing context...");

  const builtContext = buildContext(
    searchResults,
    files,
    TOKEN_LIMITS.contextWindow,
    query
  );

  const hasWebSources = searchResults.length > 0;
  const hasFiles = files.length > 0;

  emitStep({
    id: "analyze",
    title: "Analyze context",
    detail:
      builtContext.sourceCount > 0
        ? `Prepared ${builtContext.sourceCount} source${builtContext.sourceCount === 1 ? "" : "s"} (~${builtContext.estimatedTokens} tokens)`
        : "Using direct reasoning context",
    status: "done",
    durationMs: Date.now() - step3Start,
  });

  // ── STEP 4: Synthesize & Stream Final Answer ─────────────────
  const step4Start = Date.now();
  const { primary, fallbacks } = resolveModelChain(selectedModel, intent, apiKeys);
  const candidates = [primary, ...fallbacks];

  emitStep({
    id: "synthesize",
    title: "Generate response",
    detail: `Streaming with ${primary.displayName}`,
    status: "running",
  });
  onStatus?.(`Generating with ${primary.displayName}...`);

  const systemPrompt = buildSystemPrompt(activeWorkflowMode, hasWebSources, hasFiles);
  const recentHistory = conversationHistory.slice(-10);
  const userMessageContent = builtContext.text
    ? `Context:\n${builtContext.text}\n\nUser Question:\n${query}`
    : query;

  const messages: LLMMessage[] = [
    { role: "system", content: systemPrompt },
    ...recentHistory,
    { role: "user", content: userMessageContent },
  ];

  const maxTokens =
    activeWorkflowMode === "research"
      ? TOKEN_LIMITS.maxResponseTokens
      : TOKEN_LIMITS.agentMaxTokens;

  let finalContent = "";
  let modelUsed = primary.id;
  let providerUsed = primary.provider;
  let tokensUsed = 0;
  let isFallback = false;
  let lastError: unknown;

  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (signal?.aborted) throw new Error("Request aborted");

    let streamedAnything = false;
    try {
      const response = await generateAIResponse({
        model: candidate.id,
        provider: candidate.provider,
        messages,
        stream: Boolean(onToken),
        onChunk: onToken
          ? (chunk) => {
              if (chunk) {
                streamedAnything = true;
                onToken(chunk);
              }
            }
          : undefined,
        maxTokens,
        temperature: activeWorkflowMode === "research" ? 0.3 : 0.5,
        apiKeys,
        signal,
      });

      finalContent = response.content;
      modelUsed = response.model_used || candidate.id;
      providerUsed = candidate.provider;
      tokensUsed = response.usage.total_tokens;
      isFallback = i > 0;
      break;
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
      // Only fall back to next model if nothing was streamed yet
      if (streamedAnything) throw err;
    }
  }

  if (!finalContent) {
    emitStep({
      id: "synthesize",
      title: "Generate response",
      detail: lastError instanceof Error ? lastError.message : "All providers failed",
      status: "error",
      durationMs: Date.now() - step4Start,
    });
    throw lastError instanceof Error ? lastError : new Error("Failed to generate response");
  }

  emitStep({
    id: "synthesize",
    title: "Generate response",
    detail: `Completed with ${modelUsed.split("/").pop()}`,
    status: "done",
    durationMs: Date.now() - step4Start,
  });

  return buildResultFromMarkdown(finalContent, builtContext.sources, {
    model: modelUsed,
    provider: providerUsed,
    searchProvider,
    intent,
    workflowMode: activeWorkflowMode,
    switchedFromPlanning,
    tokensUsed,
    durationMs: Date.now() - startTime,
    isFallback,
    steps,
  });
}
