import { NextResponse } from "next/server";
import type { ConnectorProviderKey, IntegrationScope } from "@/lib/core/integrations";
import { ConnectorCreateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteConnectorRepository } from "@/lib/engine/connectors/repository";
import { ensureConnectorSyncJobRegistered } from "@/lib/engine/connectors/sync";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    ensureConnectorSyncJobRegistered();
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "capabilities:read");
    const url = new URL(req.url);
    const scope = url.searchParams.get("scope") as IntegrationScope | null;
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const workspaceId = url.searchParams.get("workspaceId") ?? undefined;
    const providerKey = url.searchParams.get("providerKey") as ConnectorProviderKey | null;

    const repo = new SqliteConnectorRepository();
    const res = NextResponse.json({
      catalog: repo.listCatalog(),
      connectors: repo.listConnectors(actor, {
        scope: scope ?? undefined,
        projectId,
        workspaceId,
        providerKey: providerKey ?? undefined,
      }),
      activity: repo.listActivity(actor, 30),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(req: Request) {
  let access;
  try {
    ensureConnectorSyncJobRegistered();
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "connectors_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");

    const body = await req.json().catch(() => null);
    const parsed = ConnectorCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid connector configuration", "invalid_request", {
        statusCode: 400,
      });
    }

    const connector = new SqliteConnectorRepository().createConnector(actor, parsed.data);
    const res = NextResponse.json({ connector }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
