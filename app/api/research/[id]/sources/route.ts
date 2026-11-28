import { NextResponse } from "next/server";
import { getResearchRepository } from "@/lib/engine/run/store";
import { errorJsonResponse, requireAuthorizedRun } from "@/lib/engine/api/validation";
import { attachSessionCookie } from "@/lib/engine/security/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { access } = requireAuthorizedRun(req, id);
    const repo = getResearchRepository();

    const response = NextResponse.json({
      success: true,
      researchId: id,
      sources: repo.getSources(id),
      evidenceCount: repo.getEvidenceList(id).length,
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
