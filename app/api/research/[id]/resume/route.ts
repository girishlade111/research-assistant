import { NextResponse } from "next/server";
import { resumeResearchJob } from "@/lib/engine/run/worker";
import { validateSameOrigin, attachSessionCookie } from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import {
  errorJsonResponse,
  getApiKeysFromEnv,
  requireAuthorizedRun,
} from "@/lib/engine/api/validation";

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
    const apiKeys = getApiKeysFromEnv();
    const { run } = resumeResearchJob(id, apiKeys);

    const response = NextResponse.json({
      success: true,
      researchId: id,
      state: run.state,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
