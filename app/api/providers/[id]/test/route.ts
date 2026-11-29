import { NextResponse } from "next/server";
import { ProviderIdSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { providerGateway, resolveProviderCredentialFromKeys } from "@/lib/engine/providers/gateway";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "provider_test");
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const providerParsed = ProviderIdSchema.safeParse(id);
    if (!providerParsed.success) {
      throw new ResearchError("Unsupported provider identifier", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const providerId = providerParsed.data;
    const repo = getProviderConfigRepository();
    const apiKeys = repo.resolveExecutionApiKeys(actor);
    const cred = resolveProviderCredentialFromKeys(providerId, apiKeys);
    if (!cred.configured) {
      repo.recordConnectionTestResult(actor, providerId, {
        ok: false,
        error: "Provider credentials or base URL not configured",
      });
      throw new ResearchError(
        "Provider credentials or endpoint are not configured",
        "provider_auth",
        { provider: providerId, providerCode: "MISSING_CONFIGURATION", statusCode: 400 }
      );
    }

    try {
      const models = await providerGateway.discoverModels({
        providerId,
        apiKeys,
        signal: req.signal,
      });
      repo.recordConnectionTestResult(actor, providerId, { ok: true });
      const updated = repo
        .listProviders(actor)
        .find((p) => p.providerId === providerId);
      const res = NextResponse.json({
        success: true,
        ok: true,
        discoveredCount: models.length,
        provider: updated,
      });
      attachSessionCookie(res, access);
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Connection test failed";
      repo.recordConnectionTestResult(actor, providerId, { ok: false, error: msg });
      const updated = repo
        .listProviders(actor)
        .find((p) => p.providerId === providerId);
      const res = NextResponse.json(
        {
          success: false,
          ok: false,
          error: msg,
          provider: updated,
        },
        { status: 502 }
      );
      attachSessionCookie(res, access);
      return res;
    }
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
