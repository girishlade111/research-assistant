import { NextResponse } from "next/server";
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

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const url = new URL(req.url);
    const repo = getAttachmentRepository();

    if (url.searchParams.get("download") === "1") {
      const data = repo.readAttachmentBytes(actor, id);
      if (!data) {
        throw new ResearchError("Attachment binary not available", "invalid_request", {
          statusCode: 404,
          retryable: false,
        });
      }
      const res = new NextResponse(new Uint8Array(data.bytes), {
        status: 200,
        headers: {
          "Content-Type": data.record.mimeType || "application/octet-stream",
          "Content-Disposition": `inline; filename="${data.record.fileName}"`,
          "X-Content-Type-Options": "nosniff",
        },
      });
      attachSessionCookie(res, access);
      return res;
    }

    const attachment = repo.getAttachment(actor, id);
    if (!attachment) {
      throw new ResearchError("Attachment not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const res = NextResponse.json({ success: true, attachment });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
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
    const { id } = await context.params;
    const repo = getAttachmentRepository();
    const attachment = repo.retryAttachmentProcessing(actor, id);
    if (!attachment) {
      throw new ResearchError("Attachment not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const res = NextResponse.json({ success: true, attachment });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const repo = getAttachmentRepository();
    const deleted = repo.deleteAttachment(actor, id);
    if (!deleted) {
      throw new ResearchError("Attachment not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }
    const res = NextResponse.json({ success: true, deleted: true });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
