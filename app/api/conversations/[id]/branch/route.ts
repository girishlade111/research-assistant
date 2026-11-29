import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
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
    const repo = getConversationRepository();
    const branches = repo.listBranches(actor, id);
    const res = NextResponse.json({ success: true, branches });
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
    const body = (await req.json().catch(() => null)) as { branchId?: string } | null;
    if (!body?.branchId?.trim()) {
      throw new ResearchError("branchId is required", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const repo = getConversationRepository();
    const messages = repo.switchBranch(actor, id, body.branchId.trim());
    const branches = repo.listBranches(actor, id);
    const res = NextResponse.json({ success: true, branchId: body.branchId.trim(), messages, branches });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
