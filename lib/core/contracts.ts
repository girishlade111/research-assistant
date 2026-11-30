import type {
  AgentStepEvent,
  ApiKeys,
  FileContext,
  LLMMessage,
  LLMRequestOptions,
  LLMResponse,
  ModelProvider,
  NormalizedToolCall,
  NormalizedToolDeclaration,
  ProviderId,
  ResearchResult,
  SearchMode,
  StreamCallback,
  WorkflowMode,
} from "../engine/types";
import type { AttachmentModality, AttachmentProcessingState } from "./attachments";

// ── Actor & Ownership Contracts ────────────────────────────────

export type ActorKind = "operator" | "local_dev";

export type PlatformPermission =
  | "conversations:read"
  | "conversations:write"
  | "research:execute"
  | "settings:read"
  | "settings:write"
  | "capabilities:read"
  | "tools:invoke";

export interface AuthenticatedActor {
  actorId: string;
  kind: ActorKind;
  sessionId: string;
  ownerScope: string;
  authenticated: boolean;
  isLocalDevMode: boolean;
  permissions: readonly PlatformPermission[];
  workspaceId?: string;
}

export interface ResourceScope {
  ownerScope: string;
  workspaceId?: string;
  projectId?: string;
}

// ── Persistent Conversations & Messages ────────────────────────

export type MessageDeliveryStatus =
  | "PENDING"
  | "STREAMING"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED";

export interface MessageUsageMetadata {
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  actualCostUsd?: number | null;
  estimatedCostUsd?: number | null;
  requestedModel?: string;
  actualModel?: string;
  fallbackUsed?: boolean;
}

export interface ConversationAttachmentRef {
  attachmentId?: string;
  fileName: string;
  fileType: string;
  modality?: AttachmentModality;
  processingState?: AttachmentProcessingState;
  sizeBytes?: number;
  truncated?: boolean;
  pageCount?: number;
  processedPages?: number;
}

export interface GenerationPreferences {
  routingStrategy: RoutingStrategy;
  temperature: number;
  topP: number;
  maxOutputTokens: number;
  reasoningEffort: "none" | "low" | "medium" | "high";
  reasoningBudgetTokens: number;
  responseLength: "concise" | "balanced" | "detailed";
  responseLanguage: string;
  responseStyle: "neutral" | "technical" | "academic" | "executive";
  systemInstruction: string;
  structuredOutput: boolean;
  streaming: boolean;
  allowFallback: boolean;
}

export interface ConversationRecord {
  id: string;
  ownerScope: string;
  workspaceId?: string;
  projectId?: string;
  title: string;
  workflowMode: WorkflowMode;
  searchMode: SearchMode;
  selectedModel: string;
  archived: boolean;
  systemInstruction?: string;
  generationSettings?: Partial<GenerationPreferences>;
  activeBranchId?: string;
  lastMessageAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationMessageRecord {
  id: string;
  conversationId: string;
  ownerScope: string;
  seq: number;
  parentMessageId?: string;
  branchId?: string;
  isActiveBranch: boolean;
  editedAt?: string;
  role: "user" | "assistant" | "system";
  content: string;
  status: MessageDeliveryStatus;
  workflowMode?: WorkflowMode;
  model?: string;
  provider?: string;
  researchId?: string;
  attachments?: ConversationAttachmentRef[];
  usage?: MessageUsageMetadata;
  errorMessage?: string;
  metadata?: {
    steps?: AgentStepEvent[];
    fullResult?: ResearchResult;
    toolCalls?: NormalizedToolCall[];
    routingDecision?: RoutingDecision;
    agentId?: string;
    agentVersion?: number;
    agentName?: string;
    executionId?: string;
    skillIds?: string[];
    externalResources?: Array<{
      connectorInstanceId: string;
      externalResourceId: string;
      title: string;
      url?: string;
    }>;
    mcpToolIds?: string[];
    artifactId?: string;
    artifactTitle?: string;
    artifactType?: string;
  };
  createdAt: string;
  updatedAt: string;
}

export interface ConversationBranchInfo {
  branchId: string;
  parentMessageId?: string;
  messageCount: number;
  firstMessageId: string;
  lastMessageAt: string;
  isActive: boolean;
}

export interface ConversationSummary extends ConversationRecord {
  messageCount: number;
  lastPreview?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  nextCursor: string | null;
}

// ── Persisted Application Settings ─────────────────────────────

export type ThemePreference = "system" | "dark" | "light";

export type RoutingStrategy =
  | "manual"
  | "auto"
  | "fast"
  | "balanced"
  | "reasoning"
  | "free_only";

export type TaskCategory =
  | "normal_chat"
  | "research_planning"
  | "search_synthesis"
  | "deep_research"
  | "structured_output"
  | "document_analysis"
  | "image_analysis"
  | "audio_transcription"
  | "agent_execution"
  | "tool_execution";

export interface ResearchPreferences {
  defaultSearchMode: SearchMode;
  defaultPreset?: string;
  defaultReportFormat?: string;
  defaultCitationStyle?: string;
  sourceQualityPreference?: "balanced" | "primary_first" | "academic_only";
  maxRounds: number;
  includeAcademicSources: boolean;
}

export interface ConversationPreferences {
  autoGenerateTitles: boolean;
  sendOnEnter: boolean;
  showTimestamps: boolean;
}

export interface AccessibilityPreferences {
  reduceMotion: boolean;
  highContrastBorders: boolean;
}

export interface InterfacePreferences {
  sidebarDefaultOpen: boolean;
  compactDensity: boolean;
  showStepsByDefault: boolean;
}

export interface AppSettings {
  theme: ThemePreference;
  defaultProvider: "auto" | ModelProvider;
  defaultModel: string;
  defaultWorkflowMode: WorkflowMode;
  defaultWebSearchEnabled: boolean;
  generation: GenerationPreferences;
  favoriteModels: string[];
  recentModels: string[];
  research: ResearchPreferences;
  conversation: ConversationPreferences;
  accessibility: AccessibilityPreferences;
  ui: InterfacePreferences;
}

export interface AppSettingsPatch {
  theme?: ThemePreference;
  defaultProvider?: "auto" | ModelProvider;
  defaultModel?: string;
  defaultWorkflowMode?: WorkflowMode;
  defaultWebSearchEnabled?: boolean;
  generation?: Partial<GenerationPreferences>;
  favoriteModels?: string[];
  recentModels?: string[];
  research?: Partial<ResearchPreferences>;
  conversation?: Partial<ConversationPreferences>;
  accessibility?: Partial<AccessibilityPreferences>;
  ui?: Partial<InterfacePreferences>;
}

export interface SafeProviderMetadata {
  openrouterConfigured: boolean;
  nvidiaConfigured: boolean;
  configuredProviders: ProviderId[];
  byokEncryptionConfigured: boolean;
  allowPaidModelFallback: boolean;
  defaultTargetRuntime: string;
}

export interface PersistedSettingsEnvelope {
  ownerScope: string;
  settings: AppSettings;
  providerMetadata: SafeProviderMetadata;
  updatedAt: string;
}

// ── Providers, Models & Routing ────────────────────────────────

export type ProviderTransport =
  | "openrouter"
  | "nvidia"
  | "openai_compat"
  | "anthropic"
  | "gemini";

export type ProviderConfigStatus =
  | "configured"
  | "not_configured"
  | "disabled"
  | "encryption_required";

export interface ProviderDescriptor {
  id: ProviderId;
  displayName: string;
  transport: ProviderTransport;
  defaultBaseUrl: string;
  supportsCustomBaseUrl: boolean;
  requiresApiKey: boolean;
  isLocalProvider: boolean;
  envKeyNames: readonly string[];
  supportsModelDiscovery: boolean;
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsTools: boolean;
  supportsStructuredOutput: boolean;
  docsNote: string;
}

export interface ProviderConfigView {
  id: string;
  providerId: ProviderId;
  displayName: string;
  baseUrl?: string;
  enabled: boolean;
  isDefault: boolean;
  hasStoredKey: boolean;
  envConfigured: boolean;
  keyHint?: string;
  encryptionReady: boolean;
  status: ProviderConfigStatus;
  customModels: string[];
  lastTestStatus?: "passed" | "failed" | "untested";
  lastTestAt?: string;
  lastTestError?: string;
  updatedAt: string;
}

export type CapabilitySupport = "SUPPORTED" | "UNSUPPORTED" | "UNKNOWN";

export interface CatalogModelRecord {
  id: string;
  provider: ProviderId;
  displayName: string;
  description?: string;
  category: "fast" | "balanced" | "reasoning" | "coding" | "unknown";
  contextWindow: number | null;
  maxOutputTokens: number | null;
  inputModalities: Array<"text" | "image" | "audio" | "video" | "document">;
  outputModalities: Array<"text" | "json" | "audio" | "image">;
  streaming: CapabilitySupport;
  reasoning: CapabilitySupport;
  toolCalling: CapabilitySupport;
  structuredOutput: CapabilitySupport;
  vision: CapabilitySupport;
  audio: CapabilitySupport;
  video: CapabilitySupport;
  embeddings: CapabilitySupport;
  pricing: {
    inputPer1MUsd: number | null;
    outputPer1MUsd: number | null;
    tier: "free" | "paid" | "unknown";
    currency: "USD" | "UNKNOWN";
  };
  isFreeVerified: boolean;
  availability: "available" | "unconfigured_provider" | "disabled_provider" | "unavailable";
  metadataSource: "seed_catalog" | "provider_api" | "user_custom";
  isCustom?: boolean;
  lastUpdatedAt: string;
}

export interface RoutingDecision {
  requestedModel: string;
  selectedModel: CatalogModelRecord | null;
  fallbackModels: CatalogModelRecord[];
  strategy: RoutingStrategy;
  taskCategory: TaskCategory;
  reason: string;
  blockedReasons: string[];
  warnings: string[];
}

// ── Prompts ────────────────────────────────────────────────────

export const PROMPT_CATEGORIES = [
  "General assistant",
  "Research",
  "Academic analysis",
  "Programming",
  "Technical documentation",
  "Business analysis",
  "Writing",
  "Document summarization",
  "Data analysis",
  "Brainstorming",
  "Source verification",
  "Learning",
] as const;

export type PromptCategory = (typeof PROMPT_CATEGORIES)[number];

export interface PromptTemplateRecord {
  id: string;
  ownerScope: string;
  title: string;
  description: string;
  category: PromptCategory;
  templateText: string;
  systemInstruction?: string;
  variables: string[];
  isFavorite: boolean;
  isBuiltIn: boolean;
  createdAt: string;
  updatedAt: string;
}

// ── Attachments & Usage ────────────────────────────────────────

export interface StoredAttachmentRecord {
  id: string;
  ownerScope: string;
  conversationId?: string;
  messageId?: string;
  fileName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  sha256: string;
  modality: AttachmentModality;
  processingState: AttachmentProcessingState;
  extractedText?: string;
  truncated?: boolean;
  pageCount?: number;
  processedPages?: number;
  width?: number;
  height?: number;
  warnings?: string[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UsageRecord {
  id: string;
  ownerScope: string;
  conversationId?: string;
  messageId?: string;
  researchId?: string;
  providerId: string;
  requestedModel: string;
  actualModel: string;
  taskCategory: string;
  inputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  cachedTokens: number | null;
  totalTokens: number | null;
  actualCostUsd: number | null;
  estimatedCostUsd: number | null;
  durationMs: number;
  status: "COMPLETED" | "FAILED" | "CANCELLED";
  createdAt: string;
}

export interface UsageSummary {
  totalRequests: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  knownActualCostUsd: number;
  knownEstimatedCostUsd: number;
  unknownCostCount: number;
  byProvider: Array<{
    providerId: string;
    requests: number;
    totalTokens: number;
    knownCostUsd: number;
  }>;
  byModel: Array<{
    modelId: string;
    providerId: string;
    requests: number;
    totalTokens: number;
    knownCostUsd: number;
  }>;
  recent: UsageRecord[];
}

// ── Capability & Feature Registry ──────────────────────────────

export type CapabilityStatus =
  | "AVAILABLE"
  | "DEGRADED"
  | "NOT_CONFIGURED"
  | "UNAVAILABLE"
  | "PLANNED"
  | "LIVE_VERIFICATION_DEFERRED";

export type CapabilityId =
  | "normal_chat"
  | "research_planning"
  | "web_search"
  | "deep_research"
  | "file_processing"
  | "provider_gateway"
  | "model_registry"
  | "prompt_library"
  | "multimodal_vision"
  | "attachments"
  | "usage_tracking"
  | "conversations"
  | "settings"
  | "projects"
  | "workspaces"
  | "knowledge_bases"
  | "knowledge_ingestion"
  | "knowledge_keyword_search"
  | "knowledge_embeddings"
  | "knowledge_semantic_search"
  | "knowledge_hybrid_search"
  | "knowledge_chat_rag"
  | "knowledge_research_rag"
  | "memory_personal"
  | "memory_project"
  | "memory_suggestions"
  | "conversation_summaries"
  | "agents"
  | "skills"
  | "tool_registry"
  | "tool_approvals"
  | "workflows"
  | "plugins"
  | "custom_plugins"
  | "mcp_client"
  | "mcp_remote"
  | "mcp_tools"
  | "mcp_resources"
  | "connectors"
  | "oauth_connectors"
  | "api_key_connectors"
  | "connector_google_workspace"
  | "connector_microsoft_365"
  | "connector_notion"
  | "connector_github"
  | "connector_slack"
  | "connector_openai_resources"
  | "external_resource_browser"
  | "connector_knowledge_sync"
  | "artifacts"
  | "documents_studio"
  | "docx_export"
  | "pdf_export"
  | "spreadsheets"
  | "xlsx_export"
  | "presentations"
  | "pptx_export"
  | "data_analysis"
  | "charts"
  | "diagrams"
  | "code_artifacts"
  | "html_preview"
  | "code_execution_sandbox"
  | "automations"
  | "scheduled_research"
  | "scheduled_workflows"
  | "scheduled_connector_sync"
  | "event_automations"
  | "notifications"
  | "external_notifications";

export interface CapabilityDefinition {
  id: CapabilityId;
  name: string;
  phase: number;
  category: "core" | "research" | "platform";
  status: CapabilityStatus;
  dependencies: string[];
  reason?: string;
}

export interface CapabilityRegistrySnapshot {
  timestamp: string;
  capabilities: Record<CapabilityId, CapabilityDefinition>;
}

// ── Shared Events & Job Contracts ──────────────────────────────

export interface ApplicationEventError {
  code: string;
  message: string;
  retryable?: boolean;
}

export interface ApplicationEvent<T = unknown> {
  eventId: string;
  eventType: string;
  sequence: number;
  resourceId: string;
  actorScope: string;
  correlationId?: string;
  timestamp: string;
  payload: T;
  error?: ApplicationEventError;
}

export type JobStatus =
  | "QUEUED"
  | "RUNNING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED"
  | "CANCELLED";

export interface JobExecutionLimits {
  timeoutMs: number;
  maxRetries: number;
  maxConcurrency?: number;
}

export interface JobDefinition<TPayload = unknown> {
  jobId: string;
  jobType: string;
  resourceId: string;
  actor: AuthenticatedActor;
  payload: TPayload;
  limits: JobExecutionLimits;
}

export interface JobContext {
  signal: AbortSignal;
  correlationId: string;
  reportProgress: (progress: number, message?: string) => void;
  saveCheckpoint: (state: Record<string, unknown>) => Promise<void> | void;
}

export interface JobHandler<TPayload = unknown, TResult = unknown> {
  readonly jobType: string;
  execute(job: JobDefinition<TPayload>, ctx: JobContext): Promise<TResult>;
}

// ── Extension Contracts ────────────────────────────────────────

export interface ModelCapabilities {
  contextLength: number;
  maxOutputTokens: number;
  supportsJsonMode: boolean;
  supportsStreaming: boolean;
  supportsVision?: boolean;
  supportsTools?: boolean;
  supportsAudio?: boolean;
}

export interface AIProviderAdapter {
  readonly providerId: ProviderId;
  isConfigured(apiKeys: ApiKeys): boolean;
  complete(
    apiKey: string,
    options: LLMRequestOptions
  ): Promise<LLMResponse>;
  stream?(
    apiKey: string,
    options: LLMRequestOptions,
    onChunk: StreamCallback
  ): Promise<LLMResponse>;
  discoverModels?(
    apiKey: string,
    baseUrl?: string,
    signal?: AbortSignal
  ): Promise<CatalogModelRecord[]>;
}

export interface FileProcessor {
  readonly supportedExtensions: readonly string[];
  canProcess(fileName: string, mimeType: string): boolean;
  process(file: File): Promise<FileContext>;
}

export interface ToolExecutionContext {
  actor: AuthenticatedActor;
  conversationId?: string;
  researchId?: string;
  workspaceId?: string;
  projectId?: string;
  agentId?: string;
  executionId?: string;
  connectorInstanceId?: string;
  mcpServerId?: string;
  pluginId?: string;
  permittedConnectorIds?: string[];
  permittedMcpServerIds?: string[];
  signal: AbortSignal;
  permissions: readonly PlatformPermission[];
  apiKeys?: ApiKeys;
}

export interface ToolDefinition<TInput = unknown, TOutput = unknown> {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly category?: string;
  readonly riskClass?:
    | "READ_ONLY"
    | "EXTERNAL_READ"
    | "LOCAL_WRITE"
    | "EXTERNAL_WRITE"
    | "DESTRUCTIVE"
    | "SENSITIVE"
    | "UNAVAILABLE";
  readonly requiredResources?: readonly string[];
  readonly externalTransmission?: boolean;
  readonly sideEffect?: "none" | "local_state" | "external_state" | "delegation";
  readonly timeoutMs?: number;
  readonly supportsCancellation?: boolean;
  readonly requiresApprovalByDefault?: boolean;
  readonly pluginId?: string;
  readonly inputSchema?: Record<string, unknown>;
  readonly requiredPermissions: readonly PlatformPermission[];
  isAvailable?(ctx?: Partial<ToolExecutionContext>): { available: boolean; reason?: string };
  execute(input: TInput, ctx: ToolExecutionContext): Promise<TOutput>;
}

export interface IntegrationAdapter {
  readonly id: string;
  readonly name: string;
  readonly capabilities: readonly string[];
  readonly authRequired: boolean;
  readonly allowedActions: readonly string[];
  readonly requiredPermissions: readonly PlatformPermission[];
  checkHealth(): Promise<{ status: CapabilityStatus; detail?: string }>;
}

/** Future Phase 4-8 extension points for search sources, context injection, and task execution. */
export interface SearchSourceAdapter {
  readonly adapterId: string;
  readonly sourceKind: "web" | "academic" | "attachment" | "knowledge_base" | "connector";
  search(
    query: string,
    options: { maxResults: number; signal?: AbortSignal }
  ): Promise<Array<{ title: string; url: string; snippet: string; domain: string }>>;
}

export interface ResearchContextProvider {
  readonly providerId: string;
  resolveContext(params: {
    actor: AuthenticatedActor;
    conversationId?: string;
    projectId?: string;
    query: string;
  }): Promise<{ instructions?: string; documents?: FileContext[] }>;
}

export interface ResearchTaskExecutor {
  readonly supportedTaskTypes: readonly string[];
  executeTask(params: {
    researchId: string;
    taskId: string;
    signal: AbortSignal;
  }): Promise<{ sourceIds: string[]; evidenceIds: string[] }>;
}

// ── Repository Interfaces ──────────────────────────────────────

export interface KnowledgeBaseIngestionContract {
  ingestProjectAttachment(input: {
    ownerScope: string;
    workspaceId: string;
    projectId: string;
    attachmentId: string;
    kbId?: string;
  }): Promise<{ indexedChunks: number; status: "indexed" | "unsupported"; documentId?: string }>;
  removeIndexedResource(input: { ownerScope: string; resourceId: string; kbId?: string }): Promise<void>;
}

export interface ProjectMemoryProvider {
  listProjectMemories(input: {
    ownerScope: string;
    projectId: string;
    query?: string;
    limit?: number;
  }): Promise<Array<{ id: string; summary: string; category?: string; pinned?: boolean }>>;
}

export interface ProjectAgentPolicyContract {
  defaultAgentId?: string;
  allowedToolNames?: string[];
  defaultSkillIds?: string[];
  connectorScopes?: string[];
  allowedConnectorIds?: string[];
  allowedMcpServerIds?: string[];
  allowDelegation?: boolean;
  maxDelegationDepth?: number;
  requireApprovalForWrites?: boolean;
  maxToolCallsPerRun?: number;
}

export interface ConversationRepository {
  createConversation(
    actor: AuthenticatedActor,
    input: {
      id?: string;
      workspaceId?: string;
      projectId?: string;
      title?: string;
      workflowMode?: WorkflowMode;
      searchMode?: SearchMode;
      selectedModel?: string;
      systemInstruction?: string;
      generationSettings?: Partial<GenerationPreferences>;
    }
  ): ConversationRecord;
  getConversation(actor: AuthenticatedActor, conversationId: string): ConversationRecord | null;
  listConversations(
    actor: AuthenticatedActor,
    options?: {
      limit?: number;
      cursor?: string;
      includeArchived?: boolean;
      search?: string;
      workspaceId?: string;
      projectId?: string;
      standaloneOnly?: boolean;
    }
  ): PaginatedResult<ConversationSummary>;
  updateConversation(
    actor: AuthenticatedActor,
    conversationId: string,
    patch: Partial<
      Pick<
        ConversationRecord,
        | "title"
        | "archived"
        | "workflowMode"
        | "searchMode"
        | "selectedModel"
        | "systemInstruction"
        | "generationSettings"
        | "activeBranchId"
      >
    > & {
      workspaceId?: string | null;
      projectId?: string | null;
    }
  ): ConversationRecord | null;
  deleteConversation(actor: AuthenticatedActor, conversationId: string): boolean;
  appendMessage(
    actor: AuthenticatedActor,
    conversationId: string,
    input: {
      id?: string;
      role: "user" | "assistant" | "system";
      content: string;
      status?: MessageDeliveryStatus;
      parentMessageId?: string;
      branchId?: string;
      isActiveBranch?: boolean;
      workflowMode?: WorkflowMode;
      model?: string;
      provider?: string;
      researchId?: string;
      attachments?: ConversationAttachmentRef[];
      usage?: MessageUsageMetadata;
      errorMessage?: string;
      metadata?: ConversationMessageRecord["metadata"];
    }
  ): ConversationMessageRecord;
  updateMessage(
    actor: AuthenticatedActor,
    conversationId: string,
    messageId: string,
    patch: Partial<
      Pick<
        ConversationMessageRecord,
        | "content"
        | "status"
        | "model"
        | "provider"
        | "researchId"
        | "usage"
        | "errorMessage"
        | "metadata"
        | "isActiveBranch"
        | "editedAt"
      >
    >
  ): ConversationMessageRecord | null;
  listMessages(
    actor: AuthenticatedActor,
    conversationId: string,
    options?: { limit?: number; cursor?: string; includeAllBranches?: boolean }
  ): PaginatedResult<ConversationMessageRecord>;
}

export interface SettingsRepository {
  getSettings(actor: AuthenticatedActor): PersistedSettingsEnvelope;
  updateSettings(
    actor: AuthenticatedActor,
    patch: AppSettingsPatch
  ): PersistedSettingsEnvelope;
}

export type {
  LLMMessage,
  NormalizedToolCall,
  NormalizedToolDeclaration,
  ProviderId,
  ResearchResult,
  SearchMode,
  WorkflowMode,
};
