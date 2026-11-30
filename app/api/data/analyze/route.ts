import { NextResponse } from "next/server";
import type { DatasetContentModel, SpreadsheetWorkbookModel } from "@/lib/core/artifacts";
import { DataAnalysisRequestSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import {
  analyzeDatasetDeterministic,
  computePearsonCorrelation,
  parseCsvOrJsonToDataset,
  pivotDatasetSummary,
  transformDatasetDeterministic,
} from "@/lib/engine/artifacts/data-analysis";
import { SqliteArtifactRepository } from "@/lib/engine/artifacts/repository";
import { evaluateWorkbookFormulas, summarizeSpreadsheetSheet } from "@/lib/engine/artifacts/spreadsheet";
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
    enforceRateLimit(req, "conversations_read");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "conversations:read");

    const body = await req.json().catch(() => null);
    const parsed = DataAnalysisRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(
        parsed.error.issues[0]?.message || "Invalid data analysis request",
        "invalid_request",
        { statusCode: 400 }
      );
    }

    const d = parsed.data;
    const repo = new SqliteArtifactRepository();
    let dataset: DatasetContentModel | undefined;

    if (d.artifactId) {
      const art = repo.requireArtifact(actor, d.artifactId, d.projectId);
      if (art.artifactType === "SPREADSHEET" && art.structuredData) {
        const evaluated = evaluateWorkbookFormulas(art.structuredData as SpreadsheetWorkbookModel);
        const sheet =
          evaluated.sheets.find((s) => s.id === evaluated.activeSheetId) ?? evaluated.sheets[0];
        const jsonRows = (sheet?.rows ?? []).map((row) => {
          const rec: Record<string, unknown> = {};
          for (const col of sheet.columns) {
            rec[col.label] = row[col.key]?.computed ?? row[col.key]?.raw ?? null;
          }
          return rec;
        });
        dataset = parseCsvOrJsonToDataset({ title: art.name, jsonRows });
        if (d.operation === "profile") {
          const analysis = analyzeDatasetDeterministic(dataset);
          const sheetSummary = sheet ? summarizeSpreadsheetSheet(sheet) : null;
          const res = NextResponse.json({
            engine: "deterministic_typescript",
            codeExecutionUsed: false,
            dataset,
            analysis,
            sheetSummary,
          });
          attachSessionCookie(res, access);
          return res;
        }
      } else if (art.artifactType === "DATASET" && art.structuredData) {
        dataset = art.structuredData as DatasetContentModel;
      } else if (art.contentText) {
        dataset = parseCsvOrJsonToDataset({ title: art.name, csvText: art.contentText });
      }
    } else if (d.csvText !== undefined || d.jsonRows !== undefined) {
      dataset = parseCsvOrJsonToDataset({
        title: d.artifactName ?? "Inline Dataset",
        csvText: d.csvText,
        jsonRows: d.jsonRows,
      });
    }

    if (!dataset) {
      throw new ResearchError("Provide artifactId, csvText, or jsonRows", "invalid_request", {
        statusCode: 400,
      });
    }

    let resultPayload: Record<string, unknown>;
    if (d.operation === "transform") {
      const transformed = transformDatasetDeterministic(dataset, {
        selectColumns: d.selectColumns,
        renameColumns: d.renameColumns,
        filterColumn: d.filterColumn,
        filterOp: d.filterOp,
        filterValue: d.filterValue,
        deduplicate: d.deduplicate,
      });
      const analysis = analyzeDatasetDeterministic(transformed);
      resultPayload = { dataset: transformed, analysis };
    } else if (d.operation === "pivot") {
      if (!d.groupByColumn) {
        throw new ResearchError("groupByColumn is required for pivot", "invalid_request", {
          statusCode: 400,
        });
      }
      const pivot = pivotDatasetSummary(dataset, {
        groupByColumn: d.groupByColumn,
        valueColumn: d.valueColumn,
        aggregation: d.aggregation,
      });
      resultPayload = { dataset, pivot };
    } else if (d.operation === "correlate") {
      if (!d.valueColumn || !d.compareColumn) {
        throw new ResearchError(
          "valueColumn and compareColumn are required for correlate",
          "invalid_request",
          { statusCode: 400 }
        );
      }
      const correlation = computePearsonCorrelation(dataset, d.valueColumn, d.compareColumn);
      resultPayload = { dataset, correlation };
    } else {
      const analysis = analyzeDatasetDeterministic(dataset);
      resultPayload = { dataset, analysis };
    }

    let persistedArtifact = undefined;
    if (d.persistAsArtifact) {
      assertPermission(actor, "conversations:write");
      persistedArtifact = repo.createArtifact(actor, {
        name: d.artifactName || dataset.title || "Analyzed Dataset",
        artifactType: "DATASET",
        structuredData: (resultPayload.dataset as DatasetContentModel) ?? dataset,
        projectId: d.projectId,
        verificationStatus: "DETERMINISTIC_COMPUTED",
        creationMethod: "dataset_transform",
        authorKind: "system",
      });
    }

    const res = NextResponse.json({
      engine: "deterministic_typescript",
      codeExecutionUsed: false,
      ...resultPayload,
      ...(persistedArtifact ? { artifact: persistedArtifact } : {}),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
