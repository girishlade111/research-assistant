export const AUTOMATION_TYPES = [
  "SCHEDULED_RESEARCH",
  "SCHEDULED_WORKFLOW",
  "SCHEDULED_CONNECTOR_SYNC",
  "SCHEDULED_ARTIFACT_GENERATION",
  "SCHEDULED_KNOWLEDGE_REFRESH",
  "MANUAL_AUTOMATION",
  "EVENT_TRIGGERED_AUTOMATION",
] as const;
export type AutomationType = (typeof AUTOMATION_TYPES)[number];

export const SCHEDULE_FREQUENCIES = [
  "once",
  "interval",
  "daily",
  "weekly",
  "monthly",
  "cron",
] as const;
export type ScheduleFrequency = (typeof SCHEDULE_FREQUENCIES)[number];

export const MISSED_RUN_POLICIES = ["skip", "catch_up_one"] as const;
export type MissedRunPolicy = (typeof MISSED_RUN_POLICIES)[number];

export interface AutomationTriggerConfig {
  mode: "schedule" | "manual" | "event";
  frequency?: ScheduleFrequency;
  intervalMinutes?: number;
  runAtIso?: string;
  hourUtc?: number;
  minuteUtc?: number;
  dayOfWeek?: number; // 0-6
  dayOfMonth?: number; // 1-28
  cronExpression?: string;
  timezone: string;
  missedRunPolicy: MissedRunPolicy;
  maxCatchUpRuns: number;
  allowOverlap: boolean;
  eventTypes?: string[];
  eventResourceId?: string;
}

export interface AutomationActionConfig {
  targetResearchTopic?: string;
  researchPreset?: string;
  workflowId?: string;
  connectorInstanceId?: string;
  kbId?: string;
  resourceIds?: string[];
  artifactType?: string;
  artifactTemplateId?: string;
  agentId?: string;
  inputs?: Record<string, unknown>;
  model?: string;
  notifyOnComplete?: boolean;
  notifyOnFailure?: boolean;
  externalDeliveryChannel?: "none" | "email" | "slack" | "teams";
  externalDeliveryConnectorId?: string;
  externalDeliveryDestination?: string;
}

export interface AutomationBudgetLimits {
  maxRunsPerDay: number;
  maxDurationMs: number;
  maxModelCalls: number;
  maxTokens: number;
  allowPaidModel: boolean;
  requireApprovalForExternalWrites: boolean;
}

export const AUTOMATION_RUN_STATES = [
  "QUEUED",
  "RUNNING",
  "COMPLETED",
  "PARTIAL",
  "FAILED",
  "BLOCKED",
  "CANCELLED",
  "WAITING_FOR_APPROVAL",
] as const;
export type AutomationRunState = (typeof AUTOMATION_RUN_STATES)[number];

export interface AutomationRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  workspaceId?: string;
  projectId?: string;
  name: string;
  description: string;
  automationType: AutomationType;
  trigger: AutomationTriggerConfig;
  action: AutomationActionConfig;
  budget: AutomationBudgetLimits;
  enabled: boolean;
  paused: boolean;
  version: number;
  nextRunAt?: string;
  lastRunAt?: string;
  lastRunStatus?: AutomationRunState;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRunRecord {
  id: string;
  automationId: string;
  ownerScope: string;
  configVersion: number;
  occurrenceKey: string;
  scheduledFor?: string;
  triggerType: "schedule" | "manual" | "event" | "retry";
  state: AutomationRunState;
  startedAt?: string;
  completedAt?: string;
  generatedArtifactId?: string;
  researchRunId?: string;
  workflowExecutionId?: string;
  connectorSyncJobId?: string;
  approvalId?: string;
  usage: Record<string, number | null>;
  summary?: string;
  errorMessage?: string;
  retryCount: number;
  createdAt: string;
  updatedAt: string;
}

export const NOTIFICATION_CATEGORIES = [
  "research_completed",
  "research_failed",
  "research_partial",
  "artifact_generated",
  "workflow_completed",
  "automation_completed",
  "automation_failed",
  "connector_sync_completed",
  "connector_auth_expired",
  "knowledge_indexed",
  "approval_required",
  "budget_exhausted",
  "system_warning",
] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];

export interface NotificationRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  category: NotificationCategory;
  title: string;
  description: string;
  priority: "low" | "normal" | "high";
  read: boolean;
  dismissed: boolean;
  resourceKind?: string;
  resourceId?: string;
  projectId?: string;
  createdAt: string;
}

export interface NotificationPreferencesRecord {
  ownerScope: string;
  inAppEnabled: boolean;
  notifyOnResearchComplete: boolean;
  notifyOnArtifactGenerated: boolean;
  notifyOnAutomationRun: boolean;
  notifyOnApprovalRequired: boolean;
  externalDeliveryEnabled: boolean;
  defaultExternalChannel: "none" | "email" | "slack" | "teams";
  updatedAt: string;
}
