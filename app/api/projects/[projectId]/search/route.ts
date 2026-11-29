import { NextResponse } from "next/server";
import { searchAuthorizedScope } from "@/lib/engine/projects/search";
import type { ProjectSearchHit } from "@/lib/core/projects";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";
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
    const query = url.searchParams.get("q")?.trim() ?? "";
    const typesParam = url.searchParams.get("types")?.trim();
    const types = typesParam
      ? (typesParam
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean) as Array<ProjectSearchHit["resourceType"]>)
      : undefined;
    const limit = Number.parseInt(url.searchParams.get("limit") || "40", 10);
    const offset = Number.parseInt(url.searchParams.get("offset") || "0", 10);

    const results = searchAuthorizedScope(actor, {
      query,
      projectId: url.searchParams.get("workspaceScope") === "1" ? undefined : projectId,
      workspaceId: url.searchParams.get("workspaceId")?.trim() || undefined,
      types,
      limit: Number.isFinite(limit) ? limit : 40,
      offset: Number.isFinite(offset) ? offset : 0,
    });

    const res = NextResponse.json({ success: true, ...results });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
