import { NextResponse } from "next/server";
import type { IntegrationScope } from "@/lib/core/integrations";
import { McpServerCreateSchema, McpServerImportSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { SqliteMcpRepository } from "@/lib/engine/mcp/repository";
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
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "capabilities:read");
    const url = new URL(req.url);
    const scope = url.searchParams.get("scope") as IntegrationScope | null;
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const workspaceId = url.searchParams.get("workspaceId") ?? undefined;

    const repo = new SqliteMcpRepository();
    const res = NextResponse.json({
      servers: repo.listServers(actor, { scope: scope ?? undefined, projectId, workspaceId }),
      discoveredTools: repo.listDiscoveredTools(actor),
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
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "mcp_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ResearchError("Invalid JSON body", "invalid_request", { statusCode: 400 });
    }

    const repo = new SqliteMcpRepository();
    if ("configJson" in body) {
      const parsedImport = McpServerImportSchema.safeParse(body);
      if (!parsedImport.success) {
        throw new ResearchError(parsedImport.error.issues[0]?.message || "Invalid import config", "invalid_request", {
          statusCode: 400,
        });
      }
      const server = await repo.importRemoteConfig(
        actor,
        parsedImport.data.configJson,
        parsedImport.data.scope,
        parsedImport.data.workspaceId,
        parsedImport.data.projectId
      );
      const res = NextResponse.json({ server }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    const parsed = McpServerCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid MCP server config", "invalid_request", {
        statusCode: 400,
      });
    }
    const server = await repo.createServer(actor, parsed.data);
    const res = NextResponse.json({ server }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
