import { NextResponse } from "next/server";
import { MemoryCreateSchema, MemorySuggestionActionSchema } from "@/lib/core/validation";
import type { MemoryCategory, MemoryScope, MemoryStatus } from "@/lib/core/knowledge";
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

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const repo = getMemoryRepository();

    if (url.searchParams.get("export") === "1") {
      const projectId = url.searchParams.get("projectId")?.trim() || undefined;
      const bundle = repo.exportMemories(actor, projectId);
      const res = NextResponse.json({ success: true, ...bundle });
      attachSessionCookie(res, access);
      return res;
    }

    const scope = url.searchParams.get("scope")?.trim() as MemoryScope | undefined;
    const workspaceId = url.searchParams.get("workspaceId")?.trim() || undefined;
    const projectId = url.searchParams.get("projectId")?.trim() || undefined;
    const category = url.searchParams.get("category")?.trim() as MemoryCategory | undefined;
    const status = url.searchParams.get("status")?.trim() as MemoryStatus | undefined;
    const search = url.searchParams.get("search")?.trim() || undefined;

    const memories = repo.listMemories(actor, {
      scope: scope || undefined,
      workspaceId,
      projectId,
      category: category || undefined,
      status: status || undefined,
      search,
    });
    const preferences = repo.getPreferences(actor);

    const res = NextResponse.json({ success: true, memories, preferences });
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
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const repo = getMemoryRepository();

    if (body && typeof body === "object" && "action" in body) {
      const parsedAction = MemorySuggestionActionSchema.safeParse(body);
      if (!parsedAction.success) {
        throw new ResearchError(
          parsedAction.error.issues[0]?.message || "Invalid memory action",
          "invalid_request",
          { statusCode: 400 }
        );
      }
      const act = parsedAction.data;
      if (act.action === "clear_scope") {
        const scope = act.scope === "project" ? "project" : "personal";
        const result = repo.clearScopeMemory(actor, { scope, projectId: act.projectId });
        const res = NextResponse.json({ success: true, ...result });
        attachSessionCookie(res, access);
        return res;
      }
      if ((act.action === "accept" || act.action === "reject") && act.memoryId) {
        const memory = repo.reviewSuggestion(actor, act.memoryId, act.action);
        if (!memory) {
          throw new ResearchError("Memory suggestion not found", "invalid_request", { statusCode: 404 });
        }
        const res = NextResponse.json({ success: true, memory });
        attachSessionCookie(res, access);
        return res;
      }
      if (act.action === "suggest" && act.content && act.category) {
        const created = repo.createMemory(actor, {
          scope: act.scope ?? "personal",
          workspaceId: act.workspaceId,
          projectId: act.projectId,
          conversationId: act.conversationId,
          category: act.category,
          content: act.content,
          origin: "AI_SUGGESTED",
        });
        const res = NextResponse.json({ success: true, ...created }, { status: 201 });
        attachSessionCookie(res, access);
        return res;
      }
      throw new ResearchError("Incomplete memory action parameters", "invalid_request", { statusCode: 400 });
    }

    const parsed = MemoryCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid memory creation payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const created = repo.createMemory(actor, parsed.data);
    const res = NextResponse.json(
      { success: true, ...created },
      { status: created.deduplicated ? 200 : 201 }
    );
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
