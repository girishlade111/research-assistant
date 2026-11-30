import { NextResponse } from "next/server";
import { OAuthInitiateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteConnectorRepository } from "@/lib/engine/connectors/repository";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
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
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");

    const body = await req.json().catch(() => null);
    const parsed = OAuthInitiateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid OAuth initiate payload", "invalid_request", {
        statusCode: 400,
      });
    }

    const repo = new SqliteConnectorRepository();
    let connectorInstanceId = parsed.data.connectorInstanceId;
    if (!connectorInstanceId) {
      const created = repo.createConnector(actor, {
        providerKey: parsed.data.providerKey,
        scope: parsed.data.scope,
        workspaceId: parsed.data.workspaceId,
        projectId: parsed.data.projectId,
        name: parsed.data.name || `${parsed.data.providerKey} Connection`,
        authMode: "oauth2",
      });
      connectorInstanceId = created.id;
    } else {
      repo.assertConnectorInScope(actor, connectorInstanceId, { projectId: parsed.data.projectId });
    }

    const requestOrigin = new URL(req.url).origin;
    const initiated = repo.oauthService.initiateAuthorization(actor, {
      providerKey: parsed.data.providerKey,
      connectorInstanceId,
      requestOrigin,
      redirectUri: parsed.data.redirectUri,
      requestedScopes: parsed.data.requestedScopes,
    });

    const res = NextResponse.json(initiated, { status: 200 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
