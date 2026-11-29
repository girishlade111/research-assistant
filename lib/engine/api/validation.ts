import { NextResponse } from "next/server";
import { z } from "zod";
import { ResearchError } from "../errors";
import { authenticateRequest, attachSessionCookie, type AccessContext } from "../security/access";
import { getResearchRepository } from "../run/store";
import type { ApiKeys, ResearchEventEnvelope, ResearchRunRecord } from "../types";

export const ALLOWED_FILE_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "csv",
  "txt",
  "md",
  "json",
  "png",
  "jpg",
  "jpeg",
]);

const MAX_FILES = 8;
const MAX_SINGLE_FILE_CHARS = 120_000;
const MAX_TOTAL_FILES_CHARS = 300_000;

export const FileAttachmentSchema = z.object({
  fileName: z.string().min(1).max(200),
  fileType: z.string().min(1).max(120),
  content: z.string().max(MAX_SINGLE_FILE_CHARS),
  pageCount: z.number().int().min(1).max(2000).optional(),
  processedPages: z.number().int().min(0).max(2000).optional(),
  truncated: z.boolean().optional(),
  truncationReason: z.string().max(300).optional(),
});

export const ResearchPostRequestSchema = z.object({
  query: z.string().trim().min(1, "Query is required").max(4000, "Query too long"),
  mode: z.enum(["pro", "deep", "corpus"]).optional().default("pro"),
  workflowMode: z.enum(["chat", "planning", "research"]).optional().default("chat"),
  model: z.string().min(1).max(140).optional().default("auto"),
  webSearchEnabled: z.boolean().optional().default(true),
  idempotencyKey: z.string().min(4).max(128).optional(),
  files: z.array(FileAttachmentSchema).max(MAX_FILES).optional().default([]),
  conversationHistory: z
    .array(
      z.object({
        role: z.enum(["system", "user", "assistant"]),
        content: z.string().max(24_000),
      })
    )
    .max(20)
    .optional()
    .default([]),
});

export function validateAttachments(
  files: z.infer<typeof FileAttachmentSchema>[]
): Array<{
  fileName: string;
  fileType: string;
  content: string;
  pageCount?: number;
  processedPages?: number;
  truncated?: boolean;
  truncationReason?: string;
}> {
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
      fileName: safeName,
      fileType: file.fileType,
      content: file.content,
      pageCount: file.pageCount,
      processedPages: file.processedPages,
      truncated: file.truncated,
      truncationReason: file.truncationReason,
    };
  });
}

export function getApiKeysFromEnv(): ApiKeys {
  return {
    nvidiaKey: process.env.NVIDIA_API_KEY,
    openrouterKey: process.env.OPENROUTER_API_KEY,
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
    (resErr.kind === "invalid_request"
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
