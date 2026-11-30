import { NextResponse } from "next/server";
import { WorkflowImportSchema } from "@/lib/core/validation";
import { SqliteWorkflowRepository } from "@/lib/engine/workflows/repository";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "workflows_import");
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = WorkflowImportSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid workflow import", "invalid_request", {
        statusCode: 400,
      });
    }
    const workflow = new SqliteWorkflowRepository().importWorkflowBundle(actor, parsed.data);
    const res = NextResponse.json({ workflow }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
