// ── Intent & Mode ──────────────────────────────────────────────

export type SearchMode = "pro" | "deep" | "corpus";
export type WorkflowMode = "chat" | "planning" | "research";

export type IntentType =
  | "coding"
  | "research"
  | "comparison"
  | "explanation"
  | "factual"
  | "general";

// ── Providers ──────────────────────────────────────────────────

export type ModelProvider = "nvidia" | "openrouter";

export type SearchProvider = "wikipedia" | "duckduckgo" | "arxiv" | "none";

// ── Single-Agent Step Tracking ─────────────────────────────────

export type AgentStepId = "understand" | "search" | "analyze" | "synthesize";

export type AgentStepStatus = "pending" | "running" | "done" | "skipped" | "error";

export interface AgentStepEvent {
  id: AgentStepId;
  title: string;
  detail: string;
  status: AgentStepStatus;
  durationMs?: number;
}

// ── Search ─────────────────────────────────────────────────────

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  domain: string;
  relevanceScore: number;
}

export interface SearchOptions {
  query: string;
  mode: SearchMode;
  maxResults: number;
  searchTerms?: string[];
}

// ── Files ──────────────────────────────────────────────────────

export interface FileContext {
  fileName: string;
  fileType: string;
  content: string;
}

// ── Model Routing ──────────────────────────────────────────────

export interface ResolvedModel {
  id: string;
  provider: ModelProvider;
  type: "fast" | "reasoning" | "coding" | "balanced";
  context_length: number;
  cost_priority: number;
  displayName: string;
}

// ── LLM Types ──────────────────────────────────────────────────

export interface LLMResponse {
  content: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
  model_used: string;
  provider: string;
}

export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMRequestOptions {
  model: string;
  messages: LLMMessage[];
  maxTokens: number;
  temperature: number;
  stream?: boolean;
  jsonMode?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type StreamCallback = (chunk: string, done: boolean) => void;

// ── Context ────────────────────────────────────────────────────

export interface BuiltContext {
  text: string;
  sourceCount: number;
  estimatedTokens: number;
  sources: SearchResult[];
}

// ── Response ───────────────────────────────────────────────────

export interface ResearchSource {
  id: string;
  title: string;
  snippet: string;
  url: string;
  domain: string;
}

export interface ResearchResult {
  overview: string;
  keyInsights: string[];
  details: string;
  comparison: string;
  expertInsights: string[];
  conclusion: string;
  sources: ResearchSource[];
  references: ResearchSource[];
  metadata: {
    model: string;
    provider: string;
    searchProvider: string;
    intent: IntentType;
    workflowMode: WorkflowMode;
    switchedFromPlanning?: boolean;
    tokensUsed: number;
    durationMs: number;
    isFallback?: boolean;
    steps?: AgentStepEvent[];
  };
}

// ── Single Agent Input & Events ────────────────────────────────

export interface ApiKeys {
  nvidiaKey?: string;
  openrouterKey?: string;
}

export interface SingleAgentInput {
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  selectedModel?: string;
  webSearchEnabled?: boolean;
  files?: FileContext[];
  conversationHistory?: LLMMessage[];
  apiKeys: ApiKeys;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
  onStep?: (step: AgentStepEvent) => void;
  onToken?: (text: string) => void;
  onWorkflowMode?: (event: { mode: WorkflowMode; autoSwitched?: boolean; reason?: string }) => void;
}

export interface ResearchApiResponse {
  success: boolean;
  data?: ResearchResult;
  error?: string;
}

// ── Response Section (UI-compatible) ───────────────────────────

export interface ResponseSection {
  type: "heading" | "paragraph" | "bullets" | "code" | "fact_check";
  content: string;
  items?: string[];
  language?: string;
}

// ── Chat Message (multi-turn conversation) ─────────────────────

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  timestamp: number;

  // User message fields
  query?: string;
  files?: FileContext[];

  // Assistant message fields
  sections: ResponseSection[];
  sources: ResearchSource[];
  fullResult: ResearchResult | null;
  streamingText: string;
  workflowMode?: WorkflowMode;
  steps: AgentStepEvent[];
  showSteps: boolean;
  statusMessage: string | null;
  isStreaming: boolean;
  isLoading: boolean;
  error: string | null;
}
