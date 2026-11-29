import { NextResponse } from "next/server";
import {
  ProjectCollectionCreateSchema,
  ProjectCollectionItemAddSchema,
} from "@/lib/core/validation";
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
    const collectionId = url.searchParams.get("collectionId")?.trim();
    const repo = getProjectResourceRepository();

    if (collectionId) {
      const items = repo.listCollectionItems(actor, projectId, collectionId);
      const res = NextResponse.json({ success: true, collectionId, items });
      attachSessionCookie(res, access);
      return res;
    }

    const collections = repo.listCollections(actor, projectId);
    const res = NextResponse.json({ success: true, collections });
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
      collectionId?: string;
    } | null;
    const repo = getProjectResourceRepository();

    if (body?.collectionId) {
      const { collectionId, ...rest } = body;
      const parsedItem = ProjectCollectionItemAddSchema.safeParse(rest);
      if (!parsedItem.success) {
        throw new ResearchError(
          parsedItem.error.issues[0]?.message || "Invalid collection item payload",
          "invalid_request",
          { statusCode: 400 }
        );
      }
      const item = repo.addItemToCollection(actor, projectId, collectionId, parsedItem.data);
      const res = NextResponse.json({ success: true, item }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    const parsed = ProjectCollectionCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid collection payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const collection = repo.createCollection(actor, projectId, parsed.data);
    const res = NextResponse.json({ success: true, collection }, { status: 201 });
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
    const url = new URL(req.url);
    const collectionId = url.searchParams.get("collectionId");
    const itemId = url.searchParams.get("itemId");
    if (!collectionId) {
      throw new ResearchError("collectionId query parameter required", "invalid_request", {
        statusCode: 400,
      });
    }

    const repo = getProjectResourceRepository();
    const deleted = itemId
      ? repo.removeCollectionItem(actor, projectId, collectionId, itemId)
      : repo.deleteCollection(actor, projectId, collectionId);

    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
