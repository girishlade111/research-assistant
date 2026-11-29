import { NextResponse } from "next/server";
import { exportProjectBundle } from "@/lib/engine/projects/export";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ projectId: string }> }
) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { projectId } = await context.params;
    const url = new URL(req.url);
    const includeConversations = url.searchParams.get("includeConversations") !== "false";
    const includeReports = url.searchParams.get("includeReports") !== "false";

    const bundle = exportProjectBundle(actor, projectId, {
      includeConversations,
      includeReports,
    });

    const slug =
      bundle.project.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48) || "project";

    const res = new NextResponse(JSON.stringify(bundle, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${slug}-export.json"`,
      },
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
