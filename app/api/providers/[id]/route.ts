import { NextResponse } from "next/server";
import { ProviderConfigPatchSchema, ProviderIdSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const providerParsed = ProviderIdSchema.safeParse(id);
    if (!providerParsed.success) {
      throw new ResearchError("Unsupported provider identifier", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const body = await req.json().catch(() => null);
    const parsed = ProviderConfigPatchSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid provider update payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const repo = getProviderConfigRepository();
    const provider = await repo.upsertProviderConfig(actor, {
      providerId: providerParsed.data,
      ...parsed.data,
    });
    const res = NextResponse.json({ success: true, provider });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const { id } = await context.params;
    const providerParsed = ProviderIdSchema.safeParse(id);
    if (!providerParsed.success) {
      throw new ResearchError("Unsupported provider identifier", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const repo = getProviderConfigRepository();
    const deleted = repo.deleteProviderConfig(actor, providerParsed.data);
    const res = NextResponse.json({ success: true, deleted });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
