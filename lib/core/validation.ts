import { z } from "zod";
import { SUPPORTED_PROVIDER_IDS } from "../engine/types";
import {
  PROMPT_CATEGORIES,
  type AppSettings,
  type AppSettingsPatch,
  type GenerationPreferences,
} from "./contracts";
import {
  CITATION_FORMAT_STYLES,
  RESEARCH_PRESET_IDS,
  RESEARCH_REPORT_FORMATS,
} from "./research";
import {
  COLLECTION_ITEM_TYPES,
  PROJECT_STATUSES,
  WORKSPACE_TYPES,
} from "./projects";
import {
  KNOWLEDGE_ANALYSIS_OPERATIONS,
  KNOWLEDGE_SCOPES,
  KNOWLEDGE_SOURCE_TYPES,
  MEMORY_CATEGORIES,
  MEMORY_ORIGINS,
  MEMORY_SCOPES,
  MEMORY_STATUSES,
  RAG_MODES,
  RETRIEVAL_STRATEGIES,
} from "./knowledge";
import { AGENT_SCOPES, AGENT_STATUSES } from "./agents";
import { SKILL_SCOPES, SKILL_STATUSES, SKILL_VARIABLE_TYPES } from "./skills";
import {
  WORKFLOW_NODE_TYPES,
  WORKFLOW_ORCHESTRATION_MODES,
} from "./workflows";
import {
  CONNECTOR_PROVIDER_KEYS,
  INTEGRATION_SCOPES,
  MCP_AUTH_TYPES,
  MCP_TRANSPORTS,
  PLUGIN_AUTH_METHODS,
} from "./integrations";
import {
  ARTIFACT_CREATION_METHODS,
  ARTIFACT_STATUSES,
  ARTIFACT_TYPES,
  CHART_TYPES,
} from "./artifacts";
import {
  AUTOMATION_TYPES,
  MISSED_RUN_POLICIES,
  SCHEDULE_FREQUENCIES,
} from "./automations";

export const ProviderIdSchema = z.enum(SUPPORTED_PROVIDER_IDS);

export const RoutingStrategySchema = z.enum([
  "manual",
  "auto",
  "fast",
  "balanced",
  "reasoning",
  "free_only",
]);

export const DEFAULT_GENERATION_PREFERENCES: GenerationPreferences = {
  routingStrategy: "auto",
  temperature: 0.4,
  topP: 0.95,
  maxOutputTokens: 4096,
  reasoningEffort: "medium",
  reasoningBudgetTokens: 1024,
  responseLength: "balanced",
  responseLanguage: "auto",
  responseStyle: "neutral",
  systemInstruction: "",
  structuredOutput: false,
  streaming: true,
  allowFallback: true,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: "dark",
  defaultProvider: "auto",
  defaultModel: "auto",
  defaultWorkflowMode: "chat",
  defaultWebSearchEnabled: true,
  generation: { ...DEFAULT_GENERATION_PREFERENCES },
  favoriteModels: [],
  recentModels: [],
  research: {
    defaultSearchMode: "pro",
    maxRounds: 2,
    includeAcademicSources: true,
    defaultPreset: "standard",
    defaultReportFormat: "detailed_report",
    defaultCitationStyle: "numbered",
    sourceQualityPreference: "balanced",
  },
  conversation: {
    autoGenerateTitles: true,
    sendOnEnter: true,
    showTimestamps: false,
  },
  accessibility: {
    reduceMotion: false,
    highContrastBorders: false,
  },
  ui: {
    sidebarDefaultOpen: true,
    compactDensity: false,
    showStepsByDefault: false,
  },
};

export const GenerationPreferencesPatchSchema = z
  .object({
    routingStrategy: RoutingStrategySchema.optional(),
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0.05).max(1).optional(),
    maxOutputTokens: z.number().int().min(64).max(65_536).optional(),
    reasoningEffort: z.enum(["none", "low", "medium", "high"]).optional(),
    reasoningBudgetTokens: z.number().int().min(0).max(32_768).optional(),
    responseLength: z.enum(["concise", "balanced", "detailed"]).optional(),
    responseLanguage: z.string().trim().min(1).max(60).optional(),
    responseStyle: z.enum(["neutral", "technical", "academic", "executive"]).optional(),
    systemInstruction: z.string().max(8000).optional(),
    structuredOutput: z.boolean().optional(),
    streaming: z.boolean().optional(),
    allowFallback: z.boolean().optional(),
  })
  .strict();

export const ConversationCreateSchema = z.object({
  id: z.string().trim().min(3).max(80).optional(),
  workspaceId: z.string().trim().min(3).max(80).optional(),
  projectId: z.string().trim().min(3).max(80).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  workflowMode: z.enum(["chat", "planning", "research"]).optional().default("chat"),
  searchMode: z.enum(["pro", "deep", "corpus"]).optional().default("pro"),
  selectedModel: z.string().trim().min(1).max(140).optional().default("auto"),
  systemInstruction: z.string().max(8000).optional(),
  generationSettings: GenerationPreferencesPatchSchema.optional(),
});

export const ConversationUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    archived: z.boolean().optional(),
    workspaceId: z.string().trim().min(3).max(80).optional().nullable(),
    projectId: z.string().trim().min(3).max(80).optional().nullable(),
    workflowMode: z.enum(["chat", "planning", "research"]).optional(),
    searchMode: z.enum(["pro", "deep", "corpus"]).optional(),
    selectedModel: z.string().trim().min(1).max(140).optional(),
    systemInstruction: z.string().max(8000).optional(),
    generationSettings: GenerationPreferencesPatchSchema.optional(),
    activeBranchId: z.string().trim().min(1).max(80).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one update field is required",
  });

export const MessageCreateSchema = z.object({
  id: z.string().trim().min(3).max(80).optional(),
  // Client may only submit user or assistant placeholder; system/tool messages are server-only
  role: z.enum(["user", "assistant"]),
  content: z.string().max(150_000),
  status: z
    .enum(["PENDING", "STREAMING", "COMPLETED", "FAILED", "CANCELLED"])
    .optional()
    .default("COMPLETED"),
  parentMessageId: z.string().trim().min(3).max(80).optional(),
  branchId: z.string().trim().min(3).max(80).optional(),
  workflowMode: z.enum(["chat", "planning", "research"]).optional(),
  model: z.string().trim().min(1).max(140).optional(),
  provider: z.string().trim().min(1).max(60).optional(),
  researchId: z.string().trim().min(3).max(120).optional(),
  errorMessage: z.string().max(1000).optional(),
});

export const MessageEditSchema = z.object({
  content: z.string().trim().min(1).max(150_000),
  branchId: z.string().trim().min(3).max(80).optional(),
});

export const ConversationBranchCreateSchema = z.object({
  parentMessageId: z.string().trim().min(3).max(80).optional(),
  branchId: z.string().trim().min(3).max(80).optional(),
  activate: z.boolean().optional().default(true),
});

export const LegacyHistoryImportSchema = z.object({
  items: z
    .array(
      z.object({
        legacyId: z.string().trim().min(1).max(120),
        query: z.string().trim().min(1).max(4000),
        workflowMode: z.enum(["chat", "planning", "research"]).optional().default("chat"),
        searchMode: z.enum(["pro", "deep", "corpus"]).optional().default("pro"),
        model: z.string().trim().min(1).max(140).optional().default("auto"),
        researchId: z.string().trim().min(3).max(120).optional(),
        timestamp: z.number().int().positive().optional(),
        assistantOverview: z.string().max(150_000).optional(),
      })
    )
    .max(50),
});

export const AppSettingsPatchSchema = z
  .object({
    theme: z.enum(["system", "dark", "light"]).optional(),
    defaultProvider: z.union([z.literal("auto"), ProviderIdSchema]).optional(),
    defaultModel: z.string().trim().min(1).max(140).optional(),
    defaultWorkflowMode: z.enum(["chat", "planning", "research"]).optional(),
    defaultWebSearchEnabled: z.boolean().optional(),
    generation: GenerationPreferencesPatchSchema.optional(),
    favoriteModels: z.array(z.string().trim().min(1).max(160)).max(100).optional(),
    recentModels: z.array(z.string().trim().min(1).max(160)).max(40).optional(),
    research: z
      .object({
        defaultSearchMode: z.enum(["pro", "deep", "corpus"]).optional(),
        maxRounds: z.number().int().min(1).max(3).optional(),
        includeAcademicSources: z.boolean().optional(),
        defaultPreset: z.enum(RESEARCH_PRESET_IDS).optional(),
        defaultReportFormat: z.enum(RESEARCH_REPORT_FORMATS).optional(),
        defaultCitationStyle: z.enum(CITATION_FORMAT_STYLES).optional(),
        sourceQualityPreference: z.enum(["balanced", "primary_first", "academic_only"]).optional(),
      })
      .optional(),
    conversation: z
      .object({
        autoGenerateTitles: z.boolean().optional(),
        sendOnEnter: z.boolean().optional(),
        showTimestamps: z.boolean().optional(),
      })
      .optional(),
    accessibility: z
      .object({
        reduceMotion: z.boolean().optional(),
        highContrastBorders: z.boolean().optional(),
      })
      .optional(),
    ui: z
      .object({
        sidebarDefaultOpen: z.boolean().optional(),
        compactDensity: z.boolean().optional(),
        showStepsByDefault: z.boolean().optional(),
      })
      .optional(),
  })
  .strict();

export const ProviderConfigUpsertSchema = z
  .object({
    providerId: ProviderIdSchema,
    displayName: z.string().trim().min(1).max(100).optional(),
    baseUrl: z.string().trim().max(500).optional(),
    apiKey: z.string().trim().max(500).optional(),
    clearApiKey: z.boolean().optional(),
    enabled: z.boolean().optional().default(true),
    isDefault: z.boolean().optional().default(false),
    customModels: z.array(z.string().trim().min(1).max(160)).max(100).optional(),
  })
  .strict();

export const ProviderConfigPatchSchema = z
  .object({
    displayName: z.string().trim().min(1).max(100).optional(),
    baseUrl: z.string().trim().max(500).optional().nullable(),
    apiKey: z.string().trim().max(500).optional(),
    clearApiKey: z.boolean().optional(),
    enabled: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    customModels: z.array(z.string().trim().min(1).max(160)).max(100).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one update field is required",
  });

export const CustomModelRegisterSchema = z
  .object({
    providerId: ProviderIdSchema,
    modelId: z.string().trim().min(1).max(160),
    displayName: z.string().trim().min(1).max(160).optional(),
    contextWindow: z.number().int().min(512).max(2_000_000).optional().nullable(),
    maxOutputTokens: z.number().int().min(64).max(200_000).optional().nullable(),
    supportsVision: z.boolean().optional(),
    supportsTools: z.boolean().optional(),
    supportsJson: z.boolean().optional(),
    supportsReasoning: z.boolean().optional(),
  })
  .strict();

export const PromptCategorySchema = z.enum(PROMPT_CATEGORIES);

export const PromptTemplateCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(140),
    description: z.string().trim().max(400).optional().default(""),
    category: PromptCategorySchema.optional().default("General assistant"),
    templateText: z.string().trim().min(1).max(24_000),
    systemInstruction: z.string().max(8000).optional(),
    isFavorite: z.boolean().optional().default(false),
  })
  .strict();

export const PromptTemplateUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(140).optional(),
    description: z.string().trim().max(400).optional(),
    category: PromptCategorySchema.optional(),
    templateText: z.string().trim().min(1).max(24_000).optional(),
    systemInstruction: z.string().max(8000).optional().nullable(),
    isFavorite: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one prompt update field is required",
  });

export function mergeAppSettings(
  base: AppSettings,
  patch?: AppSettingsPatch | Partial<AppSettings>
): AppSettings {
  if (!patch) return base;
  return {
    theme: patch.theme ?? base.theme,
    defaultProvider: patch.defaultProvider ?? base.defaultProvider,
    defaultModel: patch.defaultModel ?? base.defaultModel,
    defaultWorkflowMode: patch.defaultWorkflowMode ?? base.defaultWorkflowMode,
    defaultWebSearchEnabled: patch.defaultWebSearchEnabled ?? base.defaultWebSearchEnabled,
    generation: {
      ...DEFAULT_GENERATION_PREFERENCES,
      ...(base.generation ?? {}),
      ...(patch.generation ?? {}),
    },
    favoriteModels: patch.favoriteModels ?? base.favoriteModels ?? [],
    recentModels: patch.recentModels ?? base.recentModels ?? [],
    research: {
      ...base.research,
      ...(patch.research ?? {}),
    },
    conversation: {
      ...base.conversation,
      ...(patch.conversation ?? {}),
    },
    accessibility: {
      ...base.accessibility,
      ...(patch.accessibility ?? {}),
    },
    ui: {
      ...base.ui,
      ...(patch.ui ?? {}),
    },
  };
}

// ── Phase 3 Research Schemas ────────────────────────────────────

export const ResearchConfigOverridesSchema = z
  .object({
    preset: z.enum(RESEARCH_PRESET_IDS).optional(),
    searchMode: z.enum(["pro", "deep", "corpus"]).optional(),
    sourceMode: z.enum(["web", "documents", "hybrid"]).optional(),
    maxRounds: z.number().int().min(1).max(4).optional(),
    maxSearchQueries: z.number().int().min(1).max(30).optional(),
    maxCrawlAttempts: z.number().int().min(0).max(60).optional(),
    maxSelectedSources: z.number().int().min(1).max(40).optional(),
    maxSourcesPerDomain: z.number().int().min(1).max(10).optional(),
    maxModelCalls: z.number().int().min(1).max(40).optional(),
    maxTokenBudget: z.number().int().min(1000).max(250_000).optional(),
    maxDurationMs: z.number().int().min(10_000).max(600_000).optional(),
    crawlConcurrency: z.number().int().min(1).max(3).optional(),
    reportFormat: z.enum(RESEARCH_REPORT_FORMATS).optional(),
    reportLength: z.enum(["concise", "standard", "comprehensive"]).optional(),
    citationStyle: z.enum(CITATION_FORMAT_STYLES).optional(),
    sourceQualityPreference: z.enum(["balanced", "primary_first", "academic_only"]).optional(),
    language: z.string().trim().min(1).max(40).optional(),
    geographicFocus: z.string().trim().max(100).optional(),
    dateFrom: z.string().trim().max(40).optional(),
    dateTo: z.string().trim().max(40).optional(),
    preferredDomains: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    excludedDomains: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    includeAcademicSources: z.boolean().optional(),
    stageModels: z.record(z.string().trim().min(1).max(40), z.string().trim().min(1).max(160)).optional(),
  })
  .strict();

export const ResearchIntakeSchema = z
  .object({
    title: z.string().trim().max(200).optional(),
    question: z.string().trim().min(3).max(4000),
    objective: z.string().trim().max(1500).optional(),
    scope: z.string().trim().max(1500).optional(),
    constraints: z.array(z.string().trim().min(1).max(400)).max(20).optional(),
    audience: z.string().trim().max(200).optional(),
    outputLanguage: z.string().trim().max(40).optional(),
    reportFormat: z.enum(RESEARCH_REPORT_FORMATS).optional(),
    geographicFocus: z.string().trim().max(100).optional(),
    dateFrom: z.string().trim().max(40).optional(),
    dateTo: z.string().trim().max(40).optional(),
    preset: z.enum(RESEARCH_PRESET_IDS).optional().default("standard"),
    sourceMode: z.enum(["web", "documents", "hybrid"]).optional(),
    preferredDomains: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    excludedDomains: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    manualUrls: z.array(z.string().trim().min(8).max(1500)).max(15).optional(),
    attachmentIds: z.array(z.string().trim().min(3).max(120)).max(20).optional(),
    instructions: z.string().trim().max(4000).optional(),
    clarificationAnswers: z.record(z.string().trim().min(1).max(80), z.string().trim().max(1000)).optional(),
    skippedClarification: z.boolean().optional(),
    configOverrides: ResearchConfigOverridesSchema.optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    conversationId: z.string().trim().min(3).max(80).optional(),
    createDraft: z.boolean().optional().default(true),
  })
  .strict();

export const PlanTaskDraftSchema = z.object({
  id: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(240),
  description: z.string().trim().max(1200).default(""),
  taskType: z.enum(["search", "document", "verification", "synthesis", "follow_up"]),
  questionId: z.string().trim().max(80).optional(),
  expectedSourceTypes: z.array(z.string().trim().min(1).max(60)).max(10).default(["web"]),
  dependsOn: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  queries: z.array(z.string().trim().min(1).max(400)).max(8).default([]),
  priority: z.number().int().min(1).max(100).default(50),
});

export const EditableResearchPlanSchema = z.object({
  objective: z.string().trim().min(1).max(2000),
  scope: z.string().trim().max(2000).default(""),
  methodology: z.string().trim().max(2000).default(""),
  language: z.string().trim().max(40).default("auto"),
  constraints: z.array(z.string().trim().min(1).max(400)).max(20).default([]),
  expectedDeliverables: z.array(z.string().trim().min(1).max(400)).max(20).default([]),
  reportSections: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  completionCriteria: z.array(z.string().trim().min(1).max(400)).max(20).default([]),
  sourcePreferences: z.array(z.string().trim().min(1).max(200)).max(20).default([]),
  subQuestions: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        question: z.string().trim().min(1).max(600),
        priority: z.number().int().min(1).max(100),
        required: z.boolean(),
        queries: z.array(z.string().trim().min(1).max(400)).max(10),
      })
    )
    .max(20),
  tasks: z.array(PlanTaskDraftSchema).min(1).max(40),
  config: ResearchConfigOverridesSchema.optional(),
});

export const PlanDraftPatchSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    plan: EditableResearchPlanSchema.optional(),
    revisionPrompt: z.string().trim().min(3).max(2000).optional(),
    status: z.enum(["DRAFT", "AWAITING_APPROVAL", "CANCELLED"]).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one plan update field is required",
  });

export const PlanApproveSchema = z
  .object({
    startExecution: z.boolean().optional().default(true),
    model: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export const AnnotationUpsertSchema = z
  .object({
    targetType: z.enum(["run", "source", "evidence", "claim"]),
    targetId: z.string().trim().min(1).max(120),
    bookmarked: z.boolean().optional(),
    inclusionState: z.enum(["included", "excluded"]).optional(),
    note: z.string().max(4000).optional(),
    archived: z.boolean().optional(),
  })
  .strict();

export const ManualSourceAddSchema = z
  .object({
    url: z.string().trim().min(8).max(2000),
    title: z.string().trim().max(300).optional(),
    note: z.string().trim().max(1000).optional(),
    sourceType: z.enum(["web", "academic", "documentation", "manual"]).optional(),
  })
  .strict();

export const ReportVersionCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    markdown: z.string().trim().min(1).max(250_000).optional(),
    reportFormat: z.enum(RESEARCH_REPORT_FORMATS).optional(),
    citationStyle: z.enum(CITATION_FORMAT_STYLES).optional(),
    changeNote: z.string().trim().max(400).optional(),
    restoreVersionId: z.string().trim().min(3).max(120).optional(),
    regenerateSection: z.string().trim().min(1).max(200).optional(),
    sectionInstruction: z.string().trim().max(1000).optional(),
  })
  .strict();

export const FollowUpRequestSchema = z
  .object({
    question: z.string().trim().min(3).max(4000),
    mode: z.enum(["evidence_only", "new_research"]).optional().default("evidence_only"),
    preset: z.enum(RESEARCH_PRESET_IDS).optional(),
    model: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

// ── Phase 4 Workspace & Project Schemas ────────────────────────

export const WorkspacePreferencesSchema = z
  .object({
    defaultInstructions: z.string().max(8000).optional(),
    defaultProvider: z.string().trim().max(80).optional(),
    defaultModel: z.string().trim().max(160).optional(),
    defaultPreset: z.enum(RESEARCH_PRESET_IDS).optional(),
    defaultCitationStyle: z.enum(CITATION_FORMAT_STYLES).optional(),
    defaultReportFormat: z.enum(RESEARCH_REPORT_FORMATS).optional(),
    defaultLanguage: z.string().trim().max(40).optional(),
  })
  .strict();

export const WorkspaceCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(1000).optional().default(""),
    workspaceType: z.enum(WORKSPACE_TYPES).optional().default("personal"),
    icon: z.string().trim().min(1).max(40).optional().default("briefcase"),
    color: z.string().trim().min(1).max(32).optional().default("#3b82f6"),
    isDefault: z.boolean().optional().default(false),
    preferences: WorkspacePreferencesSchema.optional().default({}),
  })
  .strict();

export const WorkspaceUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(1000).optional(),
    workspaceType: z.enum(WORKSPACE_TYPES).optional(),
    icon: z.string().trim().min(1).max(40).optional(),
    color: z.string().trim().min(1).max(32).optional(),
    favorite: z.boolean().optional(),
    isDefault: z.boolean().optional(),
    archived: z.boolean().optional(),
    preferences: WorkspacePreferencesSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one workspace update field is required",
  });

export const ProjectInstructionsSchema = z
  .object({
    objective: z.string().max(2000).optional(),
    purpose: z.string().max(2000).optional(),
    background: z.string().max(4000).optional(),
    responseLanguage: z.string().max(40).optional(),
    responseStyle: z.enum(["neutral", "technical", "academic", "executive"]).optional(),
    preferredReportStructure: z.string().max(1000).optional(),
    terminologyPreferences: z.string().max(1000).optional(),
    domainInstructions: z.string().max(3000).optional(),
    sourcePreferences: z.string().max(1500).optional(),
    researchConstraints: z.string().max(2000).optional(),
    customInstructions: z.string().max(8000).optional(),
  })
  .strict();

export const ProjectAiPreferencesSchema = z
  .object({
    preferredProvider: z.string().trim().max(80).optional(),
    preferredModel: z.string().trim().max(160).optional(),
    routingStrategy: RoutingStrategySchema.optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().min(64).max(65_536).optional(),
    reasoningEffort: z.enum(["none", "low", "medium", "high"]).optional(),
    responseLanguage: z.string().max(40).optional(),
    responseLength: z.enum(["concise", "balanced", "detailed"]).optional(),
    responseStyle: z.enum(["neutral", "technical", "academic", "executive"]).optional(),
  })
  .strict();

export const ProjectResearchPreferencesSchema = z
  .object({
    defaultPreset: z.enum(RESEARCH_PRESET_IDS).optional(),
    preferredDepth: z.enum(["pro", "deep", "corpus"]).optional(),
    maxRounds: z.number().int().min(1).max(3).optional(),
    maxSearchQueries: z.number().int().min(1).max(20).optional(),
    maxSelectedSources: z.number().int().min(0).max(30).optional(),
    maxCrawlAttempts: z.number().int().min(0).max(45).optional(),
    sourceMode: z.enum(["web", "documents", "hybrid"]).optional(),
    preferredDomains: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    excludedDomains: z.array(z.string().trim().min(1).max(120)).max(25).optional(),
    citationStyle: z.enum(CITATION_FORMAT_STYLES).optional(),
    reportFormat: z.enum(RESEARCH_REPORT_FORMATS).optional(),
    reportLength: z.enum(["concise", "standard", "comprehensive"]).optional(),
    researchLanguage: z.string().trim().max(40).optional(),
    includeAcademicSources: z.boolean().optional(),
  })
  .strict();

export const ProjectContextPreferencesSchema = z
  .object({
    includeProjectInstructions: z.boolean().optional(),
    includeWorkspaceInstructions: z.boolean().optional(),
    selectedAttachmentIds: z.array(z.string().trim().min(3).max(120)).max(30).optional(),
    selectedNoteIds: z.array(z.string().trim().min(3).max(120)).max(30).optional(),
    selectedSourceIds: z.array(z.string().trim().min(3).max(120)).max(30).optional(),
    selectedResearchIds: z.array(z.string().trim().min(3).max(120)).max(20).optional(),
  })
  .strict();

export const ProjectKnowledgePreferencesSchema = z
  .object({
    defaultKnowledgeBaseIds: z.array(z.string().trim().min(3).max(80)).max(16).optional(),
    defaultRetrievalStrategy: z.enum(RETRIEVAL_STRATEGIES).optional(),
    embeddingProvider: z.string().trim().max(80).optional(),
    embeddingModel: z.string().trim().max(160).optional(),
    autoIndexProjectNotes: z.boolean().optional(),
  })
  .strict();

export const ProjectAgentPolicySchema = z
  .object({
    defaultAgentId: z.string().trim().min(3).max(80).optional(),
    allowedToolNames: z.array(z.string().trim().min(1).max(120)).max(64).optional(),
    defaultSkillIds: z.array(z.string().trim().min(3).max(80)).max(24).optional(),
    connectorScopes: z.array(z.string().trim().min(1).max(80)).max(24).optional(),
    allowedConnectorIds: z.array(z.string().trim().min(3).max(80)).max(24).optional(),
    allowedMcpServerIds: z.array(z.string().trim().min(3).max(80)).max(24).optional(),
    allowDelegation: z.boolean().optional(),
    maxDelegationDepth: z.number().int().min(0).max(3).optional(),
    requireApprovalForWrites: z.boolean().optional(),
    maxToolCallsPerRun: z.number().int().min(0).max(40).optional(),
  })
  .strict();

export const ProjectSettingsPatchSchema = z
  .object({
    instructions: ProjectInstructionsSchema.optional(),
    ai: ProjectAiPreferencesSchema.optional(),
    research: ProjectResearchPreferencesSchema.optional(),
    context: ProjectContextPreferencesSchema.optional(),
    knowledge: ProjectKnowledgePreferencesSchema.optional(),
    agents: ProjectAgentPolicySchema.optional(),
  })
  .strict();

export const ProjectCreateSchema = z
  .object({
    workspaceId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1500).optional().default(""),
    icon: z.string().trim().min(1).max(40).optional().default("folder"),
    color: z.string().trim().min(1).max(32).optional().default("#3b82f6"),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    templateId: z.string().trim().min(1).max(80).optional(),
    instructions: ProjectInstructionsSchema.optional(),
    settings: ProjectSettingsPatchSchema.optional(),
  })
  .strict();

export const ProjectUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(1500).optional(),
    icon: z.string().trim().min(1).max(40).optional(),
    color: z.string().trim().min(1).max(32).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    status: z.enum(PROJECT_STATUSES).optional(),
    favorite: z.boolean().optional(),
    pinned: z.boolean().optional(),
    archived: z.boolean().optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    settings: ProjectSettingsPatchSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one project update field is required",
  });

export const ProjectDuplicateSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    includeNotes: z.boolean().optional().default(true),
    includeSources: z.boolean().optional().default(true),
    includeFolders: z.boolean().optional().default(true),
    includeFileRefs: z.boolean().optional().default(true),
  })
  .strict();

export const ProjectFolderCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    parentFolderId: z.string().trim().min(3).max(80).optional().nullable(),
    sortOrder: z.number().int().min(0).max(10_000).optional().default(0),
  })
  .strict();

export const ProjectFolderUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    parentFolderId: z.string().trim().min(3).max(80).optional().nullable(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

export const ProjectFileAttachSchema = z
  .object({
    attachmentId: z.string().trim().min(3).max(120),
    folderId: z.string().trim().min(3).max(80).optional().nullable(),
    displayName: z.string().trim().min(1).max(200).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(15).optional().default([]),
  })
  .strict();

export const ProjectFilePatchSchema = z
  .object({
    folderId: z.string().trim().min(3).max(80).optional().nullable(),
    displayName: z.string().trim().min(1).max(200).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
  })
  .strict();

export const ProjectNoteCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    contentMarkdown: z.string().max(200_000).optional().default(""),
    folderId: z.string().trim().min(3).max(80).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    pinned: z.boolean().optional().default(false),
    favorite: z.boolean().optional().default(false),
    linkedSourceId: z.string().trim().min(3).max(120).optional(),
    linkedResearchId: z.string().trim().min(3).max(120).optional(),
  })
  .strict();

export const ProjectNoteUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    contentMarkdown: z.string().max(200_000).optional(),
    folderId: z.string().trim().min(3).max(80).optional().nullable(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    pinned: z.boolean().optional(),
    favorite: z.boolean().optional(),
    linkedSourceId: z.string().trim().min(3).max(120).optional().nullable(),
    linkedResearchId: z.string().trim().min(3).max(120).optional().nullable(),
  })
  .strict();

export const ProjectSourceCreateSchema = z
  .object({
    url: z.string().trim().min(8).max(2000),
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().trim().max(2000).optional().default(""),
    sourceType: z.string().trim().min(1).max(60).optional().default("manual"),
    folderId: z.string().trim().min(3).max(80).optional().nullable(),
    researchId: z.string().trim().min(3).max(120).optional(),
    conversationId: z.string().trim().min(3).max(120).optional(),
    author: z.string().trim().max(200).optional(),
    publishedAt: z.string().trim().max(60).optional(),
    annotation: z.string().max(4000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    bookmarked: z.boolean().optional().default(true),
  })
  .strict();

export const ProjectSourceUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(300).optional(),
    description: z.string().trim().max(2000).optional(),
    folderId: z.string().trim().min(3).max(80).optional().nullable(),
    annotation: z.string().max(4000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    bookmarked: z.boolean().optional(),
  })
  .strict();

export const ProjectCollectionCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1000).optional().default(""),
  })
  .strict();

export const ProjectCollectionUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(1000).optional(),
  })
  .strict();

export const ProjectCollectionItemAddSchema = z
  .object({
    itemType: z.enum(COLLECTION_ITEM_TYPES),
    itemId: z.string().trim().min(1).max(120),
    title: z.string().trim().min(1).max(300).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();

export const ProjectTemplateCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(600).optional().default(""),
    icon: z.string().trim().min(1).max(40).optional().default("folder"),
    color: z.string().trim().min(1).max(32).optional().default("#3b82f6"),
    tags: z.array(z.string().trim().min(1).max(40)).max(15).optional().default([]),
    defaultPreset: z.enum(RESEARCH_PRESET_IDS).optional().default("standard"),
    instructions: ProjectInstructionsSchema.optional().default({}),
    defaultFolders: z.array(z.string().trim().min(1).max(80)).max(12).optional().default([]),
  })
  .strict();

export const ProjectImportSchema = z
  .object({
    workspaceId: z.string().trim().min(3).max(80).optional(),
    nameOverride: z.string().trim().min(1).max(160).optional(),
    bundle: z.object({
      schemaVersion: z.literal("resagent-project-v1"),
      project: z.object({
        name: z.string().trim().min(1).max(160),
        description: z.string().max(1500).optional().default(""),
        icon: z.string().max(40).optional().default("folder"),
        color: z.string().max(32).optional().default("#3b82f6"),
        tags: z.array(z.string().max(40)).max(20).optional().default([]),
        settings: ProjectSettingsPatchSchema.optional(),
      }),
      folders: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            parentFolderId: z.string().max(120).optional().nullable(),
            name: z.string().trim().min(1).max(120),
            sortOrder: z.number().int().optional().default(0),
          })
        )
        .max(200)
        .optional()
        .default([]),
      notes: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            folderId: z.string().max(120).optional().nullable(),
            title: z.string().trim().min(1).max(200),
            contentMarkdown: z.string().max(200_000).optional().default(""),
            tags: z.array(z.string().max(40)).max(20).optional().default([]),
            pinned: z.boolean().optional().default(false),
            favorite: z.boolean().optional().default(false),
          })
        )
        .max(200)
        .optional()
        .default([]),
      savedSources: z
        .array(
          z.object({
            id: z.string().min(1).max(120),
            folderId: z.string().max(120).optional().nullable(),
            url: z.string().trim().min(8).max(2000),
            title: z.string().trim().min(1).max(300),
            description: z.string().max(2000).optional().default(""),
            sourceType: z.string().max(60).optional().default("manual"),
            domain: z.string().max(200).optional().default(""),
            author: z.string().max(200).optional(),
            publishedAt: z.string().max(60).optional(),
            annotation: z.string().max(4000).optional(),
            tags: z.array(z.string().max(40)).max(20).optional().default([]),
            bookmarked: z.boolean().optional().default(false),
          })
        )
        .max(300)
        .optional()
        .default([]),
      collections: z
        .array(
          z.object({
            id: z.string().min(1).max(120).optional(),
            name: z.string().trim().min(1).max(160),
            description: z.string().max(1000).optional().default(""),
            items: z
              .array(
                z.object({
                  itemType: z.enum(COLLECTION_ITEM_TYPES),
                  itemId: z.string().min(1).max(120),
                  title: z.string().max(300).optional().default(""),
                  note: z.string().max(2000).optional(),
                  sortOrder: z.number().int().optional().default(0),
                })
              )
              .max(500)
              .optional()
              .default([]),
          })
        )
        .max(100)
        .optional()
        .default([]),
    }),
  })
  .strict();

// ── Phase 5: Knowledge & Memory Schemas ───────────────────────

export const KnowledgeEmbeddingConfigSchema = z
  .object({
    providerId: z.string().trim().min(1).max(80).optional(),
    modelId: z.string().trim().min(1).max(160).optional(),
    dimensions: z.number().int().min(32).max(4096).optional(),
    autoGenerate: z.boolean().optional(),
    batchSize: z.number().int().min(1).max(64).optional(),
  })
  .strict();

export const KnowledgeRetrievalConfigSchema = z
  .object({
    defaultStrategy: z.enum(RETRIEVAL_STRATEGIES).optional(),
    topK: z.number().int().min(1).max(30).optional(),
    minScore: z.number().min(0).max(1).optional(),
    neighborWindow: z.number().int().min(0).max(3).optional(),
    diversifyByDocument: z.boolean().optional(),
    maxChunksPerDocument: z.number().int().min(1).max(10).optional(),
    rerankMode: z.enum(["deterministic", "none", "external_optional"]).optional(),
  })
  .strict();

export const KnowledgeIngestionConfigSchema = z
  .object({
    targetChunkTokens: z.number().int().min(80).max(1500).optional(),
    maxChunkTokens: z.number().int().min(120).max(2000).optional(),
    overlapTokens: z.number().int().min(0).max(300).optional(),
    minChunkTokens: z.number().int().min(10).max(200).optional(),
  })
  .strict();

export const KnowledgeBaseCreateSchema = z
  .object({
    scope: z.enum(KNOWLEDGE_SCOPES).optional().default("personal"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(1500).optional().default(""),
    icon: z.string().trim().min(1).max(40).optional().default("database"),
    color: z.string().trim().min(1).max(32).optional().default("#6366f1"),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    embeddingConfig: KnowledgeEmbeddingConfigSchema.optional(),
    retrievalConfig: KnowledgeRetrievalConfigSchema.optional(),
    ingestionConfig: KnowledgeIngestionConfigSchema.optional(),
  })
  .strict();

export const KnowledgeBaseUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(1500).optional(),
    icon: z.string().trim().min(1).max(40).optional(),
    color: z.string().trim().min(1).max(32).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    favorite: z.boolean().optional(),
    archived: z.boolean().optional(),
    embeddingConfig: KnowledgeEmbeddingConfigSchema.optional(),
    retrievalConfig: KnowledgeRetrievalConfigSchema.optional(),
    ingestionConfig: KnowledgeIngestionConfigSchema.optional(),
    action: z.enum(["duplicate", "reindex"]).optional(),
    duplicateName: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export const KnowledgeDocumentIngestSchema = z
  .object({
    sourceType: z.enum(KNOWLEDGE_SOURCE_TYPES),
    title: z.string().trim().min(1).max(240).optional(),
    fileName: z.string().trim().min(1).max(200).optional(),
    mimeType: z.string().trim().max(120).optional(),
    contentText: z.string().max(180_000).optional(),
    attachmentId: z.string().trim().min(3).max(80).optional(),
    noteId: z.string().trim().min(3).max(80).optional(),
    savedSourceId: z.string().trim().min(3).max(80).optional(),
    researchId: z.string().trim().min(3).max(80).optional(),
    evidenceId: z.string().trim().min(3).max(80).optional(),
    sourceUrl: z.string().trim().min(8).max(2000).optional(),
    language: z.string().trim().max(40).optional(),
    pageCount: z.number().int().min(1).max(2000).optional(),
    truncated: z.boolean().optional(),
    generateEmbeddings: z.boolean().optional().default(false),
    allowPaidEmbedding: z.boolean().optional().default(false),
    replaceDocumentId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const KnowledgeDocumentUpdateSchema = z
  .object({
    documentId: z.string().trim().min(3).max(80),
    action: z.enum(["reindex", "generate_embeddings", "archive", "restore", "rename", "retry"]).optional(),
    title: z.string().trim().min(1).max(240).optional(),
    contentText: z.string().max(180_000).optional(),
    allowPaidEmbedding: z.boolean().optional().default(false),
  })
  .strict();

export const KnowledgeSearchSchema = z
  .object({
    query: z.string().trim().min(1).max(2000),
    kbIds: z.array(z.string().trim().min(3).max(80)).max(25).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    documentIds: z.array(z.string().trim().min(3).max(80)).max(40).optional(),
    strategy: z.enum(RETRIEVAL_STRATEGIES).optional().default("auto"),
    topK: z.number().int().min(1).max(30).optional().default(6),
    minScore: z.number().min(0).max(1).optional().default(0),
    sourceType: z.enum(KNOWLEDGE_SOURCE_TYPES).optional(),
    language: z.string().trim().max(40).optional(),
    dateFrom: z.string().trim().max(40).optional(),
    dateTo: z.string().trim().max(40).optional(),
    includeArchived: z.boolean().optional().default(false),
    rerankMode: z.enum(["deterministic", "none", "external_optional"]).optional().default("deterministic"),
    allowPaidEmbeddingQuery: z.boolean().optional().default(false),
  })
  .strict();

export const KnowledgeAnalysisOperationSchema = z
  .object({
    operation: z.enum(KNOWLEDGE_ANALYSIS_OPERATIONS),
    kbIds: z.array(z.string().trim().min(3).max(80)).min(1).max(12),
    documentIds: z.array(z.string().trim().min(3).max(80)).max(25).optional(),
    focusPrompt: z.string().trim().max(2000).optional(),
    model: z.string().trim().min(1).max(160).optional().default("auto"),
    allowPaidModel: z.boolean().optional().default(false),
    ragMode: z.enum(RAG_MODES).optional().default("multi_document_synthesis"),
  })
  .strict();

export const MemoryPreferencesSchema = z
  .object({
    memoryEnabled: z.boolean().optional(),
    projectMemoryEnabled: z.boolean().optional(),
    autoSuggestEnabled: z.boolean().optional(),
    defaultRetentionDays: z.number().int().min(1).max(3650).nullable().optional(),
    preferredEmbeddingProvider: z.string().trim().max(80).nullable().optional(),
    preferredEmbeddingModel: z.string().trim().max(160).nullable().optional(),
  })
  .strict();

export const MemoryCreateSchema = z
  .object({
    scope: z.enum(MEMORY_SCOPES).optional().default("personal"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    agentId: z.string().trim().min(3).max(80).optional(),
    conversationId: z.string().trim().min(3).max(80).optional(),
    category: z.enum(MEMORY_CATEGORIES),
    content: z.string().trim().min(2).max(2000),
    origin: z.enum(MEMORY_ORIGINS).optional().default("USER_CREATED"),
    pinned: z.boolean().optional().default(false),
    expiresInDays: z.number().int().min(1).max(3650).optional(),
    conflictGroupId: z.string().trim().min(2).max(120).optional(),
    supersedesId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const MemoryUpdateSchema = z
  .object({
    content: z.string().trim().min(2).max(2000).optional(),
    category: z.enum(MEMORY_CATEGORIES).optional(),
    pinned: z.boolean().optional(),
    status: z.enum(MEMORY_STATUSES).optional(),
    reviewState: z.enum(["confirmed", "pending_review", "rejected"]).optional(),
    expiresInDays: z.number().int().min(1).max(3650).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one memory update field is required",
  });

export const MemorySuggestionActionSchema = z
  .object({
    action: z.enum(["suggest", "accept", "reject", "clear_scope"]),
    scope: z.enum(MEMORY_SCOPES).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    conversationId: z.string().trim().min(3).max(80).optional(),
    category: z.enum(MEMORY_CATEGORIES).optional(),
    content: z.string().trim().min(2).max(2000).optional(),
    memoryId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const ConversationSummaryRequestSchema = z
  .object({
    branchId: z.string().trim().min(2).max(80).optional().default("main"),
    summaryMarkdown: z.string().trim().min(4).max(16_000).optional(),
    useAi: z.boolean().optional().default(false),
    model: z.string().trim().min(1).max(160).optional().default("auto"),
    forceRefresh: z.boolean().optional().default(false),
  })
  .strict();

// ── Phase 6: Agents, Skills, Tools, Approvals & Workflows ──────

export const AgentInstructionsSchema = z
  .object({
    role: z.string().trim().min(1).max(400),
    objective: z.string().trim().min(1).max(1200),
    customInstructions: z.string().trim().max(12_000).default(""),
    responseStyle: z.enum(["neutral", "technical", "academic", "executive"]).optional(),
    responseLanguage: z.string().trim().max(40).optional(),
    outputStructure: z.string().trim().max(1000).optional(),
    domainRequirements: z.string().trim().max(2000).optional(),
  })
  .strict();

export const AgentAiConfigSchema = z
  .object({
    preferredProvider: z.string().trim().max(60).optional(),
    preferredModel: z.string().trim().max(160).optional(),
    routingStrategy: RoutingStrategySchema.optional(),
    temperature: z.number().min(0).max(2).optional(),
    maxOutputTokens: z.number().int().min(64).max(32_768).optional(),
    reasoningEffort: z.enum(["none", "low", "medium", "high"]).optional(),
    structuredOutput: z.boolean().optional(),
  })
  .strict();

export const AgentKnowledgeConfigSchema = z
  .object({
    enabled: z.boolean().default(true),
    allowedKbIds: z.array(z.string().trim().min(3).max(80)).max(20).default([]),
    includeProjectResources: z.boolean().default(true),
    retrievalStrategy: z.enum(RETRIEVAL_STRATEGIES).optional().default("auto"),
  })
  .strict();

export const AgentMemoryConfigSchema = z
  .object({
    mode: z.enum(["none", "personal", "project", "agent", "all_authorized"]).default("project"),
    allowPersonalMemory: z.boolean().default(false),
    allowProjectMemory: z.boolean().default(true),
    allowAgentMemory: z.boolean().default(true),
    allowMemorySuggestions: z.boolean().default(false),
  })
  .strict();

export const AgentResearchConfigSchema = z
  .object({
    webSearchEnabled: z.boolean().default(true),
    deepResearchEnabled: z.boolean().default(false),
    defaultSearchMode: z.enum(["pro", "deep", "corpus"]).optional(),
    defaultPreset: z.enum(RESEARCH_PRESET_IDS).optional(),
  })
  .strict();

export const AgentLimitsSchema = z
  .object({
    maxSteps: z.number().int().min(1).max(24).default(8),
    maxModelCalls: z.number().int().min(1).max(24).default(8),
    maxToolCalls: z.number().int().min(0).max(40).default(12),
    maxDelegationDepth: z.number().int().min(0).max(3).default(1),
    maxDelegatedAgents: z.number().int().min(0).max(6).default(3),
    maxConcurrentDelegations: z.number().int().min(1).max(3).default(2),
    maxTokenBudget: z.number().int().min(512).max(128_000).default(24_000),
    maxDurationMs: z.number().int().min(2000).max(300_000).default(120_000),
    maxCostUsd: z.number().min(0).max(25).nullable().optional(),
  })
  .strict();

export const AgentApprovalPolicySchema = z
  .object({
    requireApprovalForLocalWrites: z.boolean().default(true),
    requireApprovalForExternalReads: z.boolean().default(false),
    requireApprovalForExternalWrites: z.boolean().default(true),
    requireApprovalForDestructive: z.boolean().default(true),
    allowDelegation: z.boolean().default(false),
    allowedDelegateAgentIds: z.array(z.string().trim().min(3).max(80)).max(20).default([]),
  })
  .strict();

export const AgentCreateSchema = z
  .object({
    scope: z.enum(AGENT_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(120),
    slug: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().min(1).max(800),
    icon: z.string().trim().min(1).max(40).optional().default("bot"),
    color: z.string().trim().min(1).max(32).optional().default("#3b82f6"),
    category: z.string().trim().min(1).max(60).optional().default("general"),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    instructions: AgentInstructionsSchema,
    aiConfig: AgentAiConfigSchema.optional().default({}),
    enabledTools: z.array(z.string().trim().min(1).max(80)).max(64).optional().default([]),
    enabledSkillIds: z.array(z.string().trim().min(3).max(80)).max(32).optional().default([]),
    knowledgeConfig: AgentKnowledgeConfigSchema.optional(),
    memoryConfig: AgentMemoryConfigSchema.optional(),
    researchConfig: AgentResearchConfigSchema.optional(),
    limits: AgentLimitsSchema.optional(),
    approvalPolicy: AgentApprovalPolicySchema.optional(),
    attachmentHandling: z.enum(["summary", "full_context", "knowledge_first"]).optional().default("summary"),
    status: z.enum(AGENT_STATUSES).optional().default("ACTIVE"),
    changeNote: z.string().trim().max(300).optional(),
  })
  .strict();

export const AgentUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().min(1).max(800).optional(),
    icon: z.string().trim().min(1).max(40).optional(),
    color: z.string().trim().min(1).max(32).optional(),
    category: z.string().trim().min(1).max(60).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    instructions: AgentInstructionsSchema.partial().optional(),
    aiConfig: AgentAiConfigSchema.optional(),
    enabledTools: z.array(z.string().trim().min(1).max(80)).max(64).optional(),
    enabledSkillIds: z.array(z.string().trim().min(3).max(80)).max(32).optional(),
    knowledgeConfig: AgentKnowledgeConfigSchema.partial().optional(),
    memoryConfig: AgentMemoryConfigSchema.partial().optional(),
    researchConfig: AgentResearchConfigSchema.partial().optional(),
    limits: AgentLimitsSchema.partial().optional(),
    approvalPolicy: AgentApprovalPolicySchema.partial().optional(),
    attachmentHandling: z.enum(["summary", "full_context", "knowledge_first"]).optional(),
    status: z.enum(AGENT_STATUSES).optional(),
    favorite: z.boolean().optional(),
    pinned: z.boolean().optional(),
    changeNote: z.string().trim().max(300).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one agent update field is required",
  });

export const AgentExecuteSchema = z
  .object({
    prompt: z.string().trim().min(1).max(16_000),
    conversationId: z.string().trim().min(3).max(80).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    skillIds: z.array(z.string().trim().min(3).max(80)).max(12).optional(),
    skillInputs: z.record(z.string(), z.unknown()).optional(),
    kbIds: z.array(z.string().trim().min(3).max(80)).max(16).optional(),
    modelOverride: z.string().trim().min(1).max(160).optional(),
    providerOverride: ProviderIdSchema.optional(),
    allowPaidModel: z.boolean().optional().default(false),
    mockMode: z.boolean().optional().default(false),
  })
  .strict();

export const AgentImportSchema = z
  .object({
    bundle: z.record(z.string(), z.unknown()),
    scope: z.enum(AGENT_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    activateImmediately: z.boolean().optional().default(false),
  })
  .strict();

export const SkillVariableSchema = z
  .object({
    name: z.string().trim().min(1).max(60).regex(/^[a-zA-Z0-9_]+$/),
    label: z.string().trim().min(1).max(120),
    type: z.enum(SKILL_VARIABLE_TYPES),
    required: z.boolean().default(true),
    description: z.string().trim().max(400).optional(),
    defaultValue: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
    enumOptions: z.array(z.string().trim().min(1).max(80)).max(30).optional(),
    placeholder: z.string().trim().max(200).optional(),
  })
  .strict();

export const SkillCreateSchema = z
  .object({
    scope: z.enum(SKILL_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(120),
    slug: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().min(1).max(800),
    category: z.string().trim().min(1).max(60).optional().default("general"),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
    instructionsMarkdown: z.string().trim().min(1).max(48_000),
    rawSkillMd: z.string().max(60_000).optional(),
    variables: z.array(SkillVariableSchema).max(24).optional().default([]),
    outputFormat: z.enum(["markdown", "json", "checklist", "report", "notes"]).optional().default("markdown"),
    outputSchemaSummary: z.string().trim().max(1500).optional(),
    requestedTools: z.array(z.string().trim().min(1).max(80)).max(32).optional().default([]),
    requiredCapabilities: z.array(z.string().trim().min(1).max(60)).max(16).optional().default([]),
    knowledgeRequired: z.boolean().optional().default(false),
    citationRequired: z.boolean().optional().default(false),
    executionConstraints: z.string().trim().max(2000).optional(),
    examples: z
      .array(
        z.object({
          input: z.record(z.string(), z.unknown()),
          expectedOutput: z.string().max(4000),
        })
      )
      .max(6)
      .optional()
      .default([]),
    status: z.enum(SKILL_STATUSES).optional().default("ACTIVE"),
    changeNote: z.string().trim().max(300).optional(),
  })
  .strict();

export const SkillUpdateSchema = SkillCreateSchema.partial().extend({
  favorite: z.boolean().optional(),
});

export const SkillImportPackageSchema = z
  .object({
    scope: z.enum(SKILL_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    rawSkillMd: z.string().trim().min(4).max(80_000),
    resources: z
      .array(
        z.object({
          relativePath: z.string().trim().min(1).max(200),
          contentText: z.string().max(64_000),
        })
      )
      .max(24)
      .optional()
      .default([]),
    previewOnly: z.boolean().optional().default(false),
    activateImmediately: z.boolean().optional().default(false),
  })
  .strict();

export const SkillExecuteSchema = z
  .object({
    skillId: z.string().trim().min(3).max(80),
    inputs: z.record(z.string(), z.unknown()).optional().default({}),
    agentId: z.string().trim().min(3).max(80).optional(),
    conversationId: z.string().trim().min(3).max(80).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    kbIds: z.array(z.string().trim().min(3).max(80)).max(12).optional(),
    modelOverride: z.string().trim().min(1).max(160).optional(),
    allowPaidModel: z.boolean().optional().default(false),
    mockMode: z.boolean().optional().default(false),
  })
  .strict();

export const ToolApprovalDecisionSchema = z
  .object({
    decision: z.enum(["approve", "deny"]),
    reason: z.string().trim().max(400).optional(),
    resumeExecution: z.boolean().optional().default(true),
  })
  .strict();

export const WorkflowConditionClauseSchema = z
  .object({
    field: z.string().trim().min(1).max(120),
    operator: z.enum(["equals", "not_equals", "contains", "gt", "lt", "truthy"]),
    value: z.union([z.string(), z.number(), z.boolean()]).optional(),
  })
  .strict();

export const WorkflowNodeSchema = z
  .object({
    id: z.string().trim().min(1).max(80),
    type: z.enum(WORKFLOW_NODE_TYPES),
    label: z.string().trim().min(1).max(160),
    agentId: z.string().trim().min(3).max(80).optional(),
    skillId: z.string().trim().min(3).max(80).optional(),
    toolId: z.string().trim().min(1).max(80).optional(),
    toolArgs: z.record(z.string(), z.unknown()).optional(),
    promptTemplate: z.string().max(8000).optional(),
    knowledgeKbIds: z.array(z.string().trim().min(3).max(80)).max(16).optional(),
    condition: WorkflowConditionClauseSchema.optional(),
    dependsOn: z.array(z.string().trim().min(1).max(80)).max(16).default([]),
    continueOnFailure: z.boolean().optional(),
  })
  .strict();

export const WorkflowCreateSchema = z
  .object({
    scope: z.enum(["PERSONAL", "WORKSPACE", "PROJECT"]).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(160),
    slug: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().min(1).max(1000),
    category: z.string().trim().min(1).max(60).optional().default("general"),
    nodes: z.array(WorkflowNodeSchema).min(1).max(24),
    edges: z
      .array(
        z.object({
          fromNodeId: z.string().trim().min(1).max(80),
          toNodeId: z.string().trim().min(1).max(80),
          when: z.enum(["always", "on_true", "on_false", "on_success"]).optional(),
        })
      )
      .max(64)
      .optional()
      .default([]),
    inputSchema: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(60),
          label: z.string().trim().min(1).max(120),
          required: z.boolean().default(true),
          defaultValue: z.string().max(2000).optional(),
        })
      )
      .max(16)
      .optional()
      .default([]),
    outputDefinition: z.string().trim().max(500).optional().default("Final aggregated markdown report"),
    policy: z
      .object({
        orchestrationMode: z.enum(WORKFLOW_ORCHESTRATION_MODES).default("SEQUENTIAL"),
        maxParallelNodes: z.number().int().min(1).max(4).default(2),
        maxSteps: z.number().int().min(1).max(32).default(16),
        maxTokenBudget: z.number().int().min(1024).max(128_000).default(32_000),
        stopOnFirstError: z.boolean().default(true),
      })
      .strict()
      .optional(),
    status: z.enum(["DRAFT", "ACTIVE", "ARCHIVED"]).optional().default("ACTIVE"),
  })
  .strict();

export const WorkflowUpdateSchema = WorkflowCreateSchema.partial();

export const WorkflowExecuteSchema = z
  .object({
    inputs: z.record(z.string(), z.unknown()).optional().default({}),
    conversationId: z.string().trim().min(3).max(80).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    allowPaidModel: z.boolean().optional().default(false),
    mockMode: z.boolean().optional().default(false),
  })
  .strict();

export const WorkflowImportSchema = z
  .object({
    bundle: z.record(z.string(), z.unknown()),
    scope: z.enum(["PERSONAL", "WORKSPACE", "PROJECT"]).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const ExecutionActionSchema = z
  .object({
    action: z.enum(["cancel", "pause", "resume", "retry"]),
  })
  .strict();

// ── Phase 7: Plugins, MCP & Connectors Schemas ─────────────────

export const PluginHttpOperationSchema = z
  .object({
    id: z.string().trim().min(2).max(80).regex(/^[a-zA-Z0-9_.-]+$/),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().min(1).max(600),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    pathTemplate: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .refine((p) => p.startsWith("/") && !p.includes("://") && !p.includes(".."), {
        message: "pathTemplate must be a safe relative path starting with /",
      }),
    inputSchema: z.record(z.string(), z.unknown()).default({ type: "object", properties: {} }),
    bodySchema: z.record(z.string(), z.unknown()).optional(),
    responseExtractPath: z.string().trim().max(160).optional(),
    riskClass: z.enum([
      "READ_ONLY",
      "EXTERNAL_READ",
      "LOCAL_WRITE",
      "EXTERNAL_WRITE",
      "DESTRUCTIVE",
      "SENSITIVE",
      "UNAVAILABLE",
    ]),
    sideEffect: z.enum(["none", "local_state", "external_state"]).default("external_state"),
    requiresApprovalByDefault: z.boolean().default(true),
    timeoutMs: z.number().int().min(1000).max(30_000).default(15_000),
    maxResponseBytes: z.number().int().min(1024).max(2_000_000).default(512_000),
  })
  .strict();

export const PluginInstallSchema = z
  .object({
    pluginId: z.string().trim().min(2).max(100),
    scope: z.enum(INTEGRATION_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().default({}),
    credential: z.string().trim().min(1).max(4000).optional(),
    grantedPermissions: z
      .array(
        z.enum([
          "conversations:read",
          "conversations:write",
          "research:execute",
          "settings:read",
          "settings:write",
          "capabilities:read",
          "tools:invoke",
        ])
      )
      .max(12)
      .optional(),
    enabled: z.boolean().optional().default(true),
  })
  .strict();

export const PluginUpdateSchema = z
  .object({
    enabled: z.boolean().optional(),
    favorite: z.boolean().optional(),
    version: z.string().trim().min(1).max(40).optional(),
    config: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    credential: z.string().trim().min(1).max(4000).optional(),
    clearCredential: z.boolean().optional(),
    grantedPermissions: z
      .array(
        z.enum([
          "conversations:read",
          "conversations:write",
          "research:execute",
          "settings:read",
          "settings:write",
          "capabilities:read",
          "tools:invoke",
        ])
      )
      .max(12)
      .optional(),
    action: z.enum(["test", "update_version", "enable", "disable"]).optional(),
  })
  .strict();

export const PluginImportSchema = z
  .object({
    manifestRaw: z.union([z.string().min(2).max(200_000), z.record(z.string(), z.unknown())]),
    format: z.enum(["json", "yaml", "bundle"]).optional().default("json"),
    scope: z.enum(INTEGRATION_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const CustomPluginCreateSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().min(2).max(800),
    scope: z.enum(INTEGRATION_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    baseUrl: z.string().trim().min(8).max(500),
    authMethod: z.enum(PLUGIN_AUTH_METHODS).default("bearer_token"),
    authHeaderName: z.string().trim().min(1).max(80).optional(),
    credential: z.string().trim().min(1).max(4000).optional(),
    operations: z.array(PluginHttpOperationSchema).min(1).max(16),
    timeoutMs: z.number().int().min(1000).max(30_000).optional().default(15_000),
    maxResponseBytes: z.number().int().min(1024).max(2_000_000).optional().default(512_000),
  })
  .strict();

export const McpServerCreateSchema = z
  .object({
    scope: z.enum(INTEGRATION_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(600).optional().default(""),
    endpointUrl: z.string().trim().min(8).max(800),
    transport: z.enum(MCP_TRANSPORTS).default("streamable_http"),
    authType: z.enum(MCP_AUTH_TYPES).default("none"),
    authHeaderName: z.string().trim().min(1).max(80).optional(),
    credential: z.string().trim().min(1).max(4000).optional(),
    allowedHeaders: z.array(z.string().trim().min(1).max(80)).max(8).optional().default([]),
    enabled: z.boolean().optional().default(true),
  })
  .strict();

export const McpServerUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    description: z.string().trim().max(600).optional(),
    endpointUrl: z.string().trim().min(8).max(800).optional(),
    transport: z.enum(MCP_TRANSPORTS).optional(),
    authType: z.enum(MCP_AUTH_TYPES).optional(),
    authHeaderName: z.string().trim().min(1).max(80).optional(),
    credential: z.string().trim().min(1).max(4000).optional(),
    clearCredential: z.boolean().optional(),
    allowedHeaders: z.array(z.string().trim().min(1).max(80)).max(8).optional(),
    enabled: z.boolean().optional(),
    action: z.enum(["connect", "disconnect", "refresh", "enable", "disable", "grant_tool", "revoke_tool"]).optional(),
    toolId: z.string().trim().min(1).max(160).optional(),
  })
  .strict();

export const McpServerImportSchema = z
  .object({
    configJson: z.record(z.string(), z.unknown()),
    scope: z.enum(INTEGRATION_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const ConnectorCreateSchema = z
  .object({
    providerKey: z.enum(CONNECTOR_PROVIDER_KEYS),
    scope: z.enum(INTEGRATION_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(140),
    accountLabel: z.string().trim().max(140).optional(),
    baseUrl: z.string().trim().max(500).optional(),
    allowedPaths: z.array(z.string().trim().min(1).max(200)).max(24).optional(),
    authMode: z.enum(["oauth2", "api_key", "bearer", "none"]).optional(),
    credential: z.string().trim().min(1).max(4000).optional(),
    refreshToken: z.string().trim().min(1).max(4000).optional(),
    grantedScopes: z.array(z.string().trim().min(1).max(160)).max(24).optional(),
  })
  .strict();

export const ConnectorUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(140).optional(),
    accountLabel: z.string().trim().max(140).optional(),
    enabled: z.boolean().optional(),
    credential: z.string().trim().min(1).max(4000).optional(),
    refreshToken: z.string().trim().min(1).max(4000).optional(),
    grantedScopes: z.array(z.string().trim().min(1).max(160)).max(24).optional(),
    action: z.enum(["test", "disconnect", "refresh_token", "enable", "disable", "grant_action", "revoke_action"]).optional(),
    actionId: z.string().trim().min(1).max(120).optional(),
  })
  .strict();

export const OAuthInitiateSchema = z
  .object({
    providerKey: z.enum(CONNECTOR_PROVIDER_KEYS),
    connectorInstanceId: z.string().trim().min(3).max(80).optional(),
    scope: z.enum(INTEGRATION_SCOPES).optional().default("PERSONAL"),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(140).optional(),
    redirectUri: z.string().trim().min(8).max(500).optional(),
    requestedScopes: z.array(z.string().trim().min(1).max(160)).max(16).optional(),
  })
  .strict();

export const ConnectorKnowledgeImportSchema = z
  .object({
    kbId: z.string().trim().min(3).max(80),
    resourceIds: z.array(z.string().trim().min(1).max(300)).min(1).max(30),
    allowPaidEmbedding: z.boolean().optional().default(false),
    mode: z.enum(["manual_selected", "folder", "incremental"]).optional().default("manual_selected"),
  })
  .strict();

export const ConnectorSyncTriggerSchema = z
  .object({
    kbId: z.string().trim().min(3).max(80),
    mode: z.enum(["manual_selected", "folder", "incremental"]).default("incremental"),
    resourceIds: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
    folderId: z.string().trim().min(1).max(300).optional(),
    allowPaidEmbedding: z.boolean().optional().default(false),
  })
  .strict();

// ── Phase 8: Artifacts, Data Analysis, Automations & Notifications ──

export const ArtifactSourceRefSchema = z.object({
  kind: z.enum([
    "research_run",
    "research_evidence",
    "research_claim",
    "knowledge_doc",
    "project_note",
    "project_file",
    "connector_resource",
    "conversation",
  ]),
  refId: z.string().trim().min(1).max(200),
  revision: z.string().trim().max(80).optional(),
  title: z.string().trim().max(240).optional(),
  url: z.string().trim().max(1000).optional(),
});

export const ArtifactCreateSchema = z
  .object({
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    folderId: z.string().trim().min(3).max(80).optional(),
    conversationId: z.string().trim().min(3).max(80).optional(),
    researchId: z.string().trim().min(3).max(120).optional(),
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000).optional().default(""),
    artifactType: z.enum(ARTIFACT_TYPES),
    contentFormat: z
      .enum(["markdown", "json", "html", "code", "workbook", "presentation", "dataset", "chart", "diagram"])
      .optional(),
    contentText: z.string().max(400_000).optional(),
    structuredData: z.unknown().optional(),
    creationMethod: z.enum(ARTIFACT_CREATION_METHODS).optional().default("blank"),
    templateId: z.string().trim().min(2).max(120).optional(),
    sourceRefs: z.array(ArtifactSourceRefSchema).max(40).optional().default([]),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional().default([]),
  })
  .strict();

export const ArtifactUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(1000).optional(),
    folderId: z.string().trim().min(3).max(80).optional().nullable(),
    projectId: z.string().trim().min(3).max(80).optional().nullable(),
    contentText: z.string().max(400_000).optional(),
    structuredData: z.unknown().optional(),
    changeSummary: z.string().trim().max(300).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
    favorite: z.boolean().optional(),
    pinned: z.boolean().optional(),
    status: z.enum(ARTIFACT_STATUSES).optional(),
    action: z.enum(["restore_version", "duplicate", "ai_edit"]).optional(),
    version: z.number().int().min(1).optional(),
    aiEditInstruction: z.string().trim().min(1).max(4000).optional(),
    selectedSnippet: z.string().max(20_000).optional(),
    editOperation: z
      .enum(["rewrite", "expand", "shorten", "change_tone", "translate", "summarize", "outline", "custom"])
      .optional(),
    allowPaidModel: z.boolean().optional().default(false),
  })
  .strict();

export const ArtifactGenerateSchema = z
  .object({
    artifactType: z.enum(ARTIFACT_TYPES),
    name: z.string().trim().min(1).max(200).optional(),
    prompt: z.string().trim().max(8000).optional(),
    templateId: z.string().trim().min(2).max(120).optional(),
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    conversationId: z.string().trim().min(3).max(80).optional(),
    messageIds: z.array(z.string().trim().min(3).max(80)).max(30).optional(),
    researchId: z.string().trim().min(3).max(120).optional(),
    kbIds: z.array(z.string().trim().min(3).max(80)).max(12).optional(),
    documentIds: z.array(z.string().trim().min(3).max(80)).max(20).optional(),
    noteIds: z.array(z.string().trim().min(3).max(80)).max(20).optional(),
    model: z.string().trim().min(1).max(160).optional().default("auto"),
    allowPaidModel: z.boolean().optional().default(false),
    mockMode: z.boolean().optional().default(false),
  })
  .strict();

export const DataAnalysisRequestSchema = z
  .object({
    artifactId: z.string().trim().min(3).max(80).optional(),
    csvText: z.string().max(500_000).optional(),
    jsonRows: z.array(z.record(z.string(), z.unknown())).max(2000).optional(),
    operation: z.enum(["profile", "transform", "pivot", "correlate", "quality"]).default("profile"),
    selectColumns: z.array(z.string().trim().min(1).max(120)).max(50).optional(),
    renameColumns: z.record(z.string(), z.string().trim().min(1).max(120)).optional(),
    filterColumn: z.string().trim().max(120).optional(),
    filterOp: z.enum(["eq", "neq", "contains", "gt", "lt"]).optional(),
    filterValue: z.string().max(200).optional(),
    deduplicate: z.boolean().optional().default(false),
    groupByColumn: z.string().trim().max(120).optional(),
    valueColumn: z.string().trim().max(120).optional(),
    aggregation: z.enum(["sum", "avg", "count", "min", "max"]).optional(),
    compareColumn: z.string().trim().max(120).optional(),
    persistAsArtifact: z.boolean().optional().default(false),
    artifactName: z.string().trim().max(200).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const ChartGenerateSchema = z
  .object({
    chartType: z.enum(CHART_TYPES),
    title: z.string().trim().min(1).max(180),
    xLabel: z.string().trim().max(80).optional(),
    yLabel: z.string().trim().max(80).optional(),
    labels: z.array(z.string().max(120)).min(1).max(200),
    series: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(80),
          values: z.array(z.number().finite()).max(200),
          color: z.string().trim().max(32).optional(),
        })
      )
      .min(1)
      .max(12),
    persistAsArtifact: z.boolean().optional().default(true),
    projectId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const AutomationCreateSchema = z
  .object({
    workspaceId: z.string().trim().min(3).max(80).optional(),
    projectId: z.string().trim().min(3).max(80).optional(),
    name: z.string().trim().min(1).max(160),
    description: z.string().trim().max(800).optional().default(""),
    automationType: z.enum(AUTOMATION_TYPES),
    trigger: z.object({
      mode: z.enum(["schedule", "manual", "event"]).default("schedule"),
      frequency: z.enum(SCHEDULE_FREQUENCIES).optional().default("daily"),
      intervalMinutes: z.number().int().min(5).max(43_200).optional(),
      runAtIso: z.string().trim().max(60).optional(),
      hourUtc: z.number().int().min(0).max(23).optional().default(9),
      minuteUtc: z.number().int().min(0).max(59).optional().default(0),
      dayOfWeek: z.number().int().min(0).max(6).optional(),
      dayOfMonth: z.number().int().min(1).max(28).optional(),
      cronExpression: z.string().trim().max(80).optional(),
      timezone: z.string().trim().min(1).max(60).default("UTC"),
      missedRunPolicy: z.enum(MISSED_RUN_POLICIES).default("skip"),
      maxCatchUpRuns: z.number().int().min(0).max(1).default(1),
      allowOverlap: z.boolean().default(false),
      eventTypes: z.array(z.string().trim().max(80)).max(12).optional(),
      eventResourceId: z.string().trim().max(120).optional(),
    }),
    action: z.object({
      targetResearchTopic: z.string().trim().max(2000).optional(),
      researchPreset: z.string().trim().max(40).optional(),
      workflowId: z.string().trim().max(80).optional(),
      connectorInstanceId: z.string().trim().max(80).optional(),
      kbId: z.string().trim().max(80).optional(),
      resourceIds: z.array(z.string().trim().max(300)).max(40).optional(),
      artifactType: z.enum(ARTIFACT_TYPES).optional(),
      artifactTemplateId: z.string().trim().max(120).optional(),
      agentId: z.string().trim().max(80).optional(),
      inputs: z.record(z.string(), z.unknown()).optional(),
      model: z.string().trim().max(160).optional(),
      notifyOnComplete: z.boolean().optional().default(true),
      notifyOnFailure: z.boolean().optional().default(true),
      externalDeliveryChannel: z.enum(["none", "email", "slack", "teams"]).optional().default("none"),
      externalDeliveryConnectorId: z.string().trim().max(80).optional(),
      externalDeliveryDestination: z.string().trim().max(200).optional(),
    }),
    budget: z
      .object({
        maxRunsPerDay: z.number().int().min(1).max(50).default(10),
        maxDurationMs: z.number().int().min(5000).max(300_000).default(120_000),
        maxModelCalls: z.number().int().min(1).max(24).default(8),
        maxTokens: z.number().int().min(512).max(128_000).default(24_000),
        allowPaidModel: z.boolean().default(false),
        requireApprovalForExternalWrites: z.boolean().default(true),
      })
      .optional(),
    enabled: z.boolean().optional().default(true),
  })
  .strict();

export const AutomationUpdateSchema = AutomationCreateSchema.partial().extend({
  paused: z.boolean().optional(),
  actionCommand: z.enum(["enable", "disable", "pause", "resume", "run_now", "tick_due", "cancel_run"]).optional(),
  runId: z.string().trim().min(3).max(80).optional(),
});

export const NotificationActionSchema = z
  .object({
    action: z.enum(["mark_read", "mark_all_read", "dismiss"]),
    notificationId: z.string().trim().min(3).max(80).optional(),
  })
  .strict();

export const NotificationPreferencesPatchSchema = z
  .object({
    inAppEnabled: z.boolean().optional(),
    notifyOnResearchComplete: z.boolean().optional(),
    notifyOnArtifactGenerated: z.boolean().optional(),
    notifyOnAutomationRun: z.boolean().optional(),
    notifyOnApprovalRequired: z.boolean().optional(),
    externalDeliveryEnabled: z.boolean().optional(),
    defaultExternalChannel: z.enum(["none", "email", "slack", "teams"]).optional(),
  })
  .strict();
