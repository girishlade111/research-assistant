import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { SqliteMcpRepository } from "@/lib/engine/mcp/repository";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";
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
    assertPermission(actor, "conversations:read");
    const { serverId } = await context.params;
    const url = new URL(req.url);
    const uri = url.searchParams.get("uri");
    const promptName = url.searchParams.get("prompt");
    const projectId = url.searchParams.get("projectId") ?? undefined;

    const repo = new SqliteMcpRepository();
    if (uri) {
      const content = await repo.readResource(actor, serverId, uri, projectId);
      const res = NextResponse.json({ content, untrusted: true });
      attachSessionCookie(res, access);
      return res;
    }
    if (promptName) {
      const prompt = await repo.getPrompt(actor, serverId, promptName);
      const res = NextResponse.json({ prompt, untrusted: true });
      attachSessionCookie(res, access);
      return res;
    }

    const server = repo.getServer(actor, serverId);
    if (!server) {
      throw new ResearchError("MCP server not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({
      resources: repo.listCachedResources(serverId),
      prompts: repo.listCachedPrompts(serverId),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
