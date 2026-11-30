import { NextResponse } from "next/server";
import type { ChartSpecModel } from "@/lib/core/artifacts";
import { ChartGenerateSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { renderChartSvg } from "@/lib/engine/artifacts/data-analysis";
import { SqliteArtifactRepository } from "@/lib/engine/artifacts/repository";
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
    const parsed = ChartGenerateSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid chart specification",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const d = parsed.data;
    const spec: ChartSpecModel = {
      chartType: d.chartType,
      title: d.title,
      xLabel: d.xLabel,
      yLabel: d.yLabel,
      labels: d.labels,
      series: d.series,
    };
    const svg = renderChartSvg(spec);
    const artifact = d.persistAsArtifact
      ? new SqliteArtifactRepository().createArtifact(actor, {
          name: spec.title,
          artifactType: "CHART",
          contentText: svg,
          structuredData: spec,
          projectId: d.projectId,
          verificationStatus: "DETERMINISTIC_COMPUTED",
          creationMethod: "blank",
          authorKind: "system",
        })
      : undefined;

    const res = NextResponse.json({ spec, svg, artifact }, { status: d.persistAsArtifact ? 201 : 200 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
