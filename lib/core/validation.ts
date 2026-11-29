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
