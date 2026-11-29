import { NextResponse } from "next/server";
import { ProviderIdSchema } from "@/lib/core/validation";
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
    const body = (await req.json().catch(() => ({}))) as { providerId?: string };
    const providerParsed = body.providerId
      ? ProviderIdSchema.safeParse(body.providerId)
      : null;

    const catalogService = getModelCatalogService();
    const result = await catalogService.refreshCatalog(actor, {
      providerId: providerParsed?.success ? providerParsed.data : undefined,
      signal: req.signal,
    });
    const catalog = catalogService.listCatalog(actor);

    const res = NextResponse.json({
      success: true,
      ...result,
      models: catalog.models,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
