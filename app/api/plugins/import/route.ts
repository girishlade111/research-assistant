import { NextResponse } from "next/server";
import { PluginImportSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { parseAndValidatePluginManifest } from "@/lib/engine/plugins/catalog";
import { SqlitePluginRepository } from "@/lib/engine/plugins/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "plugins_import");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");

    const body = await req.json().catch(() => null);
    const parsed = PluginImportSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid plugin import payload", "invalid_request", {
        statusCode: 400,
      });
    }
    const manifest = parseAndValidatePluginManifest(parsed.data.manifestRaw, parsed.data.format);
    const repo = new SqlitePluginRepository();
    const installed = repo.installFromManifest(actor, {
      manifest,
      scope: parsed.data.scope,
      workspaceId: parsed.data.workspaceId,
      projectId: parsed.data.projectId,
      isBuiltin: false,
      // Imported plugins never grant extra permissions beyond explicit operator approval later; keep disabled/reviewable or default safe
      grantedPermissions: manifest.requestedPermissions.filter((p) => actor.permissions.includes(p)),
      changeNote: `Imported (${parsed.data.format})`,
    });

    const res = NextResponse.json({ plugin: installed }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
