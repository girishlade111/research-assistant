import { NextResponse } from "next/server";
import { ATTACHMENT_CAPABILITY_REGISTRY } from "@/lib/core/attachments";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getAttachmentRepository } from "@/lib/engine/attachments/repository";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const conversationId = url.searchParams.get("conversationId") || undefined;
    const repo = getAttachmentRepository();
    const attachments = repo.listAttachments(actor, { conversationId });

    const res = NextResponse.json({
      success: true,
      attachments,
      capabilities: ATTACHMENT_CAPABILITY_REGISTRY,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const repo = getAttachmentRepository();
    const contentType = req.headers.get("content-type") || "";

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const fileEntry = form.get("file");
      const conversationIdRaw = form.get("conversationId");
      const conversationId =
        typeof conversationIdRaw === "string" && conversationIdRaw.trim()
          ? conversationIdRaw.trim()
          : undefined;
      const preExtractedRaw = form.get("preExtractedText");
      const preExtractedText =
        typeof preExtractedRaw === "string" && preExtractedRaw.length > 0
          ? preExtractedRaw
          : undefined;

      if (!(fileEntry instanceof File)) {
        throw new ResearchError("Missing multipart file field", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }

      const bytes = new Uint8Array(await fileEntry.arrayBuffer());
      const attachment = repo.storeAttachment(actor, {
        conversationId,
        fileName: fileEntry.name,
        mimeType: fileEntry.type || "application/octet-stream",
        bytes,
        preExtractedText,
      });
      const res = NextResponse.json({ success: true, attachment }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    const body = (await req.json().catch(() => null)) as {
      conversationId?: string;
      fileName?: string;
      mimeType?: string;
      preExtractedText?: string;
      truncated?: boolean;
      pageCount?: number;
      processedPages?: number;
      width?: number;
      height?: number;
    } | null;

    if (!body?.fileName || body.preExtractedText === undefined) {
      throw new ResearchError(
        "Provide multipart FormData 'file' or JSON { fileName, preExtractedText }",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const attachment = repo.storeAttachment(actor, {
      conversationId: body.conversationId,
      fileName: body.fileName,
      mimeType: body.mimeType || "text/plain",
      preExtractedText: body.preExtractedText,
      truncated: body.truncated,
      pageCount: body.pageCount,
      processedPages: body.processedPages,
      width: body.width,
      height: body.height,
    });
    const res = NextResponse.json({ success: true, attachment }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
