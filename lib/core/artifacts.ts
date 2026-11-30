export const ARTIFACT_TYPES = [
  "DOCUMENT",
  "MARKDOWN",
  "RESEARCH_REPORT",
  "SPREADSHEET",
  "PRESENTATION",
  "CHART",
  "DATASET",
  "CODE",
  "HTML",
  "STRUCTURED_JSON",
  "DIAGRAM",
] as const;
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const ARTIFACT_STATUSES = ["DRAFT", "ACTIVE", "ARCHIVED"] as const;
export type ArtifactStatus = (typeof ARTIFACT_STATUSES)[number];

export const ARTIFACT_VERIFICATION_STATUSES = [
  "UNVERIFIED",
  "GROUNDED_RESEARCH",
  "EDITED_NEEDS_REVIEW",
  "DETERMINISTIC_COMPUTED",
] as const;
export type ArtifactVerificationStatus = (typeof ARTIFACT_VERIFICATION_STATUSES)[number];

export const ARTIFACT_CREATION_METHODS = [
  "blank",
  "prompt",
  "template",
  "conversation",
  "research",
  "knowledge",
  "agent",
  "workflow",
  "dataset_transform",
  "automation",
  "import",
] as const;
export type ArtifactCreationMethod = (typeof ARTIFACT_CREATION_METHODS)[number];

export const CHART_TYPES = [
  "bar",
  "horizontal_bar",
  "line",
  "area",
  "pie",
  "donut",
  "scatter",
  "histogram",
  "stacked_bar",
  "grouped_bar",
] as const;
export type ChartType = (typeof CHART_TYPES)[number];

export interface ChartSeriesSpec {
  name: string;
  values: number[];
  color?: string;
}

export interface ChartSpecModel {
  chartType: ChartType;
  title: string;
  xLabel?: string;
  yLabel?: string;
  labels: string[];
  series: ChartSeriesSpec[];
  showLegend?: boolean;
}

export interface SpreadsheetCellValue {
  raw: string | number | boolean | null;
  /** Distinguish user-authored formula from imported plain text */
  formula?: string;
  computed?: string | number | boolean | null;
  valueType: "string" | "number" | "boolean" | "date" | "formula" | "error";
  error?: string;
  format?: string;
  isUntrustedImport?: boolean;
}

export interface SpreadsheetSheetModel {
  id: string;
  name: string;
  freezeHeader?: boolean;
  columns: Array<{ key: string; label: string; width?: number }>;
  rows: Array<Record<string, SpreadsheetCellValue>>;
}

export interface SpreadsheetWorkbookModel {
  title: string;
  activeSheetId: string;
  sheets: SpreadsheetSheetModel[];
}

export interface PresentationSlideModel {
  id: string;
  layout:
    | "title"
    | "section"
    | "text"
    | "two_column"
    | "table"
    | "chart"
    | "conclusion"
    | "references";
  title: string;
  subtitle?: string;
  bullets?: string[];
  leftColumn?: string[];
  rightColumn?: string[];
  table?: { headers: string[]; rows: string[][] };
  chart?: ChartSpecModel;
  notes?: string;
  sourceRefs?: string[];
}

export type PresentationTheme = "slate" | "ivory" | "cobalt" | "forest";

export interface PresentationContentModel {
  title: string;
  subtitle?: string;
  theme: PresentationTheme;
  slideSize: "16:9" | "4:3";
  slides: PresentationSlideModel[];
}

export interface DatasetColumnProfile {
  name: string;
  inferredType: "number" | "string" | "boolean" | "date" | "mixed";
  nonNullCount: number;
  missingCount: number;
  uniqueCount: number;
}

export interface DatasetContentModel {
  title: string;
  sourceFormat: "csv" | "json" | "xlsx" | "table" | "connector";
  columns: DatasetColumnProfile[];
  rows: Array<Record<string, unknown>>;
  truncated?: boolean;
}

export interface DiagramContentModel {
  diagramType:
    | "flowchart"
    | "process"
    | "architecture"
    | "workflow"
    | "decision_tree"
    | "relationship"
    | "mindmap";
  title: string;
  nodes: Array<{ id: string; label: string; group?: string }>;
  edges: Array<{ from: string; to: string; label?: string }>;
  mermaidSource: string;
}

export interface CodeArtifactModel {
  language: string;
  code: string;
  files?: Array<{ path: string; language: string; content: string }>;
}

export interface DocumentReferenceItem {
  key: string;
  title: string;
  url?: string;
  domain?: string;
  note?: string;
}

export interface DocumentContentModel {
  title: string;
  subtitle?: string;
  markdown: string;
  references?: DocumentReferenceItem[];
}

export interface ArtifactSourceRef {
  kind:
    | "research_run"
    | "research_evidence"
    | "research_claim"
    | "knowledge_doc"
    | "project_note"
    | "project_file"
    | "connector_resource"
    | "conversation";
  refId: string;
  revision?: string;
  title?: string;
  url?: string;
}

export interface ArtifactRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  workspaceId?: string;
  projectId?: string;
  folderId?: string;
  conversationId?: string;
  researchId?: string;
  agentExecutionId?: string;
  workflowExecutionId?: string;
  name: string;
  description: string;
  artifactType: ArtifactType;
  contentFormat: "markdown" | "json" | "html" | "code" | "workbook" | "presentation" | "dataset" | "chart" | "diagram";
  contentText?: string;
  structuredData?: unknown;
  storageKey?: string;
  currentVersion: number;
  creationMethod: ArtifactCreationMethod;
  generationModel?: string;
  generationProvider?: string;
  sourceRefs: ArtifactSourceRef[];
  verificationStatus: ArtifactVerificationStatus;
  tags: string[];
  favorite: boolean;
  pinned: boolean;
  status: ArtifactStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ArtifactVersionRecord {
  id: string;
  artifactId: string;
  ownerScope: string;
  version: number;
  authorKind: "user" | "ai" | "system";
  changeSummary: string;
  contentText?: string;
  structuredData?: unknown;
  sourceRefs: ArtifactSourceRef[];
  verificationStatus: ArtifactVerificationStatus;
  lockedByJobId?: string;
  createdAt: string;
}

export interface ArtifactTemplateRecord {
  id: string;
  ownerScope: string;
  isBuiltin: boolean;
  artifactType: "DOCUMENT" | "PRESENTATION" | "SPREADSHEET";
  name: string;
  category: string;
  description: string;
  structureOutline: string[];
  systemGuidance: string;
  defaultContent: unknown;
  createdAt: string;
  updatedAt: string;
}

// ── Future Isolated Sandbox Boundary (Section 28) ──────────────

export interface CodeExecutionRequest {
  executionId: string;
  language: "python" | "javascript" | "typescript" | "sql";
  code: string;
  authorizedInputFileIds: string[];
  cpuLimitMillicores: number;
  memoryLimitMb: number;
  timeoutMs: number;
  maxOutputBytes: number;
  networkPolicy: "disabled";
  filesystemPolicy: "ephemeral_readonly_inputs";
}

export interface CodeExecutionResult {
  executionId: string;
  status: "UNAVAILABLE" | "COMPLETED" | "FAILED" | "TIMED_OUT" | "CANCELLED";
  stdout: string;
  stderr: string;
  generatedArtifactIds: string[];
  reason?: string;
}

export interface CodeExecutionAdapter {
  readonly adapterId: string;
  readonly available: false;
  readonly reason: string;
  execute(req: CodeExecutionRequest, signal: AbortSignal): Promise<CodeExecutionResult>;
}
