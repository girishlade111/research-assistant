import { NextResponse } from "next/server";
import { MemoryUpdateSchema } from "@/lib/core/validation";
import { getMemoryRepository } from "@/lib/engine/memory/repository";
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
  context: { params: Promise<{ memoryId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { memoryId } = await context.params;
    const memory = getMemoryRepository().getMemory(actor, memoryId);
    if (!memory) {
      throw new ResearchError("Memory not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ success: true, memory });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ memoryId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { memoryId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = MemoryUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid memory update",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const memory = getMemoryRepository().updateMemory(actor, memoryId, parsed.data);
    if (!memory) {
      throw new ResearchError("Memory not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ success: true, memory });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ memoryId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { memoryId } = await context.params;
    const deleted = getMemoryRepository().deleteMemory(actor, memoryId);
    if (!deleted) {
      throw new ResearchError("Memory not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ success: true, deleted: true });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
