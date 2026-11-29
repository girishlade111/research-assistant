import type { CapabilityStatus, PlatformPermission } from "./contracts";

export const TOOL_CATEGORIES = [
  "research",
  "search",
  "knowledge",
  "documents",
  "memory",
  "projects",
  "data_analysis",
  "utility",
  "agents",
  "skills",
  "connectors",
  "mcp",
  "artifacts",
] as const;
export type ToolCategory = (typeof TOOL_CATEGORIES)[number];

export const TOOL_RISK_CLASSES = [
  "READ_ONLY",
  "EXTERNAL_READ",
  "LOCAL_WRITE",
  "EXTERNAL_WRITE",
  "DESTRUCTIVE",
  "SENSITIVE",
  "UNAVAILABLE",
] as const;
export type ToolRiskClass = (typeof TOOL_RISK_CLASSES)[number];

export interface ToolMetadata {
  id: string;
  name: string;
  description: string;
  category: ToolCategory;
  riskClass: ToolRiskClass;
  requiredPermissions: readonly PlatformPermission[];
  requiredResources: string[];
  externalTransmission: boolean;
  sideEffect: "none" | "local_state" | "external_state" | "delegation";
  timeoutMs: number;
  supportsCancellation: boolean;
  requiresApprovalByDefault: boolean;
  availability: CapabilityStatus;
  availabilityReason?: string;
  inputSchema: Record<string, unknown>;
  sourceType: "builtin" | "plugin" | "mcp" | "connector";
  pluginId?: string;
}

export const TOOL_INVOCATION_STATUSES = [
  "PENDING_APPROVAL",
  "APPROVED",
  "DENIED",
  "RUNNING",
  "COMPLETED",
  "FAILED",
  "UNAVAILABLE",
  "CANCELLED",
  "TIMED_OUT",
] as const;
export type ToolInvocationStatus = (typeof TOOL_INVOCATION_STATUSES)[number];

export interface ToolInvocationRecord {
  id: string;
  executionId: string;
  ownerScope: string;
  ownerActorId: string;
  toolId: string;
  riskClass: ToolRiskClass;
  argumentsJson: Record<string, unknown>;
  argsHash: string;
  idempotencyKey?: string;
  status: ToolInvocationStatus;
  resultSummary?: string;
  resultJson?: unknown;
  errorMessage?: string;
  durationMs?: number;
  createdAt: string;
  updatedAt: string;
  completedAt?: string;
}

export const TOOL_APPROVAL_STATUSES = ["PENDING", "APPROVED", "DENIED", "EXPIRED", "CONSUMED"] as const;
export type ToolApprovalStatus = (typeof TOOL_APPROVAL_STATUSES)[number];

export interface ToolApprovalRecord {
  id: string;
  invocationId: string;
  executionId: string;
  ownerScope: string;
  ownerActorId: string;
  toolId: string;
  requestedAction: string;
  affectedResource?: string;
  argumentsJson: Record<string, unknown>;
  argsHash: string;
  expectedSideEffect: string;
  destination?: string;
  riskClass: ToolRiskClass;
  status: ToolApprovalStatus;
  decisionReason?: string;
  expiresAt: string;
  decidedAt?: string;
  consumedAt?: string;
  createdAt: string;
}

// ── Phase 7 Extension Boundaries (Plugins, MCP, Connectors) ────

export interface ConnectorResourceReference {
  connectorId: string;
  externalResourceId: string;
  resourceType: string;
  title: string;
  url?: string;
}

export interface ExternalPluginToolRegistration {
  pluginId: string;
  integrationName: string;
  authRequired: boolean;
  destinationDomain?: string;
  tool: ToolMetadata;
}

export interface McpServerToolDescriptor {
  serverId: string;
  serverName: string;
  toolName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  riskClass: ToolRiskClass;
  available: boolean;
}

export interface ConnectorToolDescriptor {
  connectorId: string;
  providerKey: "google_workspace" | "microsoft_365" | "notion" | "github" | "custom";
  requiredScopes: string[];
  credentialRefId?: string;
  healthStatus: CapabilityStatus;
  allowedActions: string[];
  resourceRefs?: ConnectorResourceReference[];
}

export interface ConnectorKnowledgeSyncContract {
  connectorId: string;
  kbId: string;
  cursor?: string;
  syncStatus: "idle" | "syncing" | "paused" | "error";
}

export interface ToolSandboxContract {
  readonly sandboxId: string;
  readonly available: false;
  readonly reason: string;
}
