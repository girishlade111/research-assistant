import { NextResponse } from "next/server";
import { z } from "zod";
import { ATTACHMENT_CAPABILITY_REGISTRY } from "../../core/attachments";
import {
  GenerationPreferencesPatchSchema,
  ResearchConfigOverridesSchema,
  RoutingStrategySchema,
} from "../../core/validation";
import { RAG_MODES, RETRIEVAL_STRATEGIES } from "../../core/knowledge";
import { RESEARCH_PRESET_IDS } from "../../core/research";
import { ResearchError } from "../errors";
import { authenticateRequest, attachSessionCookie, type AccessContext } from "../security/access";
import { getResearchRepository } from "../run/store";
import type { ApiKeys, FileContext, ResearchEventEnvelope, ResearchRunRecord } from "../types";
import { PROVIDER_DESCRIPTORS, getEnvApiKeyForProvider, getEnvBaseUrlForProvider } from "../providers/endpoints";
import { SUPPORTED_PROVIDER_IDS, type ProviderId } from "../types";

export const ALLOWED_FILE_EXTENSIONS = new Set(Object.keys(ATTACHMENT_CAPABILITY_REGISTRY));

const MAX_FILES = 8;
const MAX_SINGLE_FILE_CHARS = 120_000;
const MAX_TOTAL_FILES_CHARS = 300_000;
const MAX_INLINE_DATA_URL_CHARS = 5_800_000;

export const FileAttachmentSchema = z.object({
  attachmentId: z.string().trim().min(3).max(80).optional(),
  fileName: z.string().min(1).max(200),
  fileType: z.string().min(1).max(120),
  mimeType: z.string().max(120).optional(),
  sizeBytes: z.number().int().min(0).max(55 * 1024 * 1024).optional(),
  modality: z
    .enum(["text", "document", "spreadsheet", "presentation", "image", "audio", "video", "unsupported"])
    .optional(),
  processingState: z
    .enum(["PENDING", "PROCESSING", "READY", "PARTIAL", "FAILED", "UNSUPPORTED"])
    .optional(),
  inlineDataUrl: z
    .string()
    .max(MAX_INLINE_DATA_URL_CHARS)
    .refine((v) => v.startsWith("data:image/") || v.startsWith("data:audio/"), {
      message: "Inline multimodal data must be a valid image or audio base64 data URL",
    })
    .optional(),
  width: z.number().int().min(1).max(20_000).optional(),
  height: z.number().int().min(1).max(20_000).optional(),
  content: z.string().max(MAX_SINGLE_FILE_CHARS),
  pageCount: z.number().int().min(1).max(2000).optional(),
  processedPages: z.number().int().min(0).max(2000).optional(),
  truncated: z.boolean().optional(),
  truncationReason: z.string().max(300).optional(),
  warnings: z.array(z.string().max(300)).max(10).optional(),
});

export const ResearchPostRequestSchema = z.object({
  query: z.string().trim().min(1, "Query is required").max(8000, "Query too long"),
  mode: z.enum(["pro", "deep", "corpus"]).optional().default("pro"),
  workflowMode: z.enum(["chat", "planning", "research"]).optional().default("chat"),
  model: z.string().min(1).max(160).optional().default("auto"),
  routingStrategy: RoutingStrategySchema.optional(),
  systemInstruction: z.string().max(8000).optional(),
  generationSettings: GenerationPreferencesPatchSchema.optional(),
  webSearchEnabled: z.boolean().optional().default(true),
  idempotencyKey: z.string().min(4).max(128).optional(),
  conversationId: z.string().trim().min(3).max(80).optional(),
  userMessageId: z.string().trim().min(3).max(80).optional(),
  assistantMessageId: z.string().trim().min(3).max(80).optional(),
  regenerateFromMessageId: z.string().trim().min(3).max(80).optional(),
  branchId: z.string().trim().min(2).max(80).optional(),
  workspaceId: z.string().trim().min(3).max(80).optional(),
  projectId: z.string().trim().min(3).max(80).optional(),
  selectedAttachmentIds: z.array(z.string().trim().min(3).max(120)).max(25).optional(),
  selectedNoteIds: z.array(z.string().trim().min(3).max(120)).max(25).optional(),
  selectedSourceIds: z.array(z.string().trim().min(3).max(120)).max(25).optional(),
  selectedResearchIds: z.array(z.string().trim().min(3).max(120)).max(15).optional(),
  knowledgeBaseIds: z.array(z.string().trim().min(3).max(80)).max(20).optional(),
  selectedDocumentIds: z.array(z.string().trim().min(3).max(80)).max(40).optional(),
  retrievalStrategy: z.enum(RETRIEVAL_STRATEGIES).optional(),
  ragMode: z.enum(RAG_MODES).optional(),
  useMemory: z.boolean().optional().default(true),
  memoryScopeMode: z.enum(["all", "personal", "project", "off"]).optional(),
  agentId: z.string().trim().min(3).max(80).optional(),
  skillIds: z.array(z.string().trim().min(3).max(80)).max(12).optional(),
  skillInputs: z.record(z.string(), z.unknown()).optional(),
  useAgentRuntime: z.boolean().optional().default(false),
  externalResources: z
    .array(
      z.object({
        connectorInstanceId: z.string().trim().min(3).max(80),
        externalResourceId: z.string().trim().min(1).max(300),
        title: z.string().trim().min(1).max(300).optional(),
        url: z.string().trim().max(1000).optional(),
      })
    )
    .max(12)
    .optional(),
  mcpToolIds: z.array(z.string().trim().min(3).max(160)).max(24).optional(),
  externalPrivacyAcknowledged: z.boolean().optional().default(false),
  preset: z.enum(RESEARCH_PRESET_IDS).optional(),
  planDraftId: z.string().trim().min(3).max(80).optional(),
  configOverrides: ResearchConfigOverridesSchema.optional(),
  files: z.array(FileAttachmentSchema).max(MAX_FILES).optional().default([]),
  conversationHistory: z
    .array(
      z.object({
        // Server builds system prompts; ignore/reject arbitrary client system impersonation
        role: z.enum(["user", "assistant"]),
        content: z.string().max(24_000),
      })
    )
    .max(20)
    .optional()
    .default([]),
});

export function validateAttachments(
  files: z.infer<typeof FileAttachmentSchema>[]
): FileContext[] {
  let totalChars = 0;
  return files.map((file) => {
    const safeName = file.fileName.replace(/[/\\<>:"|?*\u0000-\u001F]/g, "_").slice(0, 160);
    const ext = safeName.split(".").pop()?.toLowerCase() ?? "";
    if (!ALLOWED_FILE_EXTENSIONS.has(ext)) {
      throw new ResearchError(`Unsupported file extension: ${ext || "unknown"}`, "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
    totalChars += file.content.length;
    if (totalChars > MAX_TOTAL_FILES_CHARS) {
      throw new ResearchError("Total attachment size exceeds server limit", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
    return {
      attachmentId: file.attachmentId,
      fileName: safeName,
      fileType: file.fileType,
      mimeType: file.mimeType,
      sizeBytes: file.sizeBytes,
      modality: file.modality,
      processingState: file.processingState,
      inlineDataUrl: file.inlineDataUrl,
      width: file.width,
      height: file.height,
      content: file.content,
      pageCount: file.pageCount,
      processedPages: file.processedPages,
      truncated: file.truncated,
      truncationReason: file.truncationReason,
      warnings: file.warnings,
    };
  });
}

export function getApiKeysFromEnv(): ApiKeys {
  const providerKeys: Partial<Record<ProviderId, string>> = {};
  const providerBaseUrls: Partial<Record<ProviderId, string>> = {};
  for (const providerId of SUPPORTED_PROVIDER_IDS) {
    const key = getEnvApiKeyForProvider(providerId);
    const baseUrl = getEnvBaseUrlForProvider(providerId);
    if (key) providerKeys[providerId] = key;
    if (baseUrl) providerBaseUrls[providerId] = baseUrl;
    else if (!PROVIDER_DESCRIPTORS[providerId].supportsCustomBaseUrl) {
      providerBaseUrls[providerId] = PROVIDER_DESCRIPTORS[providerId].defaultBaseUrl;
    }
  }
  return {
    nvidiaKey: providerKeys.nvidia,
    openrouterKey: providerKeys.openrouter,
    providerKeys,
    providerBaseUrls,
  };
}

export function requireAuthorizedRun(
  req: Request,
  researchId: string
): { access: AccessContext; run: ResearchRunRecord } {
  const access = authenticateRequest(req);
  const repo = getResearchRepository();
  const run = repo.getRun(researchId);
  if (!run) {
    throw new ResearchError("Research job not found", "invalid_request", {
      statusCode: 404,
      retryable: false,
    });
  }
  if (run.sessionId !== access.sessionId) {
    throw new ResearchError("Access denied to this research job", "unauthorized", {
      statusCode: 403,
      retryable: false,
    });
  }
  return { access, run };
}

export function errorJsonResponse(err: unknown, access?: AccessContext): NextResponse {
  const resErr =
    err instanceof ResearchError
      ? err
      : new ResearchError("Internal server error", "internal_error", { statusCode: 500 });
  const status =
    resErr.statusCode ??
    (resErr.kind === "invalid_request" || resErr.kind === "unsafe_url"
      ? 400
      : resErr.kind === "unauthorized"
        ? 401
        : resErr.kind === "rate_limited"
          ? 429
          : 500);

  const response = NextResponse.json(
    {
      success: false,
      error: resErr.message,
      code: resErr.kind,
      ...(resErr.providerCode ? { providerCode: resErr.providerCode } : {}),
    },
    { status }
  );
  if (status === 429) {
    const retrySec = Math.max(1, Math.ceil((resErr.retryAfterMs ?? 60_000) / 1000));
    response.headers.set("Retry-After", String(retrySec));
  }
  if (access) attachSessionCookie(response, access);
  return response;
}

export function formatSSEEnvelope(envelope: ResearchEventEnvelope): string {
  const idLine = envelope.seq > 0 ? `id: ${envelope.seq}\n` : "";
  return `${idLine}event: ${envelope.type}\ndata: ${JSON.stringify(envelope.payload)}\n\n`;
}
