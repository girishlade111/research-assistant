import type { GenerationPreferences, SearchMode } from "./contracts";

export const AGENT_SCOPES = ["PERSONAL", "WORKSPACE", "PROJECT"] as const;
export type AgentScope = (typeof AGENT_SCOPES)[number];

export const AGENT_TYPES = ["BUILTIN", "CUSTOM"] as const;
export type AgentType = (typeof AGENT_TYPES)[number];

export const AGENT_STATUSES = ["DRAFT", "ACTIVE", "DISABLED", "ARCHIVED"] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

export const AGENT_EXECUTION_STATES = [
  "QUEUED",
  "RUNNING",
  "WAITING_FOR_APPROVAL",
  "PAUSED",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
  "CANCELLED",
] as const;
export type AgentExecutionState = (typeof AGENT_EXECUTION_STATES)[number];

export interface AgentInstructionsConfig {
  role: string;
  objective: string;
  customInstructions: string;
  responseStyle?: GenerationPreferences["responseStyle"];
  responseLanguage?: string;
  outputStructure?: string;
  domainRequirements?: string;
}

export interface AgentAiConfig {
  preferredProvider?: string;
  preferredModel?: string;
  routingStrategy?: GenerationPreferences["routingStrategy"];
  temperature?: number;
  maxOutputTokens?: number;
  reasoningEffort?: GenerationPreferences["reasoningEffort"];
  structuredOutput?: boolean;
}

export interface AgentKnowledgeConfig {
  enabled: boolean;
  allowedKbIds: string[];
  includeProjectResources: boolean;
  retrievalStrategy?: "keyword" | "semantic" | "hybrid" | "auto";
}

export interface AgentMemoryConfig {
  mode: "none" | "personal" | "project" | "agent" | "all_authorized";
  allowPersonalMemory: boolean;
  allowProjectMemory: boolean;
  allowAgentMemory: boolean;
  allowMemorySuggestions: boolean;
}

export interface AgentResearchPreferences {
  webSearchEnabled: boolean;
  deepResearchEnabled: boolean;
  defaultSearchMode?: SearchMode;
  defaultPreset?: string;
}

export interface AgentExecutionLimits {
  maxSteps: number;
  maxModelCalls: number;
  maxToolCalls: number;
  maxDelegationDepth: number;
  maxDelegatedAgents: number;
  maxConcurrentDelegations: number;
  maxTokenBudget: number;
  maxDurationMs: number;
  maxCostUsd?: number | null;
}

export interface AgentApprovalPolicy {
  requireApprovalForLocalWrites: boolean;
  requireApprovalForExternalReads: boolean;
  requireApprovalForExternalWrites: boolean;
  requireApprovalForDestructive: boolean;
  allowDelegation: boolean;
  allowedDelegateAgentIds: string[];
}

export interface AgentRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  scope: AgentScope;
  agentType: AgentType;
  workspaceId?: string;
  projectId?: string;
  name: string;
  slug: string;
  description: string;
  icon: string;
  color: string;
  category: string;
  tags: string[];
  instructions: AgentInstructionsConfig;
  aiConfig: AgentAiConfig;
  enabledTools: string[];
  enabledSkillIds: string[];
  knowledgeConfig: AgentKnowledgeConfig;
  memoryConfig: AgentMemoryConfig;
  researchConfig: AgentResearchPreferences;
  limits: AgentExecutionLimits;
  approvalPolicy: AgentApprovalPolicy;
  attachmentHandling: "summary" | "full_context" | "knowledge_first";
  status: AgentStatus;
  version: number;
  activeVersion: number;
  favorite: boolean;
  pinned: boolean;
  clonedFromAgentId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentVersionSnapshot {
  name: string;
  description: string;
  category: string;
  tags: string[];
  instructions: AgentInstructionsConfig;
  aiConfig: AgentAiConfig;
  enabledTools: string[];
  enabledSkillIds: string[];
  knowledgeConfig: AgentKnowledgeConfig;
  memoryConfig: AgentMemoryConfig;
  researchConfig: AgentResearchPreferences;
  limits: AgentExecutionLimits;
  approvalPolicy: AgentApprovalPolicy;
  attachmentHandling: "summary" | "full_context" | "knowledge_first";
}

export interface AgentVersionRecord {
  id: string;
  agentId: string;
  ownerScope: string;
  versionNumber: number;
  changeNote: string;
  snapshot: AgentVersionSnapshot;
  createdByActorId: string;
  createdAt: string;
}

export interface AgentUsageStats {
  agentId: string;
  totalExecutions: number;
  completedExecutions: number;
  failedExecutions: number;
  totalTokens: number;
  totalToolCalls: number;
  totalCostUsd: number | null;
  lastExecutedAt?: string;
}

export interface AgentExportBundle {
  schemaVersion: "resagent-agent-v1";
  exportedAt: string;
  agent: AgentVersionSnapshot & {
    icon: string;
    color: string;
    scope: AgentScope;
  };
  referencedSkillSlugs: string[];
  requiredToolIds: string[];
}

export interface ExecutionStepRecord {
  id: string;
  executionId: string;
  stepIndex: number;
  nodeId?: string;
  stepType: "model" | "tool" | "skill" | "delegate" | "knowledge" | "research" | "workflow_node" | "approval";
  title: string;
  status: "PENDING" | "RUNNING" | "WAITING_FOR_APPROVAL" | "COMPLETED" | "FAILED" | "SKIPPED" | "CANCELLED";
  inputSummary?: string;
  outputSummary?: string;
  errorMessage?: string;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
}

export interface ExecutionEventRecord {
  id: string;
  executionId: string;
  ownerScope: string;
  seq: number;
  eventType: string;
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface ExecutionBudgetUsage {
  modelCalls: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  toolCalls: number;
  researchCalls: number;
  delegatedAgents: number;
  delegationDepth: number;
  workflowSteps: number;
  externalRequests: number;
  elapsedMs: number;
  knownCostUsd: number | null;
}

export interface AgentExecutionRecord {
  id: string;
  executionType: "agent" | "skill" | "workflow";
  ownerScope: string;
  ownerActorId: string;
  workspaceId?: string;
  projectId?: string;
  conversationId?: string;
  agentId?: string;
  agentVersion?: number;
  skillId?: string;
  skillVersion?: number;
  workflowId?: string;
  workflowVersion?: number;
  parentExecutionId?: string;
  rootExecutionId?: string;
  delegationDepth: number;
  status: AgentExecutionState;
  resumable: boolean;
  inputPrompt: string;
  inputMetadata: Record<string, unknown>;
  snapshot: Record<string, unknown>;
  activeStep?: string;
  completedSteps: number;
  outputText?: string;
  outputStructured?: unknown;
  citations?: Array<{ label: string; sourceTitle: string; url?: string }>;
  errorCode?: string;
  errorMessage?: string;
  usage: ExecutionBudgetUsage;
  modelUsed?: string;
  providerUsed?: string;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export const SERVER_AGENT_MAX_LIMITS: Readonly<AgentExecutionLimits> = {
  maxSteps: 24,
  maxModelCalls: 24,
  maxToolCalls: 40,
  maxDelegationDepth: 3,
  maxDelegatedAgents: 6,
  maxConcurrentDelegations: 3,
  maxTokenBudget: 128_000,
  maxDurationMs: 300_000,
  maxCostUsd: null,
};

export function clampAgentLimits(input?: Partial<AgentExecutionLimits>): AgentExecutionLimits {
  return {
    maxSteps: Math.max(1, Math.min(SERVER_AGENT_MAX_LIMITS.maxSteps, Math.trunc(input?.maxSteps ?? 8))),
    maxModelCalls: Math.max(1, Math.min(SERVER_AGENT_MAX_LIMITS.maxModelCalls, Math.trunc(input?.maxModelCalls ?? 8))),
    maxToolCalls: Math.max(0, Math.min(SERVER_AGENT_MAX_LIMITS.maxToolCalls, Math.trunc(input?.maxToolCalls ?? 12))),
    maxDelegationDepth: Math.max(
      0,
      Math.min(SERVER_AGENT_MAX_LIMITS.maxDelegationDepth, Math.trunc(input?.maxDelegationDepth ?? 1))
    ),
    maxDelegatedAgents: Math.max(
      0,
      Math.min(SERVER_AGENT_MAX_LIMITS.maxDelegatedAgents, Math.trunc(input?.maxDelegatedAgents ?? 3))
    ),
    maxConcurrentDelegations: Math.max(
      1,
      Math.min(
        SERVER_AGENT_MAX_LIMITS.maxConcurrentDelegations,
        Math.trunc(input?.maxConcurrentDelegations ?? 2)
      )
    ),
    maxTokenBudget: Math.max(
      512,
      Math.min(SERVER_AGENT_MAX_LIMITS.maxTokenBudget, Math.trunc(input?.maxTokenBudget ?? 24_000))
    ),
    maxDurationMs: Math.max(
      2_000,
      Math.min(SERVER_AGENT_MAX_LIMITS.maxDurationMs, Math.trunc(input?.maxDurationMs ?? 120_000))
    ),
    maxCostUsd:
      typeof input?.maxCostUsd === "number" && Number.isFinite(input.maxCostUsd) && input.maxCostUsd >= 0
        ? Math.min(25, input.maxCostUsd)
        : null,
  };
}
