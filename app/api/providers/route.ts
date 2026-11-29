import { NextResponse } from "next/server";
import { ProviderConfigUpsertSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { PROVIDER_DESCRIPTORS } from "@/lib/engine/providers/endpoints";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { isCredentialEncryptionConfigured } from "@/lib/engine/security/secrets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const repo = getProviderConfigRepository();
    const providers = repo.listProviders(actor);
    const res = NextResponse.json({
      success: true,
      byokEncryptionConfigured: isCredentialEncryptionConfigured(),
      descriptors: PROVIDER_DESCRIPTORS,
      providers,
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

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
    const parsed = ProviderConfigUpsertSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid provider payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const repo = getProviderConfigRepository();
    const provider = await repo.upsertProviderConfig(actor, parsed.data);
    const res = NextResponse.json({ success: true, provider }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
