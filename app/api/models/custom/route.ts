import { NextResponse } from "next/server";
import { CustomModelRegisterSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { getModelCatalogService } from "@/lib/engine/models/registry";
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
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const body = await req.json().catch(() => null);
    const parsed = CustomModelRegisterSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid custom model payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const catalogService = getModelCatalogService();
    const model = await catalogService.registerCustomModel(actor, parsed.data);
    const res = NextResponse.json({ success: true, model }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
