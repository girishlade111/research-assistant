import { NextResponse } from "next/server";
import {
  ConnectorKnowledgeImportSchema,
  ConnectorSyncTriggerSchema,
} from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteConnectorRepository } from "@/lib/engine/connectors/repository";
import { runConnectorSync } from "@/lib/engine/connectors/sync";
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
    assertPermission(actor, "conversations:read");
    const { connectorId } = await context.params;

    const url = new URL(req.url);
    const resourceId = url.searchParams.get("resourceId");
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const folderId = url.searchParams.get("folderId") ?? undefined;
    const query = url.searchParams.get("query") ?? undefined;
    const cursor = url.searchParams.get("cursor") ?? undefined;
    const limit = url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : undefined;

    const repo = new SqliteConnectorRepository();
    if (resourceId) {
      const content = await repo.readResource(actor, connectorId, resourceId, {
        projectId,
        signal: req.signal,
      });
      const res = NextResponse.json({ content, untrusted: true });
      attachSessionCookie(res, access);
      return res;
    }

    const list = await repo.browseResources(actor, connectorId, {
      folderId,
      query,
      cursor,
      limit,
      projectId,
      signal: req.signal,
    });
    const res = NextResponse.json(list);
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(
  req: Request,
  context: { params: Promise<{ connectorId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");
    const { connectorId } = await context.params;

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ResearchError("Invalid JSON body", "invalid_request", { statusCode: 400 });
    }

    if ("resourceIds" in body && Array.isArray((body as { resourceIds: unknown }).resourceIds)) {
      const parsed = ConnectorKnowledgeImportSchema.safeParse(body);
      if (!parsed.success) {
        throw new ResearchError(parsed.error.issues[0]?.message || "Invalid knowledge import payload", "invalid_request", {
          statusCode: 400,
        });
      }
      const syncResult = await runConnectorSync(actor, {
        connectorInstanceId: connectorId,
        kbId: parsed.data.kbId,
        mode: parsed.data.mode,
        resourceIds: parsed.data.resourceIds,
        allowPaidEmbedding: parsed.data.allowPaidEmbedding,
        signal: req.signal,
      });
      const res = NextResponse.json(syncResult, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    const parsedSync = ConnectorSyncTriggerSchema.safeParse(body);
    if (!parsedSync.success) {
      throw new ResearchError(parsedSync.error.issues[0]?.message || "Invalid sync payload", "invalid_request", {
        statusCode: 400,
      });
    }
    const syncResult = await runConnectorSync(actor, {
      connectorInstanceId: connectorId,
      kbId: parsedSync.data.kbId,
      mode: parsedSync.data.mode,
      resourceIds: parsedSync.data.resourceIds,
      folderId: parsedSync.data.folderId,
      allowPaidEmbedding: parsedSync.data.allowPaidEmbedding,
      signal: req.signal,
    });
    const res = NextResponse.json(syncResult, { status: 200 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
