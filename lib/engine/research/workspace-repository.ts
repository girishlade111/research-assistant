import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  ResearchAnnotationRecord,
  ResearchPlanDraftRecord,
  ResearchTaskRecord,
} from "../../core/research";
import type {
  BudgetUsage,
  ContradictionRecord,
  CrawledDocument,
  Evidence,
  ResearchClaim,
  ResearchPlan,
  ResearchResult,
  ResearchRunRecord,
  ResearchSource,
  SemanticVerificationResult,
} from "../types";
import { validateOutboundUrl } from "../fetch/url-security";
import { crawlSourcesBatch } from "../fetch/crawl4ai";
import { extractDomain, normalizeUrl } from "../search/normalization";
import { SqliteResearchRepository, getResearchRepository, type ResearchRepository } from "../run/store";
import { SqliteResearchPlanRepository } from "./plans-repository";
import { SqliteResearchTaskRepository } from "./task-graph";
import { SqliteReportVersionRepository } from "../report/versions-repository";

export interface KnowledgeGapSummary {
  id: string;
  questionId?: string;
  description: string;
  severity: "high" | "medium" | "low";
  reason: string;
}

export interface ResearchWorkspaceSnapshot {
  run: ResearchRunRecord;
  plan: ResearchPlan | null;
  planDraft: ResearchPlanDraftRecord | null;
  tasks: ResearchTaskRecord[];
  sources: Array<
    ResearchSource & {
      bookmarked: boolean;
      inclusionState: "included" | "excluded";
      note?: string;
    }
  >;
  documents: CrawledDocument[];
  evidence: Array<Evidence & { bookmarked: boolean; note?: string }>;
  claims: Array<ResearchClaim & { bookmarked: boolean; note?: string; needsReview?: boolean }>;
  contradictions: ContradictionRecord[];
  verifications: SemanticVerificationResult[];
  annotations: ResearchAnnotationRecord[];
  knowledgeGaps: KnowledgeGapSummary[];
  report: ResearchResult | null;
  reportVersions: ReturnType<SqliteReportVersionRepository["listVersions"]>;
  budgetUsage: BudgetUsage | null;
}

function getRepoHandle(repo?: ResearchRepository): DatabaseSync {
  const target = (repo ?? getResearchRepository()) as unknown as {
    getDatabaseHandle?: () => DatabaseSync;
  };
  if (!target.getDatabaseHandle) {
    throw new Error("Research repository does not expose database handle");
  }
  return target.getDatabaseHandle();
}

export class SqliteResearchWorkspaceRepository {
  private readonly db: DatabaseSync;
  private readonly repo: ResearchRepository;

  constructor(repo?: ResearchRepository) {
    this.repo = repo ?? getResearchRepository();
    this.db = getRepoHandle(this.repo);
  }

  private assertOwnedRun(researchId: string, ownerScope: string): ResearchRunRecord {
    const run = this.repo.getRun(researchId);
    if (!run || run.sessionId !== ownerScope) {
      throw new Error("Research run not found");
    }
    return run;
  }

  listAnnotations(researchId: string, ownerScope: string): ResearchAnnotationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM research_annotations
         WHERE research_id = ? AND owner_scope = ?
         ORDER BY updated_at DESC`
      )
      .all(researchId, ownerScope) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      ownerScope: String(r.owner_scope),
      researchId: String(r.research_id),
      targetType: String(r.target_type) as ResearchAnnotationRecord["targetType"],
      targetId: String(r.target_id),
      bookmarked: Boolean(r.bookmarked),
      inclusionState: r.inclusion_state
        ? (String(r.inclusion_state) as "included" | "excluded")
        : undefined,
      note: r.note ? String(r.note) : undefined,
      updatedAt: String(r.updated_at),
    }));
  }

  getWorkspaceSnapshot(
    researchId: string,
    ownerScope: string
  ): ResearchWorkspaceSnapshot | null {
    const run = this.repo.getRun(researchId);
    if (!run || run.sessionId !== ownerScope) return null;

    const plan = this.repo.getPlan(researchId);
    const planRepo = new SqliteResearchPlanRepository(this.db);
    const planDraft = run.planDraftId ? planRepo.getDraft(run.planDraftId, ownerScope) : null;
    const tasks = new SqliteResearchTaskRepository(this.db).listByResearch(
      researchId,
      ownerScope
    );

    const sourcesRaw = this.repo.getSources(researchId);
    const documents = this.repo.getCrawledDocuments(researchId);
    const evidenceRaw = this.repo.getEvidenceList(researchId);
    const sqliteRepo =
      this.repo instanceof SqliteResearchRepository ? this.repo : undefined;
    const claimsRaw = sqliteRepo
      ? sqliteRepo.getClaims(researchId)
      : (this.repo as unknown as { getClaims?: (id: string) => ResearchClaim[] }).getClaims?.(
          researchId
        ) ?? [];
    const contradictions = sqliteRepo
      ? sqliteRepo.getContradictions(researchId)
      : [];
    const verifications = sqliteRepo
      ? sqliteRepo.getVerificationResults(researchId)
      : [];

    const annotations = this.listAnnotations(researchId, ownerScope);
    const annotationByKey = new Map(
      annotations.map((a) => [`${a.targetType}:${a.targetId}`, a])
    );

    const excludedSourceIds = new Set(
      annotations
        .filter((a) => a.targetType === "source" && a.inclusionState === "excluded")
        .map((a) => a.targetId)
    );

    const sources = sourcesRaw.map((src) => {
      const ann = annotationByKey.get(`source:${src.id}`);
      return {
        ...src,
        bookmarked: ann?.bookmarked ?? false,
        inclusionState: (ann?.inclusionState ?? "included") as "included" | "excluded",
        ...(ann?.note ? { note: ann.note } : {}),
      };
    });

    const evidence = evidenceRaw.map((ev) => {
      const ann = annotationByKey.get(`evidence:${ev.id}`);
      return {
        ...ev,
        bookmarked: ann?.bookmarked ?? false,
        ...(ann?.note ? { note: ann.note } : {}),
      };
    });

    const claims = claimsRaw.map((claim) => {
      const ann = annotationByKey.get(`claim:${claim.id}`);
      const dependsOnExcludedSource = claim.sourceIds.some((sid) =>
        excludedSourceIds.has(sid)
      );
      return {
        ...claim,
        bookmarked: ann?.bookmarked ?? false,
        ...(ann?.note ? { note: ann.note } : {}),
        ...(dependsOnExcludedSource ? { needsReview: true } : {}),
      };
    });

    const knowledgeGaps = computeKnowledgeGaps(plan, claims, contradictions, sources);
    const report = this.repo.getReport(researchId);

    const versionRepo = new SqliteReportVersionRepository(this.db);
    if (report) {
      const v = versionRepo.ensureInitialVersion(researchId, ownerScope, report);
      if (excludedSourceIds.size > 0 && !v.needsReview) {
        this.db
          .prepare(
            `UPDATE research_report_versions SET needs_review = 1 WHERE research_id = ? AND owner_scope = ?`
          )
          .run(researchId, ownerScope);
      }
    }
    const reportVersions = versionRepo.listVersions(researchId, ownerScope);
    const budgetUsage = this.repo.getBudgetUsage(researchId);

    return {
      run,
      plan,
      planDraft,
      tasks,
      sources,
      documents,
      evidence,
      claims,
      contradictions,
      verifications,
      annotations,
      knowledgeGaps,
      report,
      reportVersions,
      budgetUsage,
    };
  }

  upsertAnnotation(
    researchId: string,
    ownerScope: string,
    input: {
      targetType: ResearchAnnotationRecord["targetType"];
      targetId: string;
      bookmarked?: boolean;
      inclusionState?: "included" | "excluded";
      note?: string;
      archived?: boolean;
    }
  ): {
    annotation: ResearchAnnotationRecord;
    invalidatedReportVersions: number;
    affectedClaimIds: string[];
  } {
    this.assertOwnedRun(researchId, ownerScope);
    const now = new Date().toISOString();

    const existing = this.db
      .prepare(
        `SELECT * FROM research_annotations
         WHERE owner_scope = ? AND research_id = ? AND target_type = ? AND target_id = ?
         LIMIT 1`
      )
      .get(ownerScope, researchId, input.targetType, input.targetId) as
      | Record<string, unknown>
      | undefined;

    const id = existing ? String(existing.id) : `ann-${randomUUID().slice(0, 12)}`;
    const nextBookmarked =
      input.bookmarked !== undefined ? input.bookmarked : Boolean(existing?.bookmarked);
    const nextInclusion =
      input.inclusionState ??
      (existing?.inclusion_state ? (String(existing.inclusion_state) as "included" | "excluded") : null);
    const nextNote =
      input.note !== undefined
        ? input.note
        : existing?.note
          ? String(existing.note)
          : null;

    this.db
      .prepare(
        `INSERT INTO research_annotations (
          id, owner_scope, research_id, target_type, target_id,
          bookmarked, inclusion_state, note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_scope, research_id, target_type, target_id) DO UPDATE SET
          bookmarked = excluded.bookmarked,
          inclusion_state = excluded.inclusion_state,
          note = excluded.note,
          updated_at = excluded.updated_at`
      )
      .run(
        id,
        ownerScope,
        researchId,
        input.targetType,
        input.targetId,
        nextBookmarked ? 1 : 0,
        nextInclusion,
        nextNote,
        now
      );

    if (input.targetType === "run") {
      this.db
        .prepare(
          `UPDATE research_runs
           SET bookmarked = COALESCE(?, bookmarked),
               archived = COALESCE(?, archived),
               updated_at = ?
           WHERE id = ? AND session_id = ?`
        )
        .run(
          input.bookmarked !== undefined ? (input.bookmarked ? 1 : 0) : null,
          input.archived !== undefined ? (input.archived ? 1 : 0) : null,
          now,
          researchId,
          ownerScope
        );
    }

    let invalidatedReportVersions = 0;
    const affectedClaimIds: string[] = [];

    // Excluding a source must explicitly mark dependent claims & report versions stale (`needsReview`)
    if (input.targetType === "source" && input.inclusionState === "excluded") {
      const claims =
        this.repo instanceof SqliteResearchRepository
          ? this.repo.getClaims(researchId)
          : [];
      for (const claim of claims) {
        if (claim.sourceIds.includes(input.targetId)) {
          affectedClaimIds.push(claim.id);
        }
      }
      const existingReport = this.repo.getReport(researchId);
      if (existingReport) {
        new SqliteReportVersionRepository(this.db).ensureInitialVersion(
          researchId,
          ownerScope,
          existingReport
        );
      }
      const updateRes = this.db
        .prepare(
          `UPDATE research_report_versions
           SET needs_review = 1
           WHERE research_id = ? AND owner_scope = ?`
        )
        .run(researchId, ownerScope);
      invalidatedReportVersions = Number(updateRes.changes ?? 0);
    }

    return {
      annotation: {
        id,
        ownerScope,
        researchId,
        targetType: input.targetType,
        targetId: input.targetId,
        bookmarked: nextBookmarked,
        ...(nextInclusion ? { inclusionState: nextInclusion } : {}),
        ...(nextNote !== null ? { note: nextNote } : {}),
        updatedAt: now,
      },
      invalidatedReportVersions,
      affectedClaimIds,
    };
  }

  async addManualSource(
    researchId: string,
    ownerScope: string,
    input: {
      url: string;
      title?: string;
      note?: string;
      sourceType?: "web" | "academic" | "documentation" | "manual";
      crawlFn?: typeof crawlSourcesBatch;
      skipDnsResolution?: boolean;
    }
  ): Promise<{
    source: ResearchSource;
    crawledDocument?: CrawledDocument;
    reportNeedsReview: boolean;
  }> {
    this.assertOwnedRun(researchId, ownerScope);

    // SSRF and scheme safety enforcement BEFORE any network attempt
    const validated = await validateOutboundUrl(input.url, {
      skipDnsResolution: input.skipDnsResolution,
    });
    const canonicalUrl = normalizeUrl(validated.normalizedUrl) || validated.normalizedUrl;
    const domain = extractDomain(canonicalUrl) || validated.hostname;
    const existingSources = this.repo.getSources(researchId);

    const sourceId = `manual-${randomUUID().slice(0, 10)}`;
    const citationKey = `S${existingSources.length + 1}`;
    const now = new Date().toISOString();

    const crawlRunner = input.crawlFn ?? crawlSourcesBatch;
    let crawledDoc: CrawledDocument | undefined;
    try {
      const batch = await crawlRunner(
        [
          {
            id: sourceId,
            title: input.title?.trim() || domain,
            url: canonicalUrl,
            canonicalUrl,
            snippet: input.note?.trim() || "",
            domain,
            engines: ["manual"],
            query: "manual source addition",
            rank: existingSources.length + 1,
            discoveredAt: now,
          },
        ],
        { maxConcurrent: 1, maxAttempts: 1, maxSuccess: 1 }
      );
      crawledDoc = batch.documents[0];
      if (crawledDoc) {
        this.repo.saveCrawledDocument(researchId, crawledDoc);
      }
    } catch {
      // Crawl failure is disclosed honestly without fabricating document contents
      crawledDoc = undefined;
    }

    const mappedSourceType: ResearchSource["sourceType"] =
      input.sourceType === "academic"
        ? "academic"
        : input.sourceType === "documentation"
          ? "official_docs"
          : "general";

    const newSource: ResearchSource = {
      id: sourceId,
      citationKey,
      title: crawledDoc?.title || input.title?.trim() || canonicalUrl,
      snippet:
        crawledDoc?.text?.slice(0, 280) ||
        input.note?.trim() ||
        "User-added manual URL (content not fetched locally).",
      url: crawledDoc?.finalUrl || canonicalUrl,
      canonicalUrl,
      domain,
      sourceType: mappedSourceType,
      crawlStatus: crawledDoc?.status ?? "failed",
      credibilityLabel:
        crawledDoc?.status === "success" ? "useful_secondary" : "unverified",
      credibilityReason:
        crawledDoc?.status === "success"
          ? "Manually supplied & fetched via SSRF-validated crawl"
          : "Manually supplied URL pending live extraction/verification",
      publishedAt: crawledDoc?.publishedAt,
      fetchedAt: crawledDoc?.fetchedAt ?? now,
      author: crawledDoc?.author,
      evidenceCount: 0,
    };

    this.repo.saveSources(
      researchId,
      [newSource],
      [
        {
          sourceId,
          category: newSource.credibilityLabel ?? "unverified",
          reasons: [newSource.credibilityReason ?? "Manually added source"],
          sourceType: mappedSourceType,
          primarySourceProximity: "unknown",
          hasAuthor: Boolean(newSource.author),
          hasPublicationDate: Boolean(newSource.publishedAt),
          independentGroupId: domain || sourceId,
        },
      ]
    );

    if (input.note?.trim()) {
      this.upsertAnnotation(researchId, ownerScope, {
        targetType: "source",
        targetId: sourceId,
        note: input.note.trim(),
        inclusionState: "included",
      });
    }

    // Adding an unverified manual source marks existing report versions stale until regenerated
    this.db
      .prepare(
        `UPDATE research_report_versions
         SET needs_review = 1
         WHERE research_id = ? AND owner_scope = ?`
      )
      .run(researchId, ownerScope);

    return {
      source: newSource,
      crawledDocument: crawledDoc,
      reportNeedsReview: true,
    };
  }
}

export function computeKnowledgeGaps(
  plan: ResearchPlan | null,
  claims: ResearchClaim[],
  contradictions: ContradictionRecord[],
  sources: ResearchSource[]
): KnowledgeGapSummary[] {
  const gaps: KnowledgeGapSummary[] = [];

  if (plan?.subQuestions) {
    for (const sq of plan.subQuestions) {
      const sqClaims = claims.filter((c) => c.researchQuestionId === sq.id);
      const supportedCount = sqClaims.filter(
        (c) =>
          c.verificationStatus === "supported" ||
          c.verificationStatus === "partially_supported"
      ).length;
      if (sqClaims.length === 0 || (sq.required && supportedCount === 0)) {
        gaps.push({
          id: `gap-sq-${sq.id}`,
          questionId: sq.id,
          description: sq.question,
          severity: sq.required ? "high" : "medium",
          reason:
            sqClaims.length === 0
              ? "No claims extracted for this planned sub-question."
              : "Claims exist but lack sufficient verified source support.",
        });
      }
    }
  }

  for (const c of contradictions.filter((item) => !item.resolved)) {
    gaps.push({
      id: `gap-contra-${c.id}`,
      description: `Unresolved ${c.kind} contradiction: ${c.subject}`,
      severity: "high",
      reason: c.reason,
    });
  }

  const singleSourceClaims = claims.filter(
    (c) => c.independentSourceCount <= 1 && c.verificationStatus !== "supported"
  );
  if (singleSourceClaims.length > 0 && sources.length > 0) {
    gaps.push({
      id: "gap-corroboration",
      description: `${singleSourceClaims.length} claim(s) depend on single-source or unverified evidence.`,
      severity: "low",
      reason: "Additional independent corroboration recommended.",
    });
  }

  return gaps;
}

export function getResearchWorkspaceRepository(): SqliteResearchWorkspaceRepository {
  return new SqliteResearchWorkspaceRepository();
}
