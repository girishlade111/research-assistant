import { NextResponse } from "next/server";
import { KnowledgeSearchSchema } from "@/lib/core/validation";
import { searchKnowledge } from "@/lib/engine/knowledge/search";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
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
    const actor = actorFromAccessContext(access);

    const body = await req.json().catch(() => null);
    const parsed = KnowledgeSearchSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid knowledge search request",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const result = await searchKnowledge(actor, parsed.data);
    const res = NextResponse.json({ success: true, ...result });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
