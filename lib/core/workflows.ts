export const WORKFLOW_ORCHESTRATION_MODES = [
  "SEQUENTIAL",
  "PARALLEL",
  "SUPERVISOR",
  "REVIEWER",
  "RESEARCH_TEAM",
] as const;
export type WorkflowOrchestrationMode = (typeof WORKFLOW_ORCHESTRATION_MODES)[number];

export const WORKFLOW_NODE_TYPES = [
  "user_input",
  "agent",
  "skill",
  "tool",
  "knowledge",
  "research",
  "condition",
  "aggregate",
  "output",
] as const;
export type WorkflowNodeType = (typeof WORKFLOW_NODE_TYPES)[number];

export interface WorkflowConditionClause {
  field: string;
  operator: "equals" | "not_equals" | "contains" | "gt" | "lt" | "truthy";
  value?: string | number | boolean;
}

export interface WorkflowNodeDefinition {
  id: string;
  type: WorkflowNodeType;
  label: string;
  agentId?: string;
  skillId?: string;
  toolId?: string;
  toolArgs?: Record<string, unknown>;
  promptTemplate?: string;
  knowledgeKbIds?: string[];
  condition?: WorkflowConditionClause;
  dependsOn: string[];
  continueOnFailure?: boolean;
}

export interface WorkflowEdgeDefinition {
  fromNodeId: string;
  toNodeId: string;
  when?: "always" | "on_true" | "on_false" | "on_success";
}

export interface WorkflowExecutionPolicy {
  orchestrationMode: WorkflowOrchestrationMode;
  maxParallelNodes: number;
  maxSteps: number;
  maxTokenBudget: number;
  stopOnFirstError: boolean;
}

export interface WorkflowRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  scope: "PERSONAL" | "WORKSPACE" | "PROJECT";
  workflowType: "BUILTIN_TEMPLATE" | "CUSTOM";
  workspaceId?: string;
  projectId?: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  nodes: WorkflowNodeDefinition[];
  edges: WorkflowEdgeDefinition[];
  inputSchema: Array<{ name: string; label: string; required: boolean; defaultValue?: string }>;
  outputDefinition: string;
  policy: WorkflowExecutionPolicy;
  status: "DRAFT" | "ACTIVE" | "ARCHIVED";
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowVersionRecord {
  id: string;
  workflowId: string;
  ownerScope: string;
  versionNumber: number;
  changeNote: string;
  snapshot: {
    name: string;
    description: string;
    nodes: WorkflowNodeDefinition[];
    edges: WorkflowEdgeDefinition[];
    policy: WorkflowExecutionPolicy;
  };
  createdAt: string;
}

export interface WorkflowExportBundle {
  schemaVersion: "resagent-workflow-v1";
  exportedAt: string;
  workflow: {
    name: string;
    slug: string;
    description: string;
    category: string;
    nodes: WorkflowNodeDefinition[];
    edges: WorkflowEdgeDefinition[];
    inputSchema: WorkflowRecord["inputSchema"];
    outputDefinition: string;
    policy: WorkflowExecutionPolicy;
  };
}
