import type {
  GenerationPreferences,
  ProjectAgentPolicyContract,
  ResearchPreferences,
  SearchMode,
  WorkflowMode,
} from "./contracts";
import type {
  CitationFormatStyle,
  ResearchPresetId,
  ResearchReportFormat,
  SourceMode,
} from "./research";

export const WORKSPACE_TYPES = [
  "personal",
  "academic",
  "business",
  "development",
  "general_research",
  "custom",
] as const;

export type WorkspaceType = (typeof WORKSPACE_TYPES)[number];

export interface WorkspacePreferences {
  defaultInstructions?: string;
  defaultProvider?: string;
  defaultModel?: string;
  defaultPreset?: ResearchPresetId;
  defaultCitationStyle?: CitationFormatStyle;
  defaultReportFormat?: ResearchReportFormat;
  defaultLanguage?: string;
}

export interface WorkspaceRecord {
  id: string;
  ownerScope: string;
  ownerActorId: string;
  name: string;
  description: string;
  workspaceType: WorkspaceType;
  icon: string;
  color: string;
  favorite: boolean;
  isDefault: boolean;
  archived: boolean;
  archivedAt?: string;
  preferences: WorkspacePreferences;
  createdAt: string;
  updatedAt: string;
}

export const PROJECT_STATUSES = ["active", "paused", "completed", "archived"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export interface ProjectInstructionsConfig {
  objective?: string;
  purpose?: string;
  background?: string;
  responseLanguage?: string;
  responseStyle?: "neutral" | "technical" | "academic" | "executive";
  preferredReportStructure?: string;
  terminologyPreferences?: string;
  domainInstructions?: string;
  sourcePreferences?: string;
  researchConstraints?: string;
  customInstructions?: string;
}

export interface ProjectAiPreferences {
  preferredProvider?: string;
  preferredModel?: string;
  routingStrategy?: GenerationPreferences["routingStrategy"];
  temperature?: number;
  maxOutputTokens?: number;
  reasoningEffort?: GenerationPreferences["reasoningEffort"];
  responseLanguage?: string;
  responseLength?: GenerationPreferences["responseLength"];
  responseStyle?: GenerationPreferences["responseStyle"];
}

export interface ProjectResearchPreferences {
  defaultPreset?: ResearchPresetId;
  preferredDepth?: SearchMode;
  maxRounds?: number;
  maxSearchQueries?: number;
  maxSelectedSources?: number;
  maxCrawlAttempts?: number;
  sourceMode?: SourceMode;
  preferredDomains?: string[];
  excludedDomains?: string[];
  citationStyle?: CitationFormatStyle;
  reportFormat?: ResearchReportFormat;
  reportLength?: "concise" | "standard" | "comprehensive";
  researchLanguage?: string;
  includeAcademicSources?: boolean;
}

export interface ProjectContextPreferences {
  includeProjectInstructions: boolean;
  includeWorkspaceInstructions: boolean;
  selectedAttachmentIds: string[];
  selectedNoteIds: string[];
  selectedSourceIds: string[];
  selectedResearchIds: string[];
}

export interface ProjectKnowledgePreferences {
  defaultKnowledgeBaseIds?: string[];
  defaultRetrievalStrategy?: "keyword" | "semantic" | "hybrid" | "auto";
  embeddingProvider?: string;
  embeddingModel?: string;
  autoIndexProjectNotes?: boolean;
}

export interface ProjectSettings {
  instructions: ProjectInstructionsConfig;
  ai: ProjectAiPreferences;
  research: ProjectResearchPreferences;
  context: ProjectContextPreferences;
  knowledge?: ProjectKnowledgePreferences;
  agents?: ProjectAgentPolicyContract;
}

export interface ProjectSettingsPatch {
  instructions?: Partial<ProjectInstructionsConfig>;
  ai?: Partial<ProjectAiPreferences>;
  research?: Partial<ProjectResearchPreferences>;
  context?: Partial<ProjectContextPreferences>;
  knowledge?: Partial<ProjectKnowledgePreferences>;
  agents?: ProjectAgentPolicyContract;
}

export interface ProjectRecord {
  id: string;
  workspaceId: string;
  ownerScope: string;
  ownerActorId: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  tags: string[];
  templateId?: string;
  status: ProjectStatus;
  favorite: boolean;
  pinned: boolean;
  archived: boolean;
  archivedAt?: string;
  settings: ProjectSettings;
  createdAt: string;
  updatedAt: string;
  lastActivityAt: string;
}

export interface ProjectStats {
  conversationCount: number;
  researchRunCount: number;
  completedResearchCount: number;
  partialResearchCount: number;
  fileCount: number;
  folderCount: number;
  savedSourceCount: number;
  reportCount: number;
  noteCount: number;
  collectionCount: number;
}

export interface ProjectTemplateDefinition {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  tags: string[];
  defaultPreset: ResearchPresetId;
  instructions: ProjectInstructionsConfig;
  defaultFolders: string[];
  starterNotes: Array<{ title: string; content: string }>;
  isBuiltIn: boolean;
}

export const BUILTIN_PROJECT_TEMPLATES: readonly ProjectTemplateDefinition[] = [
  {
    id: "blank",
    name: "Blank Project",
    description: "Clean project workspace with empty folders and instructions.",
    icon: "folder",
    color: "#71717a",
    tags: [],
    defaultPreset: "standard",
    instructions: {},
    defaultFolders: ["Documents", "Notes", "Reports"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "academic_research",
    name: "Academic Research",
    description: "Peer-reviewed literature analysis prioritizing arXiv, Crossref, and OpenAlex.",
    icon: "graduation-cap",
    color: "#3b82f6",
    tags: ["academic", "citations"],
    defaultPreset: "academic",
    instructions: {
      responseStyle: "academic",
      sourcePreferences: "Prioritize peer-reviewed journals, arXiv preprints, and primary datasets.",
      researchConstraints: "Cite empirical results precisely with sample sizes and dates.",
    },
    defaultFolders: ["Academic Papers", "Literature Notes", "Reports"],
    starterNotes: [{ title: "Research Hypothesis & Scope", content: "## Objective\nDefine testable questions and inclusion criteria." }],
    isBuiltIn: true,
  },
  {
    id: "literature_review",
    name: "Literature Review",
    description: "Structured synthesis of primary studies, contradictions, and open gaps.",
    icon: "book-open",
    color: "#6366f1",
    tags: ["literature", "synthesis"],
    defaultPreset: "academic",
    instructions: {
      responseStyle: "academic",
      preferredReportStructure: "Abstract, Methodology, Thematic Synthesis, Contradictions, Future Work",
    },
    defaultFolders: ["Primary Papers", "Screening Notes", "Syntheses"],
    starterNotes: [{ title: "Inclusion & Exclusion Matrix", content: "## Criteria\n- Date window:\n- Domains:\n- Study designs:" }],
    isBuiltIn: true,
  },
  {
    id: "market_research",
    name: "Market Research",
    description: "Structured market sizing, demand signals, and regulatory tracking.",
    icon: "trending-up",
    color: "#10b981",
    tags: ["market", "analysis"],
    defaultPreset: "deep",
    instructions: {
      responseStyle: "executive",
      sourcePreferences: "Prefer primary filings, public statistical agencies, and verifiable industry reports.",
    },
    defaultFolders: ["Market Filings", "Demand Signals", "Reports"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "competitive_analysis",
    name: "Competitive Analysis",
    description: "Side-by-side vendor, feature, architecture, and pricing comparison.",
    icon: "scale",
    color: "#f59e0b",
    tags: ["competitive", "comparison"],
    defaultPreset: "comparative",
    instructions: {
      preferredReportStructure: "Executive Summary, Evaluation Matrix, Differentiation, Risks",
      researchConstraints: "Separate verified product specs from marketing claims.",
    },
    defaultFolders: ["Competitor Docs", "Benchmarks", "Matrices"],
    starterNotes: [{ title: "Comparison Rubric", content: "## Evaluation Dimensions\n1. Capabilities\n2. Security & Compliance\n3. Total Cost" }],
    isBuiltIn: true,
  },
  {
    id: "technical_research",
    name: "Technical Research",
    description: "Protocol specifications, RFCs, official docs, and engineering trade-offs.",
    icon: "cpu",
    color: "#0ea5e9",
    tags: ["technical", "architecture"],
    defaultPreset: "technical",
    instructions: {
      responseStyle: "technical",
      sourcePreferences: "Prioritize official documentation, RFCs, and authoritative specifications.",
    },
    defaultFolders: ["Specifications", "Architecture Notes", "Reports"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "software_development",
    name: "Software Development Research",
    description: "Library comparisons, SDK compatibility, migration paths, and security advisories.",
    icon: "code-2",
    color: "#8b5cf6",
    tags: ["engineering", "code"],
    defaultPreset: "technical",
    instructions: {
      responseStyle: "technical",
      terminologyPreferences: "Use exact symbol names, version numbers, and reproducible configs.",
    },
    defaultFolders: ["Design Docs", "Dependencies", "Code References"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "business_intelligence",
    name: "Business Intelligence",
    description: "Decision briefs grounded in verifiable financials, filings, and KPIs.",
    icon: "bar-chart-3",
    color: "#14b8a6",
    tags: ["business", "kpis"],
    defaultPreset: "standard",
    instructions: {
      responseStyle: "executive",
      researchConstraints: "Flag every unverified estimate or missing period disclosure.",
    },
    defaultFolders: ["Financials", "Briefings", "Notes"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "product_research",
    name: "Product Research",
    description: "User workflows, usability trade-offs, and requirement synthesis.",
    icon: "sparkles",
    color: "#ec4899",
    tags: ["product", "ux"],
    defaultPreset: "standard",
    instructions: {
      objective: "Evaluate user workflows, adoption constraints, and edge-case failure modes.",
    },
    defaultFolders: ["User Feedback", "Specs", "Findings"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "personal_knowledge",
    name: "Personal Knowledge",
    description: "Long-lived personal research repository combining notes, clipped URLs, and syntheses.",
    icon: "library",
    color: "#eab308",
    tags: ["notes", "reference"],
    defaultPreset: "quick",
    instructions: {
      responseStyle: "neutral",
    },
    defaultFolders: ["Reading List", "Evergreen Notes", "References"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "document_analysis",
    name: "Document Analysis",
    description: "Corpus-focused deep analysis strictly over uploaded PDF, DOCX, CSV, and text files.",
    icon: "file-text",
    color: "#f97316",
    tags: ["documents", "corpus"],
    defaultPreset: "document",
    instructions: {
      sourcePreferences: "Analyze attached project documents first; state explicitly when evidence is absent.",
    },
    defaultFolders: ["Primary Documents", "Extracts", "Review Notes"],
    starterNotes: [],
    isBuiltIn: true,
  },
  {
    id: "learning_and_study",
    name: "Learning and Study",
    description: "Concept breakdowns, study notes, and verified reading lists.",
    icon: "notebook-pen",
    color: "#22c55e",
    tags: ["study", "learning"],
    defaultPreset: "quick",
    instructions: {
      responseStyle: "neutral",
      preferredReportStructure: "Core Intuition, Key Mechanisms, Examples, Open Questions",
    },
    defaultFolders: ["Lectures & Papers", "Study Guides", "Flashcards"],
    starterNotes: [],
    isBuiltIn: true,
  },
];

export interface ProjectFolderRecord {
  id: string;
  projectId: string;
  ownerScope: string;
  parentFolderId?: string;
  name: string;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectFileRefRecord {
  id: string;
  projectId: string;
  ownerScope: string;
  attachmentId: string;
  folderId?: string;
  displayName: string;
  mimeType: string;
  extension: string;
  sizeBytes: number;
  modality: string;
  processingState: string;
  tags: string[];
  addedAt: string;
  updatedAt: string;
}

export interface ProjectNoteRecord {
  id: string;
  projectId: string;
  ownerScope: string;
  folderId?: string;
  title: string;
  contentMarkdown: string;
  tags: string[];
  pinned: boolean;
  favorite: boolean;
  linkedSourceId?: string;
  linkedResearchId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSavedSourceRecord {
  id: string;
  projectId: string;
  ownerScope: string;
  folderId?: string;
  researchId?: string;
  conversationId?: string;
  url: string;
  canonicalUrl: string;
  title: string;
  description: string;
  sourceType: string;
  domain: string;
  author?: string;
  publishedAt?: string;
  retrievalStatus: "verified" | "fetched" | "unverified_manual" | "failed";
  annotation?: string;
  tags: string[];
  bookmarked: boolean;
  createdAt: string;
  updatedAt: string;
}

export const COLLECTION_ITEM_TYPES = [
  "source",
  "evidence",
  "claim",
  "research_run",
  "report",
  "note",
  "file",
] as const;

export type CollectionItemType = (typeof COLLECTION_ITEM_TYPES)[number];

export interface ProjectCollectionRecord {
  id: string;
  projectId: string;
  ownerScope: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  itemCount?: number;
}

export interface ProjectCollectionItemRecord {
  id: string;
  collectionId: string;
  projectId: string;
  ownerScope: string;
  itemType: CollectionItemType;
  itemId: string;
  title: string;
  note?: string;
  sortOrder: number;
  addedAt: string;
}

export interface ProjectActivityRecord {
  id: string;
  ownerScope: string;
  workspaceId: string;
  projectId?: string;
  resourceType: string;
  resourceId: string;
  actionType: string;
  summary: string;
  safeMetadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface ResolvedProjectSettings {
  model: string;
  provider: string;
  routingStrategy: GenerationPreferences["routingStrategy"];
  temperature: number;
  maxOutputTokens: number;
  reasoningEffort: GenerationPreferences["reasoningEffort"];
  responseLength: GenerationPreferences["responseLength"];
  responseLanguage: string;
  responseStyle: GenerationPreferences["responseStyle"];
  preset: ResearchPresetId;
  citationStyle: CitationFormatStyle;
  reportFormat: ResearchReportFormat;
  preferredDomains: string[];
  excludedDomains: string[];
  includeAcademicSources: boolean;
  sources: {
    model: "default" | "user" | "workspace" | "project" | "request";
    preset: "default" | "user" | "workspace" | "project" | "request";
    citationStyle: "default" | "user" | "workspace" | "project" | "request";
  };
}

export function createDefaultProjectSettings(): ProjectSettings {
  return {
    instructions: {},
    ai: {},
    research: {},
    context: {
      includeProjectInstructions: true,
      includeWorkspaceInstructions: true,
      selectedAttachmentIds: [],
      selectedNoteIds: [],
      selectedSourceIds: [],
      selectedResearchIds: [],
    },
  };
}

export function resolveEffectiveProjectSettings(params: {
  userGeneration: GenerationPreferences;
  userResearch: ResearchPreferences;
  userDefaultProvider: string;
  userDefaultModel: string;
  workspace?: WorkspaceRecord | null;
  project?: ProjectRecord | null;
  requestOverrides?: {
    model?: string;
    preset?: ResearchPresetId;
    workflowMode?: WorkflowMode;
    citationStyle?: CitationFormatStyle;
  };
}): ResolvedProjectSettings {
  const ws = params.workspace?.preferences;
  const pj = params.project?.settings;
  const req = params.requestOverrides;

  const modelSource =
    req?.model && req.model !== "auto"
      ? "request"
      : pj?.ai.preferredModel
        ? "project"
        : ws?.defaultModel
          ? "workspace"
          : params.userDefaultModel && params.userDefaultModel !== "auto"
            ? "user"
            : "default";

  const presetSource = req?.preset
    ? "request"
    : pj?.research.defaultPreset
      ? "project"
      : ws?.defaultPreset
        ? "workspace"
        : params.userResearch.defaultPreset
          ? "user"
          : "default";

  const citationSource = req?.citationStyle
    ? "request"
    : pj?.research.citationStyle
      ? "project"
      : ws?.defaultCitationStyle
        ? "workspace"
        : params.userResearch.defaultCitationStyle
          ? "user"
          : "default";

  return {
    model:
      (req?.model && req.model !== "auto" ? req.model : undefined) ??
      pj?.ai.preferredModel ??
      ws?.defaultModel ??
      params.userDefaultModel ??
      "auto",
    provider: pj?.ai.preferredProvider ?? ws?.defaultProvider ?? params.userDefaultProvider ?? "auto",
    routingStrategy: pj?.ai.routingStrategy ?? params.userGeneration.routingStrategy,
    temperature: pj?.ai.temperature ?? params.userGeneration.temperature,
    maxOutputTokens: pj?.ai.maxOutputTokens ?? params.userGeneration.maxOutputTokens,
    reasoningEffort: pj?.ai.reasoningEffort ?? params.userGeneration.reasoningEffort,
    responseLength: pj?.ai.responseLength ?? params.userGeneration.responseLength,
    responseLanguage:
      pj?.ai.responseLanguage ??
      pj?.instructions.responseLanguage ??
      ws?.defaultLanguage ??
      params.userGeneration.responseLanguage,
    responseStyle:
      pj?.ai.responseStyle ??
      pj?.instructions.responseStyle ??
      params.userGeneration.responseStyle,
    preset:
      req?.preset ??
      pj?.research.defaultPreset ??
      ws?.defaultPreset ??
      (params.userResearch.defaultPreset as ResearchPresetId | undefined) ??
      "standard",
    citationStyle:
      req?.citationStyle ??
      pj?.research.citationStyle ??
      ws?.defaultCitationStyle ??
      (params.userResearch.defaultCitationStyle as CitationFormatStyle | undefined) ??
      "numbered",
    reportFormat:
      pj?.research.reportFormat ??
      ws?.defaultReportFormat ??
      (params.userResearch.defaultReportFormat as ResearchReportFormat | undefined) ??
      "detailed_report",
    preferredDomains: pj?.research.preferredDomains ?? [],
    excludedDomains: pj?.research.excludedDomains ?? [],
    includeAcademicSources:
      pj?.research.includeAcademicSources ?? params.userResearch.includeAcademicSources,
    sources: {
      model: modelSource,
      preset: presetSource,
      citationStyle: citationSource,
    },
  };
}

export interface ProjectSearchHit {
  resourceType:
    | "conversation"
    | "message"
    | "research_run"
    | "report"
    | "file"
    | "note"
    | "source"
    | "collection";
  resourceId: string;
  projectId: string;
  workspaceId: string;
  title: string;
  snippet: string;
  updatedAt: string;
}

export interface ProjectExportBundle {
  schemaVersion: "resagent-project-v1";
  exportedAt: string;
  project: Omit<ProjectRecord, "ownerScope" | "ownerActorId">;
  folders: Array<Omit<ProjectFolderRecord, "ownerScope">>;
  notes: Array<Omit<ProjectNoteRecord, "ownerScope">>;
  savedSources: Array<Omit<ProjectSavedSourceRecord, "ownerScope">>;
  collections: Array<
    Omit<ProjectCollectionRecord, "ownerScope"> & {
      items: Array<Omit<ProjectCollectionItemRecord, "ownerScope">>;
    }
  >;
  fileRefs: Array<{
    displayName: string;
    mimeType: string;
    extension: string;
    sizeBytes: number;
    folderId?: string;
    tags: string[];
  }>;
  conversations: Array<{
    id: string;
    title: string;
    workflowMode: WorkflowMode;
    messages: Array<{ role: string; content: string; createdAt: string }>;
  }>;
  reports: Array<{
    researchId: string;
    title: string;
    state: string;
    reportMarkdown?: string;
  }>;
}
