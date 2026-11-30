import { NextResponse } from "next/server";
import { PluginUpdateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { SqlitePluginRepository } from "@/lib/engine/plugins/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ installedId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { installedId } = await context.params;
    const repo = new SqlitePluginRepository();
    const plugin = repo.getInstalled(actor, installedId);
    if (!plugin) {
      throw new ResearchError("Installed plugin not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ plugin, versions: repo.listVersions(actor, installedId) });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ installedId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");
    const { installedId } = await context.params;
    const body = await req.json().catch(() => null);
    const parsed = PluginUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid update payload", "invalid_request", {
        statusCode: 400,
      });
    }

    const repo = new SqlitePluginRepository();
    if (parsed.data.action === "test") {
      const tested = await repo.testConnection(actor, installedId);
      const res = NextResponse.json({ plugin: tested });
      attachSessionCookie(res, access);
      return res;
    }

    const enabled =
      parsed.data.action === "enable"
        ? true
        : parsed.data.action === "disable"
          ? false
          : parsed.data.enabled;

    const plugin = repo.updateInstalled(actor, installedId, {
      ...parsed.data,
      enabled,
    });
    const res = NextResponse.json({ plugin });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ installedId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { installedId } = await context.params;
    const removed = new SqlitePluginRepository().removeInstalled(actor, installedId);
    if (!removed) {
      throw new ResearchError("Installed plugin not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ deleted: true });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
