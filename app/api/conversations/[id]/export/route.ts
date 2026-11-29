import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const url = new URL(req.url);
    const format = url.searchParams.get("format") === "json" ? "json" : "markdown";

    const repo = getConversationRepository();
    const exported = repo.exportConversation(actor, id, format);
    const res = new NextResponse(exported.body, {
      status: 200,
      headers: {
        "Content-Type": exported.contentType,
        "Content-Disposition": `attachment; filename="${exported.fileName}"`,
      },
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
