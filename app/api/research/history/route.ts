import { NextResponse } from "next/server";
import { getResearchRepository } from "@/lib/engine/run/store";
import { authenticateRequest, attachSessionCookie } from "@/lib/engine/security/access";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import type { ResearchState } from "@/lib/engine/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const access = authenticateRequest(req);
    const repo = getResearchRepository();
    const url = new URL(req.url);
    const limitParam = url.searchParams.get("limit");
    const parsedLimit = limitParam ? Number.parseInt(limitParam, 10) : 30;
    if (limitParam && (!Number.isFinite(parsedLimit) || parsedLimit < 1)) {
      throw new ResearchError("Invalid limit query parameter", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }
    const limit = Math.max(1, Math.min(100, parsedLimit || 30));
    const cursor = url.searchParams.get("cursor")?.trim() || undefined;
    const status = (url.searchParams.get("status")?.trim() || undefined) as ResearchState | undefined;
    const search = url.searchParams.get("search")?.trim() || undefined;
    const bookmarkedOnly = url.searchParams.get("bookmarked") === "true";
    const includeArchived = url.searchParams.get("archived") === "true";
    const workspaceId = url.searchParams.get("workspaceId")?.trim() || undefined;
    const projectId = url.searchParams.get("projectId")?.trim() || undefined;

    let page: ReturnType<typeof repo.listRunsBySessionPage>;
    try {
      page = repo.listRunsBySessionPage(access.sessionId, {
        limit,
        cursor,
        status,
        search,
        bookmarkedOnly,
        includeArchived,
        workspaceId,
        projectId,
      });
    } catch (err) {
      if (err instanceof Error && err.message === "INVALID_HISTORY_CURSOR") {
        throw new ResearchError("Invalid history cursor", "invalid_request", {
          statusCode: 400,
          retryable: false,
        });
      }
      throw err;
    }

    const runs = page.runs.map((r) => ({
      id: r.id,
      title: r.title,
      query: r.query,
      workflowMode: r.workflowMode,
      mode: r.mode,
      preset: r.preset,
      planDraftId: r.planDraftId,
      parentResearchId: r.parentResearchId,
      selectedModel: r.selectedModel,
      state: r.state,
      terminationReason: r.terminationReason,
      bookmarked: Boolean(r.bookmarked),
      archived: Boolean(r.archived),
      partialReason: r.partialReason,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      completedAt: r.completedAt,
    }));

    const response = NextResponse.json({
      success: true,
      runs,
      nextCursor: page.nextCursor,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
