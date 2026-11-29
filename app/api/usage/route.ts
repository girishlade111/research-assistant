import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { getUsageRepository } from "@/lib/engine/usage/repository";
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
    const conversationId = url.searchParams.get("conversationId") || undefined;
    const daysRaw = Number.parseInt(url.searchParams.get("days") || "", 10);
    const days = Number.isFinite(daysRaw) && daysRaw > 0 ? Math.min(daysRaw, 365) : undefined;

    const repo = getUsageRepository();
    const summary = repo.getSummary(actor, { conversationId, days });
    const res = NextResponse.json({ success: true, summary });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
