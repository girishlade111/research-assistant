import { NextResponse } from "next/server";
import { ConnectorUpdateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteConnectorRepository } from "@/lib/engine/connectors/repository";
import { listConnectorSyncJobs } from "@/lib/engine/connectors/sync";
import { ResearchError } from "@/lib/engine/errors";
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
  context: { params: Promise<{ connectorId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { connectorId } = await context.params;
    const repo = new SqliteConnectorRepository();
    const connector = repo.getConnector(actor, connectorId);
    if (!connector) {
      throw new ResearchError("Connector instance not found", "invalid_request", { statusCode: 404 });
    }
    const syncJobs = listConnectorSyncJobs(actor, connectorId);
    const res = NextResponse.json({ connector, syncJobs });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ connectorId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");
    const { connectorId } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = ConnectorUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid connector update", "invalid_request", {
        statusCode: 400,
      });
    }

    const repo = new SqliteConnectorRepository();
    const { action, ...fields } = parsed.data;
    if (action === "test") {
      const connector = await repo.testConnection(actor, connectorId, req.signal);
      const res = NextResponse.json({ connector });
      attachSessionCookie(res, access);
      return res;
    }
    if (action === "disconnect") {
      const connector = await repo.disconnectAndRevoke(actor, connectorId);
      const res = NextResponse.json({ connector });
      attachSessionCookie(res, access);
      return res;
    }
    if (action === "refresh_token") {
      const existing = repo.getConnector(actor, connectorId);
      if (!existing) {
        throw new ResearchError("Connector instance not found", "invalid_request", { statusCode: 404 });
      }
      await repo.oauthService.refreshAccessToken(actor, connectorId, existing.providerKey);
      const res = NextResponse.json({ connector: repo.getConnector(actor, connectorId) });
      attachSessionCookie(res, access);
      return res;
    }

    const enabled =
      action === "enable" ? true : action === "disable" ? false : fields.enabled;
    const connector = repo.updateConnector(actor, connectorId, { ...fields, enabled });
    const res = NextResponse.json({ connector });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ connectorId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { connectorId } = await context.params;
    const repo = new SqliteConnectorRepository();
    await repo.disconnectAndRevoke(actor, connectorId).catch(() => {});
    const deleted = repo.deleteConnector(actor, connectorId);
    if (!deleted) {
      throw new ResearchError("Connector instance not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ deleted: true });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
