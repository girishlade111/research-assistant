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

export type ResearchKind =
  | "conversation"
  | "planning"
  | "knowledge_only"
  | "current_info"
  | "comparative"
  | "technical"
  | "scientific"
  | "academic"
  | "historical"
  | "document"
  | "comprehensive";

// ── Providers ──────────────────────────────────────────────────

export type ModelProvider = "nvidia" | "openrouter";

export type SearchProvider =
  | "searxng"
  | "wikipedia"
  | "duckduckgo"
  | "arxiv"
  | "none";

// ── Research State Machine ─────────────────────────────────────

export type ResearchState =
  | "QUEUED"
  | "VALIDATING"
  | "UNDERSTANDING"
  | "PLANNING"
  | "SEARCHING"
  | "COLLECTING"
  | "EXTRACTING"
  | "VERIFYING"
  | "REFLECTING"
  | "SYNTHESIZING"
  | "VALIDATING_REPORT"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLING"
  | "CANCELLED";

export type TerminalResearchState = "COMPLETED" | "PARTIAL" | "FAILED" | "CANCELLED";

// ── Single-Agent Step Tracking (UI 4-step compatibility) ───────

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

export type SourceCategory =
  | "official_docs"
  | "academic"
  | "government"
  | "repository"
  | "news"
  | "reference"
  | "general"
  | "uploaded_document";

export interface ResearchSearchResult {
  id: string;
  title: string;
  url: string;
  canonicalUrl: string;
  snippet: string;
  domain: string;
  engines: string[];
  query: string;
  rank: number;
  discoveredAt: string;
  publishedAt?: string;
  language?: string;
  relevanceScore?: number;
  sourceCategory?: SourceCategory;
  questionId?: string;
}

export interface SearchOptions {
  query: string;
  mode: SearchMode;
  maxResults: number;
  searchTerms?: string[];
  language?: string;
  freshness?: "day" | "week" | "month" | "year";
  categories?: string[];
  includeDomains?: string[];
  excludeDomains?: string[];
}

// ── Crawling & Documents ───────────────────────────────────────

export type CrawlStatus =
  | "success"
  | "blocked"
  | "timeout"
  | "paywalled"
  | "unsupported"
  | "failed";

export interface CrawledDocument {
  id: string;
  sourceId: string;
  requestedUrl: string;
  finalUrl: string;
  canonicalUrl: string;
  title: string;
  domain: string;
  author?: string;
  publishedAt?: string;
  fetchedAt: string;
  language?: string;
  markdown: string;
  text: string;
  headings: string[];
  discoveredLinks: string[];
  contentHash: string;
  status: CrawlStatus;
  warnings: string[];
  httpStatus?: number;
  contentType?: string;
  byteLength?: number;
}

// ── Files ──────────────────────────────────────────────────────

export interface FileContext {
  fileName: string;
  fileType: string;
  content: string;
  pageCount?: number;
  processedPages?: number;
  truncated?: boolean;
  truncationReason?: string;
}

// ── Intent, Plan, Questions & Queries ──────────────────────────

export interface ResearchIntent {
  centralQuestion: string;
  objective: string;
  intentType: IntentType;
  researchKind: ResearchKind;
  requestedDepth: SearchMode;
  entities: string[];
  geographicConstraints: string[];
  dateConstraints: string[];
  freshnessRequirement?: "day" | "week" | "month" | "year";
  language: string;
  outputFormat: "report" | "comparison" | "summary" | "technical_guide" | "direct";
  comparisons: string[];
  ambiguities: string[];
  isSimpleConversation: boolean;
  requiresWebResearch: boolean;
}

export interface ResearchQuestion {
  id: string;
  question: string;
  priority: number;
  required: boolean;
  queries: string[];
}

export interface ResearchPlan {
  objective: string;
  scope: string;
  language: string;
  subQuestions: ResearchQuestion[];
  sourcePreferences: string[];
  freshnessRequirement?: string;
  reportSections: string[];
  completionCriteria: string[];
  isFallbackPlan?: boolean;
  fallbackReason?: string;
}

export interface PlannedSearchQuery {
  id: string;
  questionId: string;
  query: string;
  strategy:
    | "keyword"
    | "natural"
    | "primary_source"
    | "technical_docs"
    | "academic"
    | "news"
    | "comparative"
    | "verification"
    | "contradiction";
  round: number;
  purpose: string;
  language?: string;
  freshness?: "day" | "week" | "month" | "year";
  categories?: string[];
}

// ── Evidence, Claims, Credibility & Verification ───────────────

export interface Evidence {
  id: string;
  sourceId: string;
  documentId: string;
  researchQuestionId: string;
  claimText: string;
  exactQuote: string;
  startOffset?: number;
  endOffset?: number;
  surroundingContext?: string;
  sourceContentHash: string;
  sourceLocation?: string;
  extractedAt: string;
  quoteVerified: boolean;
  originKind: "web" | "uploaded_document" | "snippet_fallback";
}

export type ClaimVerificationStatus =
  | "supported"
  | "partially_supported"
  | "contradicted"
  | "unverified"
  | "outdated"
  | "insufficient_evidence";

export interface ResearchClaim {
  id: string;
  text: string;
  researchQuestionId: string;
  supportingEvidenceIds: string[];
  contradictingEvidenceIds: string[];
  sourceIds: string[];
  independentSourceCount: number;
  verificationStatus: ClaimVerificationStatus;
  verificationReason?: string;
  contested: boolean;
  contextMetadata?: {
    date?: string;
    geography?: string;
    unit?: string;
    version?: string;
    methodology?: string;
  };
}

export type CredibilityCategory =
  | "strong_supporting"
  | "useful_secondary"
  | "limited_supporting"
  | "unverified"
  | "contradictory";

export interface SourceCredibility {
  sourceId: string;
  category: CredibilityCategory;
  reasons: string[];
  sourceType: SourceCategory;
  primarySourceProximity: "primary" | "secondary" | "tertiary" | "unknown";
  hasAuthor: boolean;
  hasPublicationDate: boolean;
  independentGroupId: string;
  isDuplicateOfSourceId?: string;
}

export interface SemanticVerificationResult {
  claimId: string;
  verdict: "supported" | "partially_supported" | "contradicted" | "insufficient_evidence";
  evidenceIds: string[];
  explanation: string;
}

export interface ContradictionRecord {
  id: string;
  subject: string;
  claimIds: string[];
  sourceIds: string[];
  reason: string;
  kind: "numerical" | "temporal" | "version" | "scope" | "conclusion";
  resolved: boolean;
  resolutionNote?: string;
}

// ── Budget & Usage ─────────────────────────────────────────────

export interface BudgetLimits {
  maxQuestions: number;
  maxSearchQueries: number;
  maxSelectedCrawls: number;
  maxCrawlAttempts: number;
  maxRounds: number;
  maxModelCalls: number;
  maxDurationMs: number;
  maxConcurrentCrawls: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  maxEstimatedCostUsd: number;
  reservedSynthesisCalls: number;
  reservedSynthesisOutputTokens: number;
}

export interface BudgetUsage {
  searchQueries: number;
  crawlAttempts: number;
  successfulCrawls: number;
  rounds: number;
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCostUsd: number | null;
  usageEstimated: boolean;
  retryAttempts: number;
  downloadedBytes: number;
  elapsedMs: number;
}

// ── Citation & Report Validation ───────────────────────────────

export interface CitationValidationSummary {
  totalInlineCitations: number;
  validCitations: number;
  invalidCitationIds: string[];
  uncitedClaimCount: number;
  removedUnsupportedStatements: number;
  verified: boolean;
  notes: string[];
  reportClaims?: ReportClaim[];
}

export interface ReportClaim {
  reportSectionId: string;
  claimId: string;
  evidenceIds: string[];
  citationIds: string[];
  validationStatus: "verified" | "partially_verified" | "unverified" | "removed";
  validationReason: string;
}

// ── Model Routing ──────────────────────────────────────────────

export type PipelineTaskStage =
  | "intent"
  | "planning"
  | "query_generation"
  | "extraction"
  | "verification"
  | "reflection"
  | "synthesis";

export interface ResolvedModel {
  id: string;
  provider: ModelProvider;
  type: "fast" | "reasoning" | "coding" | "balanced";
  context_length: number;
  max_output_tokens?: number;
  supports_json_mode?: boolean;
  tier?: "free" | "low_cost" | "standard";
  cost_per_1m_input?: number | null;
  cost_per_1m_output?: number | null;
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
    estimated?: boolean;
  };
  estimatedCostUsd?: number | null;
  model_used: string;
  provider: string;
  durationMs?: number;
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
  fetchFn?: typeof fetch;
  onHttpAttempt?: (info: { model: string; provider: string; attempt: number }) => boolean;
}

export type StreamCallback = (chunk: string, done: boolean) => void;

// ── Context ────────────────────────────────────────────────────

export interface ContextBudgetAttachmentInfo {
  fileName: string;
  receivedChars: number;
  includedChars: number;
  truncated: boolean;
  pageCount?: number;
  processedPages?: number;
  reason?: string;
}

export interface ContextBudgetReport {
  modelId: string;
  modelContextWindow: number;
  reservedOutputTokens: number;
  safetyMarginTokens: number;
  availableBudgetTokens: number;
  estimatedTokensUsed: number;
  totalContentCharsReceived: number;
  selectedChars: number;
  omittedChars: number;
  truncated: boolean;
  truncationReasons: string[];
  attachments: ContextBudgetAttachmentInfo[];
  conversationTurnsReceived: number;
  conversationTurnsSelected: number;
  conversationTurnsOmitted: number;
}

export interface BuiltContext {
  text: string;
  sourceCount: number;
  estimatedTokens: number;
  sources: SearchResult[];
  budgetReport?: ContextBudgetReport;
}

// ── Response (UI-compatible + extended provenance) ─────────────

export interface ResearchSource {
  id: string;
  citationKey?: string;
  title: string;
  snippet: string;
  url: string;
  canonicalUrl?: string;
  domain: string;
  publishedAt?: string;
  fetchedAt?: string;
  author?: string;
  sourceType?: SourceCategory;
  crawlStatus?: CrawlStatus;
  credibilityLabel?: CredibilityCategory;
  credibilityReason?: string;
  evidenceCount?: number;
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
    researchId?: string;
    status?: TerminalResearchState;
    partialReason?: string;
    model: string;
    provider: string;
    searchProvider: string;
    isDegradedSearch?: boolean;
    intent: IntentType;
    workflowMode: WorkflowMode;
    switchedFromPlanning?: boolean;
    tokensUsed: number;
    durationMs: number;
    isFallback?: boolean;
    steps?: AgentStepEvent[];
    claimsTotal?: number;
    claimsVerified?: number;
    contradictionsDetected?: number;
    limitations?: string[];
    budgetUsage?: BudgetUsage;
    citationValidation?: CitationValidationSummary;
    qualityGatePassed?: boolean;
    qualityNotes?: string[];
    contextBudget?: ContextBudgetReport;
    generatedAt?: string;
    query?: string;
  };
}

// ── SSE Event Envelope ─────────────────────────────────────────

export type ResearchSSEEventType =
  | "status"
  | "step"
  | "token"
  | "workflow_mode"
  | "result"
  | "error"
  | "done"
  | "research_created"
  | "plan"
  | "query_started"
  | "query_completed"
  | "source_found"
  | "source_crawling"
  | "source_fetched"
  | "source_failed"
  | "evidence_extracted"
  | "verification_started"
  | "verification_completed"
  | "contradiction_detected"
  | "round_started"
  | "round_completed"
  | "budget"
  | "report_started"
  | "warning"
  | "research_cancelled"
  | "research_partial";

export interface ResearchEventEnvelope<T = unknown> {
  seq: number;
  researchId: string;
  type: ResearchSSEEventType;
  timestamp: string;
  payload: T;
}

// ── Persistence Entities ───────────────────────────────────────

export interface ResearchRunRecord {
  id: string;
  sessionId: string;
  idempotencyKey?: string;
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  selectedModel: string;
  webSearchEnabled: boolean;
  state: ResearchState;
  workerId?: string;
  leaseExpiresAt?: string;
  cancelRequested: boolean;
  errorCode?: string;
  errorMessage?: string;
  partialReason?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface ResearchCheckpointRecord {
  researchId: string;
  state: ResearchState;
  round: number;
  payloadJson: string;
  updatedAt: string;
}

// ── Single Agent Input & API Response ──────────────────────────

export interface ApiKeys {
  nvidiaKey?: string;
  openrouterKey?: string;
}

export interface SingleAgentInput {
  researchId?: string;
  sessionId?: string;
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
  onEvent?: (event: ResearchSSEEventType, payload: unknown) => void;
}

export interface ResearchApiResponse {
  success: boolean;
  researchId?: string;
  data?: ResearchResult;
  error?: string;
  code?: string;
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
  researchId?: string;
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
  resumable?: boolean;
  error: string | null;
}
