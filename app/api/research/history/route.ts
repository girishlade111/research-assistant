import { NextResponse } from "next/server";
import { getResearchRepository } from "@/lib/engine/run/store";
import { authenticateRequest, attachSessionCookie } from "@/lib/engine/security/access";
import { errorJsonResponse } from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const access = authenticateRequest(req);
    const repo = getResearchRepository();
    const url = new URL(req.url);
    const limit = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("limit") || "30", 10) || 30));

    const runs = repo.listRunsBySession(access.sessionId, limit).map((r) => ({
      id: r.id,
      query: r.query,
      workflowMode: r.workflowMode,
      mode: r.mode,
      selectedModel: r.selectedModel,
      state: r.state,
      partialReason: r.partialReason,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      completedAt: r.completedAt,
    }));

    const response = NextResponse.json({
      success: true,
      runs,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
