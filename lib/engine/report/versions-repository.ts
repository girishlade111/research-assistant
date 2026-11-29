import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ResearchReportFormat,
  ResearchReportVersionRecord,
} from "../../core/research";
import type {
  CitationValidationSummary,
  Evidence,
  ResearchClaim,
  ResearchResult,
  ResearchSource,
} from "../types";
import { getResearchRepository } from "../run/store";
import { validateAndNormalizeReportCitations } from "../verify/citations";

function getDbHandle(): DatabaseSync {
  const repo = getResearchRepository() as unknown as {
    getDatabaseHandle?: () => DatabaseSync;
  };
  if (!repo.getDatabaseHandle) {
    throw new Error("Research repository does not expose getDatabaseHandle()");
  }
  return repo.getDatabaseHandle();
}

export class SqliteReportVersionRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    this.db = db ?? getDbHandle();
  }

  private mapRow(row: Record<string, unknown>): ResearchReportVersionRecord {
    let citationValidation: CitationValidationSummary | undefined;
    if (row.citation_validation_json) {
      try {
        citationValidation = JSON.parse(
          String(row.citation_validation_json)
        ) as CitationValidationSummary;
      } catch {
        citationValidation = undefined;
      }
    }

    return {
      id: String(row.id),
      researchId: String(row.research_id),
      ownerScope: String(row.owner_scope),
      versionNumber: Number(row.version_number),
      authorKind: String(row.author_kind) as "ai" | "user",
      title: String(row.title),
      markdown: String(row.markdown),
      reportFormat: String(row.report_format) as ResearchReportFormat,
      needsReview: Boolean(row.needs_review),
      ...(citationValidation ? { citationValidation } : {}),
      ...(row.change_note ? { changeNote: String(row.change_note) } : {}),
      createdAt: String(row.created_at),
    };
  }

  listVersions(researchId: string, ownerScope: string): ResearchReportVersionRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM research_report_versions
         WHERE research_id = ? AND owner_scope = ?
         ORDER BY version_number DESC`
      )
      .all(researchId, ownerScope) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapRow(r));
  }

  getVersion(
    versionId: string,
    researchId: string,
    ownerScope: string
  ): ResearchReportVersionRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM research_report_versions
         WHERE id = ? AND research_id = ? AND owner_scope = ?
         LIMIT 1`
      )
      .get(versionId, researchId, ownerScope) as Record<string, unknown> | undefined;
    return row ? this.mapRow(row) : null;
  }

  ensureInitialVersion(
    researchId: string,
    ownerScope: string,
    result: ResearchResult,
    reportFormat: ResearchReportFormat = "detailed_report"
  ): ResearchReportVersionRecord {
    const existing = this.listVersions(researchId, ownerScope);
    if (existing.length > 0) return existing[0];

    const id = `rver-${randomUUID().slice(0, 12)}`;
    const now = result.metadata.generatedAt || new Date().toISOString();
    const title = result.metadata.query?.slice(0, 140) || "Research Report";

    this.db
      .prepare(
        `INSERT INTO research_report_versions (
          id, research_id, owner_scope, version_number, author_kind,
          title, markdown, report_format, needs_review, citation_validation_json,
          change_note, created_at
        ) VALUES (?, ?, ?, 1, 'ai', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        researchId,
        ownerScope,
        title,
        result.overview,
        reportFormat,
        result.metadata.citationValidation?.verified === false ? 1 : 0,
        result.metadata.citationValidation
          ? JSON.stringify(result.metadata.citationValidation)
          : null,
        "Initial verified synthesis",
        now
      );

    return this.getVersion(id, researchId, ownerScope)!;
  }

  createVersion(input: {
    researchId: string;
    ownerScope: string;
    authorKind: "ai" | "user";
    title: string;
    markdown: string;
    reportFormat?: ResearchReportFormat;
    changeNote?: string;
    sources?: ResearchSource[];
    claims?: ResearchClaim[];
    evidence?: Evidence[];
    forceNeedsReview?: boolean;
  }): ResearchReportVersionRecord {
    const existing = this.listVersions(input.researchId, input.ownerScope);
    const nextNum =
      existing.length > 0 ? Math.max(...existing.map((v) => v.versionNumber)) + 1 : 1;
    const latest = existing[0];

    let validationSummary: CitationValidationSummary | undefined;
    if (input.sources) {
      const checked = validateAndNormalizeReportCitations({
        reportMarkdown: input.markdown,
        sources: input.sources,
        claims: input.claims ?? [],
        evidence: input.evidence ?? [],
      });
      validationSummary = checked.validation;
    }

    // User-authored edits or edits with invalid/uncited markers must disclose `needsReview`
    const needsReview =
      Boolean(input.forceNeedsReview) ||
      input.authorKind === "user" ||
      validationSummary?.verified === false ||
      (validationSummary?.invalidCitationIds.length ?? 0) > 0;

    const id = `rver-${randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO research_report_versions (
          id, research_id, owner_scope, version_number, author_kind,
          title, markdown, report_format, needs_review, citation_validation_json,
          change_note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.researchId,
        input.ownerScope,
        nextNum,
        input.authorKind,
        input.title.slice(0, 200),
        input.markdown,
        input.reportFormat ?? latest?.reportFormat ?? "detailed_report",
        needsReview ? 1 : 0,
        validationSummary ? JSON.stringify(validationSummary) : null,
        input.changeNote ?? null,
        now
      );

    return this.getVersion(id, input.researchId, input.ownerScope)!;
  }

  restoreVersion(
    versionId: string,
    researchId: string,
    ownerScope: string,
    sources?: ResearchSource[],
    claims?: ResearchClaim[],
    evidence?: Evidence[]
  ): ResearchReportVersionRecord | null {
    const target = this.getVersion(versionId, researchId, ownerScope);
    if (!target) return null;

    return this.createVersion({
      researchId,
      ownerScope,
      authorKind: target.authorKind,
      title: target.title,
      markdown: target.markdown,
      reportFormat: target.reportFormat,
      changeNote: `Restored from v${target.versionNumber}`,
      sources,
      claims,
      evidence,
      forceNeedsReview: target.needsReview,
    });
  }
}

export function getReportVersionRepository(): SqliteReportVersionRepository {
  return new SqliteReportVersionRepository();
}
