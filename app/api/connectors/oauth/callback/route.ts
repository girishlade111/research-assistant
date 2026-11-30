import { NextResponse } from "next/server";
import type { ConnectorProviderKey } from "@/lib/core/integrations";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteConnectorRepository } from "@/lib/engine/connectors/repository";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code") ?? "";
    const providerKey = (url.searchParams.get("providerKey") as ConnectorProviderKey | null) ?? undefined;

    const result = await new SqliteConnectorRepository().oauthService.completeCallback(actor, {
      state,
      code,
      expectedOrigin: url.origin,
      providerKey,
    });

    const res = NextResponse.json({ connected: true, ...result });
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
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    const url = new URL(req.url);
    const body = (await req.json().catch(() => null)) as {
      state?: string;
      code?: string;
      providerKey?: ConnectorProviderKey;
    } | null;

    const result = await new SqliteConnectorRepository().oauthService.completeCallback(actor, {
      state: body?.state ?? "",
      code: body?.code ?? "",
      expectedOrigin: url.origin,
      providerKey: body?.providerKey,
    });

    const res = NextResponse.json({ connected: true, ...result });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
