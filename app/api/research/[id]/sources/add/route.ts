import { NextResponse } from "next/server";
import { ManualSourceAddSchema } from "@/lib/core/validation";
import { getResearchWorkspaceRepository } from "@/lib/engine/research/workspace-repository";
import { validateSameOrigin, attachSessionCookie } from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import { errorJsonResponse, requireAuthorizedRun } from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    const { id } = await context.params;
    const { access } = requireAuthorizedRun(req, id);
    const rawBody = await req.json().catch(() => null);
    const parsed = ManualSourceAddSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid manual source payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const result = await getResearchWorkspaceRepository().addManualSource(
      id,
      access.sessionId,
      parsed.data
    );
    const response = NextResponse.json({ success: true, ...result }, { status: 201 });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
