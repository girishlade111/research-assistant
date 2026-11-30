import { NextResponse } from "next/server";
import { AutomationUpdateSchema } from "@/lib/core/validation";
import { resolveActorExecutionApiKeys } from "@/lib/engine/api/actor-keys";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import {
  SqliteAutomationRepository,
  triggerAutomationRun,
} from "@/lib/engine/automations/repository";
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

export async function GET(req: Request, context: { params: Promise<{ automationId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:read");
    const { automationId } = await context.params;
    const repo = new SqliteAutomationRepository();
    const automation = repo.requireAutomation(actor, automationId);
    const runs = repo.listRuns(actor, automationId, 40);

    const res = NextResponse.json({ automation, runs });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function PATCH(req: Request, context: { params: Promise<{ automationId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin PATCH rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");
    const { automationId } = await context.params;

    const body = await req.json().catch(() => null);
    const parsed = AutomationUpdateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid automation update",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const d = parsed.data;
    const repo = new SqliteAutomationRepository();

    if (d.actionCommand === "run_now") {
      const result = await triggerAutomationRun({
        actor,
        automationId,
        triggerType: "manual",
        apiKeys: resolveActorExecutionApiKeys(actor),
        allowPaidModel: d.budget?.allowPaidModel ?? false,
        mockMode: false,
      });
      const res = NextResponse.json({
        automation: repo.requireAutomation(actor, automationId),
        run: result.run,
        deduplicated: result.deduplicated,
      });
      attachSessionCookie(res, access);
      return res;
    }

    let enabledPatch = d.enabled;
    let pausedPatch = d.paused;
    if (d.actionCommand === "enable") enabledPatch = true;
    if (d.actionCommand === "disable") enabledPatch = false;
    if (d.actionCommand === "pause") pausedPatch = true;
    if (d.actionCommand === "resume") pausedPatch = false;

    const automation = repo.updateAutomation(actor, automationId, {
      name: d.name,
      description: d.description,
      trigger: d.trigger,
      action: d.action,
      budget: d.budget,
      enabled: enabledPatch,
      paused: pausedPatch,
    });
    const res = NextResponse.json({ automation });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function DELETE(req: Request, context: { params: Promise<{ automationId: string }> }) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin DELETE rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "conversations_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:write");
    const { automationId } = await context.params;

    const deleted = new SqliteAutomationRepository().deleteAutomation(actor, automationId);
    if (!deleted) {
      throw new ResearchError("Automation not found", "invalid_request", { statusCode: 404 });
    }
    const res = NextResponse.json({ deleted: true, automationId });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
