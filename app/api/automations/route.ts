import { NextResponse } from "next/server";
import type { AutomationType } from "@/lib/core/automations";
import { AutomationCreateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { SqliteAutomationRepository, tickDueAutomations } from "@/lib/engine/automations/repository";
import { ResearchError } from "@/lib/engine/errors";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:read");
    const url = new URL(req.url);
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const automationType =
      (url.searchParams.get("automationType") as AutomationType | null) ?? undefined;

    const repo = new SqliteAutomationRepository();
    const automations = repo.listAutomations(actor, { projectId, automationType });
    const recentRuns = repo.listRuns(actor, undefined, 40);

    const res = NextResponse.json({ automations, recentRuns });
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
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");

    const body = await req.json().catch(() => null);
    if (body && typeof body === "object" && (body as { actionCommand?: string }).actionCommand === "tick_due") {
      const tick = await tickDueAutomations({ actor, mockMode: true });
      const res = NextResponse.json({ ticked: tick });
      attachSessionCookie(res, access);
      return res;
    }

    const parsed = AutomationCreateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid automation payload",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const automation = new SqliteAutomationRepository().createAutomation(actor, parsed.data);
    const res = NextResponse.json({ automation }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
