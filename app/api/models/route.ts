import { NextResponse } from "next/server";
import { ProviderIdSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getModelCatalogService } from "@/lib/engine/models/registry";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const rawProvider = url.searchParams.get("provider");
    const providerParsed = rawProvider ? ProviderIdSchema.safeParse(rawProvider) : null;

    const catalogService = getModelCatalogService();
    const { models, providers } = catalogService.listCatalog(actor, {
      provider: providerParsed?.success ? providerParsed.data : undefined,
      search: url.searchParams.get("search") || undefined,
      freeOnly: url.searchParams.get("freeOnly") === "1",
      requiresVision: url.searchParams.get("vision") === "1",
      requiresTools: url.searchParams.get("tools") === "1",
      onlyConfigured: url.searchParams.get("configuredOnly") === "1",
    });

    const res = NextResponse.json({
      success: true,
      models,
      providers,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
