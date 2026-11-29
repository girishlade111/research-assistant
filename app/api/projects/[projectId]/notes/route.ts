import { NextResponse } from "next/server";
import { ProjectNoteCreateSchema, ProjectNoteUpdateSchema } from "@/lib/core/validation";
import { getProjectResourceRepository } from "@/lib/engine/projects/resources";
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
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const url = new URL(req.url);
    const folderId = url.searchParams.get("folderId")?.trim() || undefined;
    const search = url.searchParams.get("search")?.trim() || undefined;

    const notes = getProjectResourceRepository().listNotes(actor, projectId, {
      folderId,
      search,
    });
    const res = NextResponse.json({ success: true, notes });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const body = (await req.json().catch(() => null)) as {
      duplicateNoteId?: string;
    } | null;

    if (body?.duplicateNoteId && typeof body.duplicateNoteId === "string") {
      const copied = getProjectResourceRepository().duplicateNote(
        actor,
        projectId,
        body.duplicateNoteId
      );
      if (!copied) {
        throw new ResearchError("Note not found", "invalid_request", { statusCode: 404 });
      }
      const res = NextResponse.json({ success: true, note: copied }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    const parsed = ProjectNoteCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid note payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const note = getProjectResourceRepository().createNote(actor, projectId, parsed.data);
    const res = NextResponse.json({ success: true, note }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const body = (await req.json().catch(() => null)) as { id?: string } | null;
    const noteId = body?.id;
    if (!noteId || typeof noteId !== "string") {
      throw new ResearchError("Note id is required", "invalid_request", { statusCode: 400 });
    }
    const { id: _ignored, ...rest } = body;
    void _ignored;
    const parsed = ProjectNoteUpdateSchema.safeParse(rest);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid note update",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const note = getProjectResourceRepository().updateNote(actor, projectId, noteId, parsed.data);
    if (!note) {
      throw new ResearchError("Note not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ success: true, note });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const noteId = new URL(req.url).searchParams.get("noteId");
    if (!noteId) {
      throw new ResearchError("noteId query parameter required", "invalid_request", { statusCode: 400 });
    }
    const deleted = getProjectResourceRepository().deleteNote(actor, projectId, noteId);
    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
