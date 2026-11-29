import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor, StoredAttachmentRecord } from "../../core/contracts";
import {
  classifyAttachmentFormat,
  type AttachmentModality,
  type AttachmentProcessingState,
} from "../../core/attachments";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission, assertResourceOwnership } from "../security/authz";
import { sanitizeAttachmentFilename, validateImageBufferDimensions } from "../file-parser";
import { extractPptxText, extractXlsxText } from "./ooxml";

function getAttachmentStorageRoot(): string {
  const configured = process.env.RESEARCH_UPLOADS_DIR?.trim();
  if (configured) return path.resolve(/*turbopackIgnore: true*/ configured);
  const dbPath = getEngineEnvConfig().databasePath;
  const baseDir =
    dbPath === ":memory:"
      ? path.join(/*turbopackIgnore: true*/ process.cwd(), "data")
      : path.dirname(path.resolve(/*turbopackIgnore: true*/ dbPath));
  return path.join(baseDir, "uploads");
}

function ownerHash(ownerScope: string): string {
  return crypto.createHash("sha256").update(ownerScope).digest("hex").slice(0, 16);
}

function mapAttachmentRow(row: Record<string, unknown>): StoredAttachmentRecord {
  let meta: {
    truncated?: boolean;
    pageCount?: number;
    processedPages?: number;
    width?: number;
    height?: number;
    warnings?: string[];
  } = {};
  if (typeof row.metadata_json === "string" && row.metadata_json) {
    try {
      meta = JSON.parse(row.metadata_json);
    } catch {
      meta = {};
    }
  }

  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    conversationId: row.conversation_id ? String(row.conversation_id) : undefined,
    messageId: row.message_id ? String(row.message_id) : undefined,
    fileName: String(row.file_name),
    mimeType: String(row.mime_type),
    extension: String(row.extension),
    sizeBytes: Number(row.size_bytes ?? 0),
    sha256: String(row.sha256),
    modality: String(row.modality) as AttachmentModality,
    processingState: String(row.processing_state) as AttachmentProcessingState,
    extractedText: row.extracted_text ? String(row.extracted_text) : undefined,
    truncated: meta.truncated,
    pageCount: meta.pageCount,
    processedPages: meta.processedPages,
    width: meta.width,
    height: meta.height,
    warnings: meta.warnings,
    errorMessage: row.error_message ? String(row.error_message) : undefined,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqliteAttachmentRepository {
  private readonly db: DatabaseSync;
  private readonly storageRoot: string;

  constructor(db?: DatabaseSync, storageRoot?: string) {
    if (db) {
      this.db = db;
    } else {
      const repo = getResearchRepository() as unknown as {
        getDatabaseHandle?: () => DatabaseSync;
      };
      if (typeof repo?.getDatabaseHandle !== "function") {
        throw new ResearchError("SQLite repository unavailable", "persistence_failure");
      }
      this.db = repo.getDatabaseHandle();
    }
    this.storageRoot = storageRoot
      ? path.resolve(/*turbopackIgnore: true*/ storageRoot)
      : getAttachmentStorageRoot();
  }

  private resolveSafePath(relPath: string): string {
    const resolved = path.resolve(/*turbopackIgnore: true*/ this.storageRoot, relPath);
    if (!resolved.startsWith(this.storageRoot + path.sep)) {
      throw new ResearchError("Invalid attachment storage path", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    return resolved;
  }

  storeAttachment(
    actor: AuthenticatedActor,
    input: {
      conversationId?: string;
      fileName: string;
      mimeType: string;
      bytes?: Uint8Array;
      preExtractedText?: string;
      truncated?: boolean;
      pageCount?: number;
      processedPages?: number;
      width?: number;
      height?: number;
    }
  ): StoredAttachmentRecord {
    assertPermission(actor, "conversations:write");
    const safeName = sanitizeAttachmentFilename(input.fileName);
    const capability = classifyAttachmentFormat(safeName, input.mimeType);
    if (!capability.uploadSupported || capability.unsupported) {
      throw new ResearchError(
        capability.notes || `Unsupported attachment format: ${capability.extension}`,
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const bytes = input.bytes;
    const sizeBytes = bytes
      ? bytes.byteLength
      : Buffer.byteLength(input.preExtractedText ?? "", "utf8");
    if (sizeBytes <= 0) {
      throw new ResearchError(`Attachment "${safeName}" is empty`, "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
    if (sizeBytes > capability.maxBytes) {
      throw new ResearchError(
        `Attachment "${safeName}" exceeds max allowed size (${Math.round(capability.maxBytes / (1024 * 1024))} MB)`,
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const sha256 = crypto
      .createHash("sha256")
      .update(bytes ?? Buffer.from(input.preExtractedText ?? "", "utf8"))
      .digest("hex");

    // Deduplicate identical file bytes within same owner + conversation
    const existingRow = this.db
      .prepare(
        `SELECT * FROM conversation_attachments
         WHERE owner_scope = ? AND COALESCE(conversation_id, '') = COALESCE(?, '') AND sha256 = ?`
      )
      .get(actor.ownerScope, input.conversationId ?? null, sha256);
    if (existingRow) {
      return mapAttachmentRow(existingRow);
    }

    let storageRelPath: string | null = null;
    if (bytes) {
      const dirRel = ownerHash(actor.ownerScope);
      const absDir = this.resolveSafePath(dirRel);
      fs.mkdirSync(absDir, { recursive: true });
      storageRelPath = path.join(dirRel, `${sha256}.${capability.extension}`);
      const absFile = this.resolveSafePath(storageRelPath);
      if (!fs.existsSync(absFile)) {
        fs.writeFileSync(absFile, bytes);
      }
    }

    const extraction = this.runServerExtraction({
      capability,
      bytes,
      preExtractedText: input.preExtractedText,
      truncated: input.truncated,
      pageCount: input.pageCount,
      processedPages: input.processedPages,
      width: input.width,
      height: input.height,
    });

    const id = `att_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO conversation_attachments (
          id, owner_scope, conversation_id, message_id, file_name, mime_type, extension,
          size_bytes, sha256, modality, processing_state, storage_path, extracted_text,
          metadata_json, error_message, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        input.conversationId ?? null,
        safeName,
        input.mimeType || capability.mimeTypes[0] || "application/octet-stream",
        capability.extension,
        sizeBytes,
        sha256,
        capability.modality,
        extraction.state,
        storageRelPath,
        extraction.extractedText ?? null,
        JSON.stringify(extraction.metadata),
        extraction.errorMessage ?? null,
        now,
        now
      );

    const row = this.db
      .prepare("SELECT * FROM conversation_attachments WHERE id = ?")
      .get(id)!;
    return mapAttachmentRow(row);
  }

  private runServerExtraction(params: {
    capability: ReturnType<typeof classifyAttachmentFormat>;
    bytes?: Uint8Array;
    preExtractedText?: string;
    truncated?: boolean;
    pageCount?: number;
    processedPages?: number;
    width?: number;
    height?: number;
  }): {
    state: AttachmentProcessingState;
    extractedText?: string;
    errorMessage?: string;
    metadata: {
      truncated?: boolean;
      pageCount?: number;
      processedPages?: number;
      width?: number;
      height?: number;
      warnings?: string[];
    };
  } {
    const { capability, bytes, preExtractedText } = params;
    const warnings: string[] = [];

    if (preExtractedText !== undefined) {
      return {
        state: params.truncated ? "PARTIAL" : "READY",
        extractedText: preExtractedText.slice(0, 120_000),
        metadata: {
          truncated: params.truncated,
          pageCount: params.pageCount,
          processedPages: params.processedPages,
          width: params.width,
          height: params.height,
        },
      };
    }

    if (!bytes) {
      return {
        state: "FAILED",
        errorMessage: "No attachment content bytes provided",
        metadata: {},
      };
    }

    if (capability.modality === "text") {
      const raw = Buffer.from(bytes).toString("utf8");
      const text =
        capability.extension === "html"
          ? raw.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
          : raw.trim();
      const truncated = text.length > 120_000;
      return {
        state: truncated ? "PARTIAL" : "READY",
        extractedText: text.slice(0, 120_000),
        metadata: { truncated },
      };
    }

    if (capability.extension === "xlsx") {
      try {
        const text = extractXlsxText(bytes);
        const truncated = text.length > 120_000;
        return {
          state: truncated ? "PARTIAL" : "READY",
          extractedText: text.slice(0, 120_000),
          metadata: { truncated },
        };
      } catch (err) {
        return {
          state: "FAILED",
          errorMessage: err instanceof Error ? err.message : "Failed to parse XLSX spreadsheet",
          metadata: {},
        };
      }
    }

    if (capability.extension === "pptx") {
      try {
        const parsed = extractPptxText(bytes);
        const truncated = parsed.text.length > 120_000;
        return {
          state: truncated ? "PARTIAL" : "READY",
          extractedText: parsed.text.slice(0, 120_000),
          metadata: {
            truncated,
            pageCount: parsed.slideCount,
            processedPages: parsed.slideCount,
          },
        };
      } catch (err) {
        return {
          state: "FAILED",
          errorMessage: err instanceof Error ? err.message : "Failed to parse PPTX presentation",
          metadata: {},
        };
      }
    }

    if (capability.extension === "rtf") {
      const raw = Buffer.from(bytes).toString("utf8");
      const stripped = raw
        .replace(/\\[a-z]+\d*\s?/gi, " ")
        .replace(/[{}]/g, "")
        .replace(/\s+/g, " ")
        .trim();
      return {
        state: "READY",
        extractedText: stripped.slice(0, 120_000),
        metadata: { truncated: stripped.length > 120_000 },
      };
    }

    if (capability.modality === "image") {
      try {
        if (capability.extension === "png" || capability.extension === "jpg" || capability.extension === "jpeg") {
          const dims = validateImageBufferDimensions(bytes);
          return {
            state: "READY",
            metadata: { width: dims.width, height: dims.height },
          };
        }
        return {
          state: "READY",
          metadata: { width: params.width, height: params.height },
        };
      } catch (err) {
        return {
          state: "FAILED",
          errorMessage: err instanceof Error ? err.message : "Invalid image bytes",
          metadata: {},
        };
      }
    }

    if (capability.modality === "audio") {
      warnings.push(
        "Audio file stored safely; select an audio-capable model (e.g. Gemini) for native inline input. Local Whisper/FFmpeg transcription is deferred."
      );
      return {
        state: "PARTIAL",
        metadata: { warnings },
      };
    }

    if (capability.modality === "video") {
      warnings.push(
        "Video file stored safely as container metadata only; frame/audio understanding is unsupported locally and deferred to the EC2 media pipeline."
      );
      return {
        state: "UNSUPPORTED",
        errorMessage: "Local video understanding unavailable (container stored only)",
        metadata: { warnings },
      };
    }

    return {
      state: "READY",
      metadata: {},
    };
  }

  listAttachments(
    actor: AuthenticatedActor,
    options?: { conversationId?: string }
  ): StoredAttachmentRecord[] {
    assertPermission(actor, "conversations:read");
    if (options?.conversationId) {
      const rows = this.db
        .prepare(
          `SELECT * FROM conversation_attachments
           WHERE owner_scope = ? AND conversation_id = ?
           ORDER BY created_at DESC`
        )
        .all(actor.ownerScope, options.conversationId) as Array<Record<string, unknown>>;
      return rows.map(mapAttachmentRow);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM conversation_attachments
         WHERE owner_scope = ?
         ORDER BY created_at DESC LIMIT 100`
      )
      .all(actor.ownerScope) as Array<Record<string, unknown>>;
    return rows.map(mapAttachmentRow);
  }

  getAttachment(actor: AuthenticatedActor, attachmentId: string): StoredAttachmentRecord | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM conversation_attachments WHERE id = ?")
      .get(attachmentId);
    if (!row) return null;
    const rec = mapAttachmentRow(row);
    assertResourceOwnership(actor, { ownerScope: rec.ownerScope }, "attachment");
    return rec;
  }

  readAttachmentBytes(actor: AuthenticatedActor, attachmentId: string): {
    record: StoredAttachmentRecord;
    bytes: Buffer;
  } | null {
    assertPermission(actor, "conversations:read");
    const row = this.db
      .prepare("SELECT * FROM conversation_attachments WHERE id = ?")
      .get(attachmentId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const rec = mapAttachmentRow(row);
    assertResourceOwnership(actor, { ownerScope: rec.ownerScope }, "attachment");
    if (!row.storage_path) return null;
    const abs = this.resolveSafePath(String(row.storage_path));
    if (!fs.existsSync(abs)) return null;
    return { record: rec, bytes: fs.readFileSync(abs) };
  }

  retryAttachmentProcessing(
    actor: AuthenticatedActor,
    attachmentId: string
  ): StoredAttachmentRecord | null {
    assertPermission(actor, "conversations:write");
    const existing = this.readAttachmentBytes(actor, attachmentId);
    if (!existing) {
      return this.getAttachment(actor, attachmentId);
    }
    const capability = classifyAttachmentFormat(
      existing.record.fileName,
      existing.record.mimeType
    );
    const reprocessed = this.runServerExtraction({
      capability,
      bytes: existing.bytes,
    });
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE conversation_attachments
         SET processing_state = ?, extracted_text = ?, metadata_json = ?, error_message = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        reprocessed.state,
        reprocessed.extractedText ?? null,
        JSON.stringify(reprocessed.metadata),
        reprocessed.errorMessage ?? null,
        now,
        attachmentId,
        actor.ownerScope
      );
    return this.getAttachment(actor, attachmentId);
  }

  deleteAttachment(actor: AuthenticatedActor, attachmentId: string): boolean {
    assertPermission(actor, "conversations:write");
    const row = this.db
      .prepare("SELECT * FROM conversation_attachments WHERE id = ?")
      .get(attachmentId) as Record<string, unknown> | undefined;
    if (!row) return false;
    assertResourceOwnership(actor, { ownerScope: String(row.owner_scope) }, "attachment");

    const storagePath = row.storage_path ? String(row.storage_path) : null;
    const info = this.db
      .prepare("DELETE FROM conversation_attachments WHERE id = ? AND owner_scope = ?")
      .run(attachmentId, actor.ownerScope);

    if (storagePath) {
      const stillReferenced = this.db
        .prepare("SELECT 1 FROM conversation_attachments WHERE storage_path = ? LIMIT 1")
        .get(storagePath);
      if (!stillReferenced) {
        try {
          const abs = this.resolveSafePath(storagePath);
          if (fs.existsSync(abs)) fs.unlinkSync(abs);
        } catch {
          // ignore disk cleanup failures
        }
      }
    }

    return Number(info.changes ?? 0) > 0;
  }
}

export function getAttachmentRepository(): SqliteAttachmentRepository {
  return new SqliteAttachmentRepository();
}
