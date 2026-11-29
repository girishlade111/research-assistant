import { NextResponse } from "next/server";
import { ReportVersionCreateSchema } from "@/lib/core/validation";
import { SqliteReportVersionRepository } from "@/lib/engine/report/versions-repository";
import { applyCitationStyleToMarkdown, regenerateReportSection } from "@/lib/engine/report/formatter";
import { getResearchWorkspaceRepository } from "@/lib/engine/research/workspace-repository";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { validateSameOrigin, attachSessionCookie } from "@/lib/engine/security/access";
import { ResearchError } from "@/lib/engine/errors";
import {
  errorJsonResponse,
  getApiKeysFromEnv,
  requireAuthorizedRun,
} from "@/lib/engine/api/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { access } = requireAuthorizedRun(req, id);
    const versions = new SqliteReportVersionRepository().listVersions(id, access.sessionId);
    const response = NextResponse.json({ success: true, versions });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}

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
    const parsed = ReportVersionCreateSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid report version payload",
        "invalid_request",
        { statusCode: 400, retryable: false }
      );
    }

    const workspaceRepo = getResearchWorkspaceRepository();
    const snapshot = workspaceRepo.getWorkspaceSnapshot(id, access.sessionId);
    if (!snapshot) {
      throw new ResearchError("Research workspace not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const versionRepo = new SqliteReportVersionRepository();
    const data = parsed.data;

    if (data.restoreVersionId) {
      const restored = versionRepo.restoreVersion(
        data.restoreVersionId,
        id,
        access.sessionId,
        snapshot.sources,
        snapshot.claims,
        snapshot.evidence
      );
      if (!restored) {
        throw new ResearchError("Report version not found", "invalid_request", {
          statusCode: 404,
          retryable: false,
        });
      }
      const response = NextResponse.json({ success: true, version: restored }, { status: 201 });
      attachSessionCookie(response, access);
      return response;
    }

    const latest = snapshot.reportVersions[0];
    let nextMarkdown = data.markdown ?? latest?.markdown ?? snapshot.report?.overview ?? "";

    if (data.regenerateSection) {
      const actor = actorFromAccessContext(access);
      const envKeys = getApiKeysFromEnv();
      const byokKeys = getProviderConfigRepository().resolveExecutionApiKeys(actor);
      const apiKeys = {
        nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
        openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
        providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
        providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
      };

      const regenerated = await regenerateReportSection({
        currentMarkdown: nextMarkdown,
        sectionHeading: data.regenerateSection,
        instruction: data.sectionInstruction,
        sources: snapshot.sources,
        evidence: snapshot.evidence,
        claims: snapshot.claims,
        selectedModel: snapshot.run.selectedModel,
        apiKeys,
      });
      nextMarkdown = regenerated.markdown;
    }

    if (data.citationStyle) {
      nextMarkdown = applyCitationStyleToMarkdown(
        nextMarkdown,
        snapshot.sources,
        data.citationStyle
      );
    }

    const created = versionRepo.createVersion({
      researchId: id,
      ownerScope: access.sessionId,
      authorKind: data.regenerateSection ? "ai" : "user",
      title: data.title ?? latest?.title ?? snapshot.run.title ?? snapshot.run.query,
      markdown: nextMarkdown,
      reportFormat: data.reportFormat ?? latest?.reportFormat,
      changeNote:
        data.changeNote ??
        (data.regenerateSection
          ? `Regenerated section: ${data.regenerateSection}`
          : "User report edit"),
      sources: snapshot.sources,
      claims: snapshot.claims,
      evidence: snapshot.evidence,
      forceNeedsReview: !data.regenerateSection,
    });

    const response = NextResponse.json({ success: true, version: created }, { status: 201 });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
