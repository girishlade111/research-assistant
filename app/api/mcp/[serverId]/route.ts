import { NextResponse } from "next/server";
import { McpServerUpdateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { SqliteMcpRepository } from "@/lib/engine/mcp/repository";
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
  context: { params: Promise<{ serverId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { serverId } = await context.params;
    const repo = new SqliteMcpRepository();
    const server = repo.getServer(actor, serverId);
    if (!server) {
      throw new ResearchError("MCP server not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({
      server,
      tools: repo.listDiscoveredTools(actor, serverId),
      resources: repo.listCachedResources(serverId),
      prompts: repo.listCachedPrompts(serverId),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ serverId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");
    const { serverId } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = McpServerUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid MCP update payload", "invalid_request", {
        statusCode: 400,
      });
    }

    const repo = new SqliteMcpRepository();
    const { action, toolId, ...patchFields } = parsed.data;

    if (action === "connect" || action === "refresh") {
      const connected = await repo.connectAndDiscover(actor, serverId, req.signal);
      const res = NextResponse.json(connected);
      attachSessionCookie(res, access);
      return res;
    }
    if (action === "disconnect") {
      const server = await repo.disconnectServer(actor, serverId);
      const res = NextResponse.json({ server, tools: repo.listDiscoveredTools(actor, serverId) });
      attachSessionCookie(res, access);
      return res;
    }
    if (action === "grant_tool" || action === "revoke_tool") {
      if (!toolId) {
        throw new ResearchError("toolId is required for grant_tool/revoke_tool", "invalid_request", { statusCode: 400 });
      }
      const tool = repo.setToolAuthorization(actor, serverId, toolId, action === "grant_tool");
      const res = NextResponse.json({ tool, tools: repo.listDiscoveredTools(actor, serverId) });
      attachSessionCookie(res, access);
      return res;
    }

    const enabled =
      action === "enable" ? true : action === "disable" ? false : patchFields.enabled;
    const server = await repo.updateServer(actor, serverId, { ...patchFields, enabled });
    const res = NextResponse.json({ server });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ serverId: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { serverId } = await context.params;
    const deleted = await new SqliteMcpRepository().deleteServer(actor, serverId);
    if (!deleted) {
      throw new ResearchError("MCP server not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ deleted: true });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
