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
    const { access, run } = requireAuthorizedRun(req, id);
    const repo = getResearchRepository();

    const response = NextResponse.json({
      success: true,
      run,
      plan: repo.getPlan(id),
      budgetUsage: repo.getBudgetUsage(id),
      hasReport: Boolean(repo.getReport(id)),
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
