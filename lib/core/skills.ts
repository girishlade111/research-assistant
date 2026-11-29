export const SKILL_SCOPES = ["PERSONAL", "WORKSPACE", "PROJECT"] as const;
export type SkillScope = (typeof SKILL_SCOPES)[number];

export const SKILL_TYPES = ["BUILTIN", "CUSTOM", "IMPORTED"] as const;
export type SkillType = (typeof SKILL_TYPES)[number];

export const SKILL_STATUSES = ["DRAFT", "ACTIVE", "DISABLED", "ARCHIVED"] as const;
export type SkillStatus = (typeof SKILL_STATUSES)[number];

export const SKILL_VARIABLE_TYPES = [
  "string",
  "multiline",
  "number",
  "boolean",
  "enum",
  "list",
  "date",
  "document_ref",
  "project_ref",
  "research_ref",
] as const;
export type SkillVariableType = (typeof SKILL_VARIABLE_TYPES)[number];

export interface SkillVariableDefinition {
  name: string;
  label: string;
  type: SkillVariableType;
  required: boolean;
  description?: string;
  defaultValue?: string | number | boolean | string[];
  enumOptions?: string[];
  placeholder?: string;
}

export interface SkillResourceFile {
  id: string;
  skillId: string;
  versionNumber: number;
  relativePath: string;
  resourceKind: "reference" | "asset" | "script_inert";
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  contentText: string;
  executable: false;
  createdAt: string;
}

export interface SkillRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  scope: SkillScope;
  skillType: SkillType;
  workspaceId?: string;
  projectId?: string;
  name: string;
  slug: string;
  description: string;
  category: string;
  tags: string[];
  instructionsMarkdown: string;
  rawSkillMd?: string;
  variables: SkillVariableDefinition[];
  outputFormat: "markdown" | "json" | "checklist" | "report" | "notes";
  outputSchemaSummary?: string;
  requestedTools: string[];
  requiredCapabilities: string[];
  knowledgeRequired: boolean;
  citationRequired: boolean;
  executionConstraints?: string;
  examples: Array<{ input: Record<string, unknown>; expectedOutput: string }>;
  resourcePaths: string[];
  status: SkillStatus;
  version: number;
  activeVersion: number;
  favorite: boolean;
  lastUsedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SkillVersionSnapshot {
  name: string;
  slug: string;
  description: string;
  category: string;
  tags: string[];
  instructionsMarkdown: string;
  rawSkillMd?: string;
  variables: SkillVariableDefinition[];
  outputFormat: SkillRecord["outputFormat"];
  outputSchemaSummary?: string;
  requestedTools: string[];
  requiredCapabilities: string[];
  knowledgeRequired: boolean;
  citationRequired: boolean;
  executionConstraints?: string;
  examples: Array<{ input: Record<string, unknown>; expectedOutput: string }>;
}

export interface SkillVersionRecord {
  id: string;
  skillId: string;
  ownerScope: string;
  versionNumber: number;
  changeNote: string;
  snapshot: SkillVersionSnapshot;
  createdByActorId: string;
  createdAt: string;
}

export type SkillLifecycleSelectionState =
  | "suggested"
  | "selected"
  | "activated"
  | "executed"
  | "completed";

export interface SkillDiscoveryCandidate {
  skill: SkillRecord;
  state: SkillLifecycleSelectionState;
  matchScore: number;
  matchReason: string;
}

export interface ParsedSkillPackage {
  name: string;
  slug: string;
  description: string;
  category: string;
  versionLabel?: string;
  tags: string[];
  instructionsMarkdown: string;
  rawSkillMd: string;
  variables: SkillVariableDefinition[];
  requestedTools: string[];
  requiredCapabilities: string[];
  outputFormat: SkillRecord["outputFormat"];
  knowledgeRequired: boolean;
  citationRequired: boolean;
  executionConstraints?: string;
  resources: Array<{
    relativePath: string;
    resourceKind: "reference" | "asset" | "script_inert";
    mimeType: string;
    contentText: string;
  }>;
  warnings: string[];
  inertScriptsDetected: boolean;
}
