import { NextResponse } from "next/server";
import { pauseResearchJob } from "@/lib/engine/run/worker";
import { getResearchRepository } from "@/lib/engine/run/store";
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
    const repo = getResearchRepository();
    const paused = pauseResearchJob(id, repo);

    const response = NextResponse.json({
      success: true,
      researchId: id,
      pauseRequested: paused,
      state: repo.getRun(id)?.state,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
