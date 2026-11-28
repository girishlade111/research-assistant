import { NextResponse } from "next/server";
import { cancelResearchJob } from "@/lib/engine/run/worker";
import { validateSameOrigin } from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import { errorJsonResponse, requireAuthorizedRun } from "@/lib/engine/api/validation";
import { attachSessionCookie } from "@/lib/engine/security/access";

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
    const cancelled = cancelResearchJob(id);

    const response = NextResponse.json({
      success: true,
      researchId: id,
      cancelled,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
