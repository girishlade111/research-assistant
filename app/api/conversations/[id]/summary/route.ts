import { NextResponse } from "next/server";
import { ConversationSummaryRequestSchema } from "@/lib/core/validation";
import { getConversationSummaryRepository } from "@/lib/engine/memory/repository";
import { generateConversationBranchSummary } from "@/lib/engine/memory/service";
import { errorJsonResponse } from "@/lib/engine/api/validation";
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
    const branchId = url.searchParams.get("branchId")?.trim() || "main";
    const summary = getConversationSummaryRepository().getSummary(actor, id, branchId);
    const res = NextResponse.json({ success: true, summary });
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
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const parsed = ConversationSummaryRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid conversation summary request",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const summary = await generateConversationBranchSummary({
      actor,
      conversationId: id,
      branchId: parsed.data.branchId,
      customSummaryMarkdown: parsed.data.summaryMarkdown,
      useAi: parsed.data.useAi,
      model: parsed.data.model,
      forceRefresh: parsed.data.forceRefresh,
    });
    const res = NextResponse.json({ success: true, summary });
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
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const url = new URL(req.url);
    const branchId = url.searchParams.get("branchId")?.trim() || "main";
    const deleted = getConversationSummaryRepository().deleteSummary(actor, id, branchId);
    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
