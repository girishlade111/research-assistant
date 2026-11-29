import crypto from "node:crypto";
import type {
  AgentStepEvent,
  ApiKeys,
  CrawledDocument,
  Evidence,
  FileContext,
  PipelineTaskStage,
  PlannedSearchQuery,
  ResearchIntent,
  ResearchPlan,
  ResearchResult,
  ResearchSearchResult,
  ResearchSource,
  ResearchSSEEventType,
  ResearchState,
  SearchMode,
  SourceCredibility,
  TerminalResearchState,
  WorkflowMode,
} from "./types";
import type { EditableResearchPlan, ResearchRunConfig } from "../core/research";
import { getEngineEnvConfig } from "./config";
import { ResearchError } from "./errors";
import { logError, logInfo, logWarn } from "./logger";
import { ResearchBudgetManager } from "./budget/tracker";
import { executeDeepSearch } from "./search-router";
import { crawlSourcesBatch } from "./fetch/crawl4ai";
import { analyzeResearchIntent } from "./research/intent";
import { generateResearchPlan } from "./research/planner";
import { buildFollowUpQueries, buildInitialSearchQueries } from "./research/query-generator";
import { selectCrawlTargets } from "./research/source-selector";
import { extractEvidenceFromDocuments } from "./extract/evidence";
import { buildClaimRegistry } from "./extract/claims";
import { assessSourceCredibility } from "./verify/source-credibility";
import { runDeterministicVerification } from "./verify/citations";
import { runSemanticVerification } from "./verify/semantic-support";
import { detectContradictions } from "./verify/contradictions";
import { decideNextResearchRound, evaluateResearchCoverage } from "./research/coverage";
import { SqliteResearchTaskRepository } from "./research/task-graph";
import { SqliteResearchPlanRepository } from "./research/plans-repository";
import { generateGroundedReport } from "./report/writer";
import { runReportQualityGate } from "./report/quality-gate";
import type { ResearchRepository } from "./run/store";
import { getResearchEventHub } from "./run/events";
import { isRunCancelled, isShutdownAbortSignal } from "./run/cancellation";
import {
  loadRunCheckpoint,
  saveRunCheckpoint,
  type ResearchCheckpointData,
} from "./run/checkpoints";
import { normalizeUrl } from "./search/normalization";
import { searchKnowledge } from "./knowledge/search";
import type { AuthenticatedActor } from "../core/contracts";
import type { RetrievalStrategy } from "../core/knowledge";

const PERMITTED_TRANSITIONS: Record<ResearchState, ResearchState[]> = {
  QUEUED: ["VALIDATING", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  VALIDATING: ["UNDERSTANDING", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  UNDERSTANDING: ["PLANNING", "SYNTHESIZING", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  PLANNING: ["SEARCHING", "EXTRACTING", "SYNTHESIZING", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  SEARCHING: ["COLLECTING", "EXTRACTING", "SYNTHESIZING", "PARTIAL", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  COLLECTING: ["EXTRACTING", "SYNTHESIZING", "PARTIAL", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  EXTRACTING: ["VERIFYING", "SYNTHESIZING", "PARTIAL", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  VERIFYING: ["REFLECTING", "SYNTHESIZING", "PARTIAL", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  REFLECTING: ["SEARCHING", "SYNTHESIZING", "PARTIAL", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  SYNTHESIZING: ["VALIDATING_REPORT", "PARTIAL", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  VALIDATING_REPORT: ["COMPLETED", "PARTIAL", "PAUSED", "CANCELLING", "CANCELLED", "FAILED"],
  PAUSED: [
    "VALIDATING",
    "UNDERSTANDING",
    "PLANNING",
    "SEARCHING",
    "COLLECTING",
    "EXTRACTING",
    "VERIFYING",
    "REFLECTING",
    "SYNTHESIZING",
    "CANCELLING",
    "CANCELLED",
    "FAILED",
  ],
  COMPLETED: [],
  PARTIAL: [],
  FAILED: [],
  CANCELLING: ["CANCELLED", "PARTIAL"],
  CANCELLED: [],
};

export function isPermittedTransition(from: ResearchState, to: ResearchState): boolean {
  if (from === to) return true;
  return PERMITTED_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface OrchestratorInput {
  researchId: string;
  sessionId: string;
  workspaceId?: string;
  projectId?: string;
  workerId?: string;
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  selectedModel?: string;
  webSearchEnabled: boolean;
  files: FileContext[];
  apiKeys: ApiKeys;
  repository: ResearchRepository;
  signal?: AbortSignal;
  preset?: string;
  planDraftId?: string;
  approvedPlanVersion?: number;
  approvedPlan?: EditableResearchPlan;
  researchConfig?: ResearchRunConfig;
  parentResearchId?: string;
  knowledgeBaseIds?: string[];
  selectedDocumentIds?: string[];
  retrievalStrategy?: RetrievalStrategy;
  onStatus?: (message: string) => void;
  onStep?: (step: AgentStepEvent) => void;
  onToken?: (text: string) => void;
  onEvent?: (type: ResearchSSEEventType, payload: unknown) => void;
  // Injectable overrides for deterministic testing
  searchOverride?: typeof executeDeepSearch;
  crawlOverride?: typeof crawlSourcesBatch;
}

export async function runDeepResearchOrchestrator(
  input: OrchestratorInput
): Promise<ResearchResult> {
  const {
    researchId,
    query,
    workflowMode,
    mode,
    selectedModel,
    webSearchEnabled,
    files,
    apiKeys,
    repository,
    signal,
  } = input;

  const env = getEngineEnvConfig();
  const hub = getResearchEventHub();
  const startTime = Date.now();
  const steps: AgentStepEvent[] = [];

  const emit = (type: ResearchSSEEventType, payload: unknown) => {
    hub.publish(repository, researchId, type, payload);
    input.onEvent?.(type, payload);
  };

  const emitStatus = (message: string) => {
    emit("status", { message });
    input.onStatus?.(message);
  };

  const emitStep = (step: AgentStepEvent) => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) steps[idx] = step;
    else steps.push(step);
    emit("step", step);
    input.onStep?.(step);
  };

  let currentState: ResearchState = repository.getRun(researchId)?.state ?? "QUEUED";

  const transitionTo = (
    nextState: ResearchState,
    updates?: Parameters<ResearchRepository["updateRunState"]>[2]
  ) => {
    if (!isPermittedTransition(currentState, nextState)) {
      logWarn("Blocked invalid research state transition", {
        researchId,
        from: currentState,
        to: nextState,
      });
      throw new ResearchError(
        `Invalid state transition ${currentState} -> ${nextState}`,
        "internal_error",
        { retryable: false }
      );
    }
    currentState = nextState;
    repository.updateRunState(researchId, nextState, updates);
  };

  const effectiveConfig = input.researchConfig ?? input.approvedPlan?.config;
  const modelForStage = (stage: PipelineTaskStage): string | undefined =>
    effectiveConfig?.stageModels?.[stage] ?? selectedModel;

  const repoHandle = (
    repository as unknown as { getDatabaseHandle?: () => import("node:sqlite").DatabaseSync }
  ).getDatabaseHandle?.();
  const taskRepo = repoHandle ? new SqliteResearchTaskRepository(repoHandle) : null;

  const checkCancelled = () => {
    if (isShutdownAbortSignal(signal)) {
      throw new ResearchError(
        "Server shutting down; checkpoint saved for recovery",
        "worker_failure",
        { retryable: true, details: { shutdown: true } }
      );
    }
    if (input.workerId && !repository.isLeaseOwner(researchId, input.workerId)) {
      throw new ResearchError("Lost worker lease ownership (fenced)", "worker_failure", {
        retryable: false,
      });
    }
    if (repository.isPauseRequested(researchId)) {
      throw new ResearchError("Research paused by user", "research_cancelled", {
        retryable: true,
        details: { paused: true },
      });
    }
    if (isRunCancelled(repository, researchId, signal)) {
      throw new ResearchError("Research cancelled by user", "research_cancelled", {
        retryable: false,
      });
    }
  };

  const savedUsage = repository.getBudgetUsage(researchId);
  const budget = new ResearchBudgetManager(mode, {
    limits: effectiveConfig
      ? {
          maxRounds: effectiveConfig.maxRounds,
          maxSearchQueries: effectiveConfig.maxSearchQueries,
          maxSelectedCrawls: effectiveConfig.maxSelectedSources,
          maxCrawlAttempts: effectiveConfig.maxCrawlAttempts,
          maxModelCalls: effectiveConfig.maxModelCalls,
          maxDurationMs: effectiveConfig.maxDurationMs,
          maxConcurrentCrawls: effectiveConfig.crawlConcurrency,
        }
      : undefined,
    dailyCapChecker: repository,
    initialUsage: savedUsage ?? undefined,
  });

  const existingCheckpoint = loadRunCheckpoint(repository, researchId);
  const stateData: ResearchCheckpointData = existingCheckpoint?.data ?? {
    round: 0,
    executedQueries: [],
    discoveredResults: [],
    crawledDocuments: [],
    evidence: [],
    claims: [],
    credibilities: [],
    verifications: [],
    contradictions: [],
    isDegradedSearch: false,
    searchProvider: "none",
    limitations: [],
  };

  const saveCheckpointNow = (stage: ResearchState) => {
    saveRunCheckpoint(repository, researchId, stage, stateData);
    const snap = budget.snapshot();
    repository.saveBudgetUsage(researchId, snap);
    emit("budget", snap);
  };

  const searchFn = input.searchOverride ?? executeDeepSearch;
  const crawlFn = input.crawlOverride ?? crawlSourcesBatch;

  // Record any attachment-level truncation disclosures upfront
  for (const f of files) {
    if (f.truncated && f.truncationReason) {
      const msg = `${f.fileName}: ${f.truncationReason}`;
      if (!stateData.limitations.includes(msg)) stateData.limitations.push(msg);
    }
  }

  let partialReason: string | undefined;

  try {
    // ── VALIDATING ──────────────────────────────────────────────
    checkCancelled();
    if (currentState === "QUEUED" || currentState === "VALIDATING") {
      transitionTo("VALIDATING");
      checkCancelled();
      emit("research_created", { researchId, mode, workflowMode, query });
    }

    // ── UNDERSTANDING ───────────────────────────────────────────
    const step1Start = Date.now();
    if (!stateData.intent) {
      if (isPermittedTransition(currentState, "UNDERSTANDING")) {
        transitionTo("UNDERSTANDING");
      }
      emitStep({
        id: "understand",
        title: "Understand query",
        detail: "Analyzing intent, language, constraints, and research plan",
        status: "running",
      });
      emitStatus("Analyzing research objective...");

      stateData.intent = await analyzeResearchIntent({
        query,
        workflowMode,
        mode,
        hasFiles: files.length > 0,
        webSearchEnabled:
          webSearchEnabled &&
          env.enableWeb &&
          effectiveConfig?.sourceMode !== "documents",
        selectedModel: modelForStage("intent"),
        apiKeys,
        budget,
        signal,
      });
      saveCheckpointNow(currentState === "QUEUED" || currentState === "VALIDATING" ? "UNDERSTANDING" : currentState);
    }

    // ── PLANNING ────────────────────────────────────────────────
    checkCancelled();
    if (!stateData.plan) {
      if (isPermittedTransition(currentState, "PLANNING")) {
        transitionTo("PLANNING");
      }
      emitStatus("Decomposing into sub-questions and search queries...");

      if (input.approvedPlan) {
        stateData.plan = {
          objective: input.approvedPlan.objective,
          scope: input.approvedPlan.scope,
          language: input.approvedPlan.language,
          subQuestions: input.approvedPlan.subQuestions,
          sourcePreferences: input.approvedPlan.sourcePreferences,
          reportSections: input.approvedPlan.reportSections,
          completionCriteria: input.approvedPlan.completionCriteria,
        };
      } else {
        stateData.plan = await generateResearchPlan({
          intent: stateData.intent,
          limits: budget.limits,
          selectedModel: modelForStage("planning"),
          apiKeys,
          budget,
          hasFiles: files.length > 0,
          signal,
        });
      }
      repository.savePlan(researchId, stateData.plan);
      emit("plan", stateData.plan);
      saveCheckpointNow("PLANNING");
    }

    if (taskRepo && input.approvedPlan) {
      const seededTasks = taskRepo.seedFromApprovedPlan(
        researchId,
        input.sessionId,
        input.approvedPlan
      );
      for (const task of seededTasks) {
        emit("task_updated", task);
      }
    }

    const intent: ResearchIntent = stateData.intent;
    const plan: ResearchPlan = stateData.plan;

    emitStep({
      id: "understand",
      title: "Understand query",
      detail: `Planned ${plan.subQuestions.length} sub-question(s) in ${plan.language}`,
      status: "done",
      durationMs: Date.now() - step1Start,
    });

    // ── SEED AUTHORIZED KNOWLEDGE CORPUS (IF SELECTED OR CORPUS MODE) ──
    if (
      (input.knowledgeBaseIds && input.knowledgeBaseIds.length > 0) ||
      (mode === "corpus" && (input.projectId || input.workspaceId))
    ) {
      try {
        const kbActor: AuthenticatedActor = {
          actorId: "orchestrator",
          kind: "operator",
          sessionId: input.sessionId,
          ownerScope: input.sessionId,
          authenticated: true,
          isLocalDevMode: false,
          permissions: ["conversations:read", "research:execute"],
        };
        const kbSearch = await searchKnowledge(kbActor, {
          query,
          kbIds: input.knowledgeBaseIds,
          workspaceId: input.workspaceId,
          projectId: input.projectId,
          documentIds: input.selectedDocumentIds,
          strategy: input.retrievalStrategy ?? "auto",
          topK: 10,
          researchId,
          signal,
        });

        // Group chunks by unique documentId so multiple chunks from 1 doc share 1 independent source
        const byDocId = new Map<
          string,
          {
            title: string;
            sourceUrl?: string;
            kbId: string;
            chunks: typeof kbSearch.hits;
          }
        >();
        for (const h of kbSearch.hits) {
          const entry = byDocId.get(h.chunk.documentId) ?? {
            title: h.document.title,
            sourceUrl: h.document.sourceUrl,
            kbId: h.chunk.kbId,
            chunks: [],
          };
          entry.chunks.push(h);
          byDocId.set(h.chunk.documentId, entry);
        }

        const nowIso = new Date().toISOString();
        for (const [docId, grp] of byDocId.entries()) {
          const canonical = grp.sourceUrl || `knowledge://${grp.kbId}/${docId}`;
          if (stateData.crawledDocuments.some((d) => d.canonicalUrl === canonical)) {
            continue;
          }
          const bodyText = grp.chunks
            .map((h) => {
              const pageNote = h.chunk.pageNumber !== undefined ? `[Page ${h.chunk.pageNumber}] ` : "";
              return `${pageNote}${h.chunk.originalText}`;
            })
            .join("\n\n");
          const kbDoc: CrawledDocument = {
            id: `kbdoc_${docId}`,
            sourceId: `kbsrc_${docId}`,
            requestedUrl: canonical,
            finalUrl: canonical,
            canonicalUrl: canonical,
            title: `${grp.title} (Knowledge Base)`,
            domain: "knowledge-base",
            fetchedAt: nowIso,
            markdown: bodyText,
            text: bodyText,
            headings: grp.chunks
              .map((h) => h.chunk.sectionPath)
              .filter((s): s is string => Boolean(s)),
            discoveredLinks: [],
            contentHash: crypto.createHash("sha256").update(bodyText, "utf8").digest("hex"),
            status: "success",
            warnings: [],
          };
          stateData.crawledDocuments.push(kbDoc);
          repository.saveCrawledDocument(researchId, kbDoc);
          emit("source_fetched", {
            sourceId: kbDoc.sourceId,
            documentId: kbDoc.id,
            url: kbDoc.finalUrl,
            title: kbDoc.title,
          });
        }
      } catch (err) {
        emit("warning", {
          message: `Knowledge retrieval skipped: ${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    // ── ITERATIVE SEARCH -> COLLECT -> EXTRACT -> VERIFY -> REFLECT ──
    const effectiveWebSearch = intent.requiresWebResearch && webSearchEnabled && env.enableWeb;
    const step2Start = Date.now();
    const step3Start = Date.now();

    if (effectiveWebSearch) {
      let pendingQueries: PlannedSearchQuery[] =
        stateData.round === 0
          ? buildInitialSearchQueries(
              plan,
              intent,
              budget.limits.maxSearchQueries,
              stateData.executedQueries
            )
          : [];

      let activeRound = Math.max(1, stateData.round);

      while (true) {
        checkCancelled();
        if (activeRound > budget.limits.maxRounds) {
          partialReason = partialReason ?? `Reached maximum research rounds (${budget.limits.maxRounds})`;
          break;
        }
        if (pendingQueries.length === 0 && activeRound > stateData.round) {
          break;
        }

        stateData.round = activeRound;
        budget.recordRoundStart(activeRound);
        emit("round_started", { round: activeRound, maxRounds: budget.limits.maxRounds });

        const resumeStage = currentState === "PAUSED" ? (existingCheckpoint?.state ?? currentState) : currentState;
        const resumingMidRound =
          pendingQueries.length === 0 &&
          (resumeStage === "COLLECTING" ||
            resumeStage === "EXTRACTING" ||
            resumeStage === "VERIFYING" ||
            resumeStage === "REFLECTING");

        // 1. SEARCHING (skip if resuming past search in the same round)
        if (!resumingMidRound && pendingQueries.length > 0) {
          transitionTo("SEARCHING");
          emitStep({
            id: "search",
            title: "Search & collect sources",
            detail: `Round ${activeRound}: running ${pendingQueries.length} search query(ies)`,
            status: "running",
          });
          emitStatus(`Searching sources (round ${activeRound}/${budget.limits.maxRounds})...`);

          for (const pq of pendingQueries) {
            checkCancelled();
            if (!budget.tryReserveSearch()) {
              partialReason = partialReason ?? "Search query budget exhausted";
              break;
            }
            emit("query_started", { queryId: pq.id, query: pq.query, round: activeRound });

            let outcome;
            try {
              outcome = await searchFn(
                {
                  query: pq.query,
                  mode,
                  maxResults: 10,
                  searchTerms: [pq.query],
                  language: effectiveConfig?.language !== "auto" ? effectiveConfig?.language : pq.language,
                  freshness: pq.freshness,
                  categories: pq.categories,
                  questionId: pq.questionId,
                  includeDomains: effectiveConfig?.preferredDomains,
                  excludeDomains: effectiveConfig?.excludedDomains,
                  includeArxiv:
                    (effectiveConfig?.includeAcademicSources ?? true) &&
                    (intent.researchKind === "academic" ||
                      intent.researchKind === "scientific" ||
                      input.preset === "academic"),
                },
                signal
              );
              budget.commitSearch(true);
            } catch (err) {
              budget.commitSearch(false);
              if (err instanceof ResearchError && err.kind === "research_cancelled") throw err;
              emit("warning", {
                message: `Search query "${pq.query}" failed: ${err instanceof Error ? err.message : String(err)}`,
              });
              continue;
            }

            stateData.executedQueries.push(pq);
            repository.saveSearchQuery(researchId, pq, outcome.results.length, outcome.provider);
            if (outcome.provider !== "none") {
              stateData.searchProvider = outcome.provider;
            }
            if (outcome.isDegradedFallback) {
              stateData.isDegradedSearch = true;
              for (const w of outcome.warnings) {
                if (!stateData.limitations.includes(w)) stateData.limitations.push(w);
              }
            }

            // Deduplicate & store newly discovered results
            const existingCanonical = new Set(
              stateData.discoveredResults.map((r) => r.canonicalUrl || r.url)
            );
            const novelResults: ResearchSearchResult[] = [];
            for (const r of outcome.results) {
              const key = r.canonicalUrl || normalizeUrl(r.url) || r.url;
              if (!key || existingCanonical.has(key)) continue;
              existingCanonical.add(key);
              novelResults.push(r);
              emit("source_found", { id: r.id, title: r.title, url: r.url, domain: r.domain });
            }

            stateData.discoveredResults.push(...novelResults);
            if (novelResults.length > 0) {
              repository.saveSearchResults(researchId, novelResults);
            }

            emit("query_completed", {
              queryId: pq.id,
              query: pq.query,
              found: outcome.results.length,
              novel: novelResults.length,
              provider: outcome.provider,
            });
          }

          saveCheckpointNow("SEARCHING");
        }

        // 2. COLLECTING (Crawl4AI)
        checkCancelled();
        if (
          !resumingMidRound ||
          currentState === "SEARCHING" ||
          currentState === "COLLECTING"
        ) {
          transitionTo("COLLECTING");
          const alreadyAttempted = new Set(
            stateData.crawledDocuments.map((d) => d.canonicalUrl || normalizeUrl(d.requestedUrl))
          );
          const remainingCrawlSlots = Math.max(
            0,
            budget.limits.maxSelectedCrawls -
              stateData.crawledDocuments.filter((d) => d.status === "success").length
          );
          const targets = selectCrawlTargets({
            discovered: stateData.discoveredResults,
            alreadyCrawledUrls: alreadyAttempted,
            intent,
            maxTargets: Math.min(remainingCrawlSlots + 4, 12),
          });

          if (targets.length > 0 && remainingCrawlSlots > 0) {
            emitStep({
              id: "search",
              title: "Search & collect sources",
              detail: `Round ${activeRound}: crawling ${targets.length} source(s) via Crawl4AI`,
              status: "running",
            });
            emitStatus(`Crawling ${targets.length} candidate webpage(s)...`);

            const batchResult = await crawlFn(targets, {
              maxConcurrent: budget.limits.maxConcurrentCrawls,
              maxAttempts: budget.limits.maxCrawlAttempts - budget.snapshot().crawlAttempts,
              maxSuccess: remainingCrawlSlots,
              signal,
              beforeAttempt: () => budget.tryReserveCrawlAttempt(),
              onCrawling: (src) =>
                emit("source_crawling", { sourceId: src.id, url: src.url, domain: src.domain }),
              onFetched: (doc) => {
                budget.commitCrawl(true, doc.byteLength ?? 0);
                repository.saveCrawledDocument(researchId, doc);
                emit("source_fetched", {
                  sourceId: doc.sourceId,
                  documentId: doc.id,
                  url: doc.finalUrl,
                  title: doc.title,
                });
              },
              onFailed: (doc) => {
                budget.commitCrawl(false, 0);
                repository.saveCrawledDocument(researchId, doc);
                emit("source_failed", {
                  sourceId: doc.sourceId,
                  url: doc.requestedUrl,
                  status: doc.status,
                  warnings: doc.warnings,
                });
              },
            });

            stateData.crawledDocuments.push(...batchResult.documents);
            if (batchResult.serviceUnavailable) {
              const msg = "Crawl4AI service was unreachable; relying on any retrieved sources or degraded snippets.";
              if (!stateData.limitations.includes(msg)) stateData.limitations.push(msg);
              emit("warning", { message: msg });
            }
          }

          saveCheckpointNow("COLLECTING");
        }

        // 3. EXTRACTING
        checkCancelled();
        let newEvidenceInLastRound = 0;
        if (
          !resumingMidRound ||
          currentState === "COLLECTING" ||
          currentState === "EXTRACTING"
        ) {
          transitionTo("EXTRACTING");
          emitStep({
            id: "analyze",
            title: "Analyze & verify evidence",
            detail: `Extracting quotes and claims from ${stateData.crawledDocuments.filter((d) => d.status === "success").length} crawled page(s)`,
            status: "running",
          });
          emitStatus("Extracting verified quotes and claims...");

          const prevEvidenceCount = stateData.evidence.length;
          const alreadyExtractedDocIds = new Set(stateData.evidence.map((e) => e.documentId));
          const unextractedDocs = stateData.crawledDocuments.filter(
            (d) => d.status === "success" && !alreadyExtractedDocIds.has(d.id)
          );
          const unextractedFiles =
            activeRound === 1 ? files : [];

          const extracted = await extractEvidenceFromDocuments({
            documents: unextractedDocs,
            files: unextractedFiles,
            degradedSearchResults:
              stateData.crawledDocuments.filter((d) => d.status === "success").length === 0
                ? stateData.discoveredResults
                : undefined,
            plan,
            selectedModel: modelForStage("extraction"),
            intentType: intent.intentType,
            apiKeys,
            budget,
            signal,
          });

          // Include newly constructed file docs once
          for (const fDoc of extracted.fileDocs) {
            if (!stateData.crawledDocuments.some((d) => d.id === fDoc.id)) {
              stateData.crawledDocuments.push(fDoc);
              repository.saveCrawledDocument(researchId, fDoc);
            }
          }

          if (extracted.evidence.length > 0) {
            stateData.evidence.push(...extracted.evidence);
            repository.saveEvidenceList(researchId, extracted.evidence);
          }
          newEvidenceInLastRound = stateData.evidence.length - prevEvidenceCount;
          emit("evidence_extracted", {
            round: activeRound,
            newEvidence: newEvidenceInLastRound,
            totalEvidence: stateData.evidence.length,
          });
          saveCheckpointNow("EXTRACTING");
        }

        // 4. VERIFYING
        checkCancelled();
        if (
          !resumingMidRound ||
          currentState === "EXTRACTING" ||
          currentState === "VERIFYING"
        ) {
          transitionTo("VERIFYING");
          emit("verification_started", { claimsBefore: stateData.claims.length });
          emitStatus("Fact-checking claims and detecting contradictions...");

          const builtClaims = buildClaimRegistry(stateData.evidence, stateData.crawledDocuments);
          const allSourcesSnapshot = buildSourcesForPersistence(
            stateData.discoveredResults,
            stateData.crawledDocuments,
            stateData.evidence,
            files
          );
          const detVerified = runDeterministicVerification({
            claims: builtClaims,
            evidence: stateData.evidence,
            documents: stateData.crawledDocuments,
            sources: allSourcesSnapshot.sources,
          });

          const semVerified = await runSemanticVerification({
            claims: detVerified.claims,
            evidence: stateData.evidence,
            mode,
            selectedModel: modelForStage("verification"),
            intentType: intent.intentType,
            apiKeys,
            budget,
            signal,
          });

          const contraResult = detectContradictions(semVerified.claims);
          stateData.claims = contraResult.claims;
          stateData.verifications = semVerified.results;
          stateData.contradictions = contraResult.contradictions;

          for (const c of stateData.contradictions) {
            emit("contradiction_detected", c);
          }

          repository.saveClaims(researchId, stateData.claims);
          repository.saveVerificationResults(researchId, stateData.verifications);
          repository.saveContradictions(researchId, stateData.contradictions);

          emit("verification_completed", {
            claimsTotal: stateData.claims.length,
            claimsSupported: stateData.claims.filter(
              (c) => c.verificationStatus === "supported" || c.verificationStatus === "partially_supported"
            ).length,
            contradictions: stateData.contradictions.length,
          });
          saveCheckpointNow("VERIFYING");
        }

        // 5. REFLECTING
        checkCancelled();
        transitionTo("REFLECTING");
        const roundSourceBundle = buildSourcesForPersistence(
          stateData.discoveredResults,
          stateData.crawledDocuments,
          stateData.evidence,
          files
        );
        const coverage = evaluateResearchCoverage({
          plan,
          evidence: stateData.evidence,
          claims: stateData.claims,
          contradictions: stateData.contradictions,
          credibilities: roundSourceBundle.credibilities,
        });

        emit("round_completed", {
          round: activeRound,
          coverage,
        });

        const nextDecision = await decideNextResearchRound({
          round: activeRound,
          newEvidenceInLastRound,
          plan,
          coverage,
          executedQueries: stateData.executedQueries,
          selectedModel: modelForStage("reflection"),
          intentType: intent.intentType,
          apiKeys,
          budget,
          signal,
        });

        if (!nextDecision.shouldContinue) {
          if (!coverage.adequateCoverage && nextDecision.stopReason) {
            partialReason = partialReason ?? nextDecision.stopReason;
          }
          break;
        }

        const remainingSearchSlots =
          budget.limits.maxSearchQueries - budget.snapshot().searchQueries;
        pendingQueries = buildFollowUpQueries(
          nextDecision.followUpProposals,
          intent,
          activeRound + 1,
          Math.min(4, Math.max(0, remainingSearchSlots)),
          stateData.executedQueries
        );

        if (pendingQueries.length === 0) {
          break;
        }
        activeRound += 1;
      }

      emitStep({
        id: "search",
        title: "Search & collect sources",
        detail: `Collected ${stateData.crawledDocuments.filter((d) => d.status === "success").length} full source(s) across ${stateData.executedQueries.length} query(ies)`,
        status: "done",
        durationMs: Date.now() - step2Start,
      });
    } else {
      // Corpus / webSearchEnabled=false path
      emitStep({
        id: "search",
        title: "Search & collect sources",
        detail:
          mode === "corpus"
            ? "Corpus mode: live web search disabled"
            : "Web search disabled by user",
        status: "skipped",
        durationMs: 0,
      });

      if (files.length > 0 || stateData.crawledDocuments.some((d) => d.status === "success")) {
        transitionTo("EXTRACTING");
        const corpusDocs = stateData.crawledDocuments.filter((d) => d.status === "success");
        const extracted = await extractEvidenceFromDocuments({
          documents: corpusDocs,
          files,
          plan,
          selectedModel,
          intentType: intent.intentType,
          apiKeys,
          budget,
          signal,
        });
        for (const fDoc of extracted.fileDocs) {
          if (!stateData.crawledDocuments.some((d) => d.id === fDoc.id)) {
            stateData.crawledDocuments.push(fDoc);
            repository.saveCrawledDocument(researchId, fDoc);
          }
        }
        stateData.evidence.push(...extracted.evidence);
        if (extracted.evidence.length > 0) {
          repository.saveEvidenceList(researchId, extracted.evidence);
        }
        stateData.claims = buildClaimRegistry(stateData.evidence, stateData.crawledDocuments);
        if (stateData.claims.length > 0) {
          transitionTo("VERIFYING");
          const detVer = runDeterministicVerification({
            claims: stateData.claims,
            evidence: stateData.evidence,
            documents: stateData.crawledDocuments,
            sources: [],
          });
          const semVer = await runSemanticVerification({
            claims: detVer.claims,
            evidence: stateData.evidence,
            mode,
            selectedModel,
            intentType: intent.intentType,
            apiKeys,
            budget,
            signal,
          });
          const contraResult = detectContradictions(semVer.claims);
          stateData.claims = contraResult.claims;
          stateData.verifications = semVer.results;
          stateData.contradictions = contraResult.contradictions;
          repository.saveClaims(researchId, stateData.claims);
          repository.saveVerificationResults(researchId, stateData.verifications);
          repository.saveContradictions(researchId, stateData.contradictions);
        }
      }

      const corpusLimitation = "Live internet search was not performed (Corpus mode or Web Search disabled).";
      if (!stateData.limitations.includes(corpusLimitation)) {
        stateData.limitations.push(corpusLimitation);
      }
    }

    // Build final verified source list + credibility assessments
    const finalSourceBundle = buildSourcesForPersistence(
      stateData.discoveredResults,
      stateData.crawledDocuments,
      stateData.evidence,
      files
    );
    stateData.credibilities = finalSourceBundle.credibilities;
    repository.saveSources(researchId, finalSourceBundle.sources, finalSourceBundle.credibilities);

    emitStep({
      id: "analyze",
      title: "Analyze & verify evidence",
      detail: `Extracted ${stateData.evidence.length} quote(s), verified ${stateData.claims.length} claim(s)`,
      status: "done",
      durationMs: Date.now() - step3Start,
    });

    // ── SYNTHESIZING ────────────────────────────────────────────
    checkCancelled();
    if (taskRepo) {
      for (const t of taskRepo.listByResearch(researchId)) {
        if (t.taskType !== "synthesis" && (t.status === "PENDING" || t.status === "READY" || t.status === "RUNNING")) {
          const updated = taskRepo.updateTask(t.id, {
            status: stateData.evidence.length > 0 ? "COMPLETED" : "PARTIAL",
            sourceIds: finalSourceBundle.sources.map((s) => s.id),
            evidenceIds: stateData.evidence.map((e) => e.id),
            completedAt: new Date().toISOString(),
          });
          if (updated) emit("task_updated", updated);
        } else if (t.taskType === "synthesis") {
          const runningSynth = taskRepo.updateTask(t.id, {
            status: "RUNNING",
            attemptCount: t.attemptCount + 1,
            startedAt: new Date().toISOString(),
          });
          if (runningSynth) emit("task_updated", runningSynth);
        }
      }
    }
    transitionTo("SYNTHESIZING");
    const step4Start = Date.now();
    emit("report_started", { sourcesCount: finalSourceBundle.sources.length });
    emitStep({
      id: "synthesize",
      title: "Synthesize & validate report",
      detail: `Writing grounded report from ${stateData.claims.length} claim(s)`,
      status: "running",
    });
    emitStatus("Synthesizing evidence-grounded report...");

    const generated = await generateGroundedReport({
      intent,
      plan,
      sources: finalSourceBundle.sources,
      claims: stateData.claims,
      evidence: stateData.evidence,
      contradictions: stateData.contradictions,
      limitations: stateData.limitations,
      partialReason,
      selectedModel: modelForStage("synthesis"),
      apiKeys,
      budget,
      signal,
    });

    // ── VALIDATING_REPORT ───────────────────────────────────────
    checkCancelled();
    transitionTo("VALIDATING_REPORT");

    const bibliographyMd = buildProgrammaticBibliography(finalSourceBundle.sources);
    const fullMarkdown = [generated.markdown, bibliographyMd].filter(Boolean).join("\n\n");

    const finalCoverage = evaluateResearchCoverage({
      plan,
      evidence: stateData.evidence,
      claims: stateData.claims,
      contradictions: stateData.contradictions,
      credibilities: finalSourceBundle.credibilities,
    });

    const qualityGate = runReportQualityGate({
      reportMarkdown: fullMarkdown,
      intent,
      plan,
      sources: finalSourceBundle.sources,
      evidence: stateData.evidence,
      claims: stateData.claims,
      contradictions: stateData.contradictions,
      coverage: effectiveWebSearch ? finalCoverage : undefined,
      citationValidation: generated.citationValidation,
      existingPartialReason: partialReason,
      isDegradedSearch: stateData.isDegradedSearch,
      isDeterministicFallbackReport: generated.isDeterministicFallbackReport,
    });

    for (const qNote of qualityGate.notes) {
      if (!stateData.limitations.includes(qNote)) {
        stateData.limitations.push(qNote);
      }
    }

    const finalState: TerminalResearchState = qualityGate.status;
    if (finalState === "PARTIAL" && !partialReason) {
      partialReason = qualityGate.notes[0] ?? "Partial research coverage or verification limitations";
    }
    const terminationReason =
      finalState === "COMPLETED" ? "completed_verified" : "partial_coverage_or_budget";
    transitionTo(finalState, {
      partialReason,
      terminationReason,
      completedAt: new Date().toISOString(),
    });

    if (taskRepo) {
      for (const t of taskRepo.listByResearch(researchId)) {
        if (t.taskType === "synthesis") {
          const doneSynth = taskRepo.updateTask(t.id, {
            status: finalState === "COMPLETED" ? "COMPLETED" : "PARTIAL",
            completedAt: new Date().toISOString(),
          });
          if (doneSynth) emit("task_updated", doneSynth);
        }
      }
    }
    if (repoHandle && input.planDraftId) {
      try {
        new SqliteResearchPlanRepository(repoHandle).markCompleted(
          input.planDraftId,
          input.sessionId
        );
      } catch {
        // non-fatal
      }
    }

    const finalBudget = budget.snapshot();
    repository.saveBudgetUsage(researchId, finalBudget);

    emitStep({
      id: "synthesize",
      title: "Synthesize & validate report",
      detail: `Completed with ${generated.modelUsed.split("/").pop()} (${generated.citationValidation.validCitations} verified citations)`,
      status: "done",
      durationMs: Date.now() - step4Start,
    });

    // Emit final validated report tokens only AFTER validation passes (never unvalidated drafts)
    if (input.onToken) {
      input.onToken(fullMarkdown);
    }

    const result: ResearchResult = {
      overview: fullMarkdown,
      keyInsights: [],
      details: "",
      comparison: "",
      expertInsights: [],
      conclusion: "",
      sources: finalSourceBundle.sources,
      references: finalSourceBundle.sources,
      metadata: {
        researchId,
        workspaceId: input.workspaceId,
        projectId: input.projectId,
        status: finalState,
        partialReason,
        terminationReason,
        preset: input.preset ?? effectiveConfig?.preset,
        planDraftId: input.planDraftId,
        approvedPlanVersion: input.approvedPlanVersion,
        parentResearchId: input.parentResearchId,
        model: generated.modelUsed,
        provider: generated.providerUsed,
        searchProvider: stateData.searchProvider,
        isDegradedSearch: stateData.isDegradedSearch,
        intent: intent.intentType,
        workflowMode,
        tokensUsed: finalBudget.inputTokens + finalBudget.outputTokens,
        durationMs: Date.now() - startTime,
        isFallback: generated.isFallbackModel || generated.isDeterministicFallbackReport,
        steps,
        claimsTotal: stateData.claims.length,
        claimsVerified: stateData.claims.filter(
          (c) => c.verificationStatus === "supported" || c.verificationStatus === "partially_supported"
        ).length,
        contradictionsDetected: stateData.contradictions.length,
        limitations: stateData.limitations,
        budgetUsage: finalBudget,
        citationValidation: generated.citationValidation,
        qualityGatePassed: qualityGate.passed,
        qualityNotes: qualityGate.notes,
        generatedAt: new Date().toISOString(),
        query,
      },
    };

    repository.saveReport(researchId, result);
    if (finalState === "PARTIAL") {
      emit("research_partial", { reason: partialReason, result });
    }
    emit("budget", finalBudget);
    logInfo("Research run finished", {
      researchId,
      state: finalState,
      durationMs: result.metadata.durationMs,
      sources: result.sources.length,
      claims: result.metadata.claimsTotal,
    });

    return result;
  } catch (err) {
    const isShutdown =
      isShutdownAbortSignal(signal) ||
      (err instanceof ResearchError && Boolean(err.details?.shutdown));

    if (isShutdown) {
      saveRunCheckpoint(repository, researchId, currentState, stateData);
      repository.updateRunState(researchId, currentState, {
        workerId: undefined,
        leaseExpiresAt: undefined,
        partialReason: "Paused due to server shutdown; eligible for resume",
      });
      logWarn("Research run paused cleanly for graceful shutdown", {
        researchId,
        state: currentState,
      });
      throw err instanceof ResearchError
        ? err
        : new ResearchError(
            "Server shutting down; checkpoint saved for recovery",
            "worker_failure",
            { retryable: true, details: { shutdown: true } }
          );
    }

    const isPaused = err instanceof ResearchError && Boolean(err.details?.paused);
    if (isPaused) {
      saveRunCheckpoint(repository, researchId, currentState, stateData);
      transitionTo("PAUSED", {
        pauseRequested: false,
        workerId: undefined,
        leaseExpiresAt: undefined,
        terminationReason: "paused_by_user",
        partialReason: "Paused by user; checkpoint preserved for resume",
      });
      emit("research_paused", { researchId, pausedFromState: currentState });
      throw new ResearchError("Research paused by user", "research_cancelled", {
        retryable: true,
        details: { paused: true },
      });
    }

    const isCancel =
      (err instanceof ResearchError && err.kind === "research_cancelled") ||
      isRunCancelled(repository, researchId, signal);

    if (isCancel) {
      if (currentState !== "CANCELLED") {
        if (currentState !== "CANCELLING") {
          try {
            transitionTo("CANCELLING");
          } catch {
            // ignore
          }
        }
        repository.updateRunState(researchId, "CANCELLED", {
          completedAt: new Date().toISOString(),
          terminationReason: "cancelled_by_user",
          partialReason: "Cancelled by user",
        });
      }
      emit("research_cancelled", { researchId });
      throw new ResearchError("Research cancelled by user", "research_cancelled", {
        retryable: false,
      });
    }

    const classified =
      err instanceof ResearchError
        ? err
        : new ResearchError(err instanceof Error ? err.message : String(err), "worker_failure", {
            retryable: false,
          });
    repository.updateRunState(researchId, "FAILED", {
      errorCode: classified.kind,
      errorMessage: classified.message,
      terminationReason: classified.kind,
      completedAt: new Date().toISOString(),
    });
    logError("Research run failed", {
      researchId,
      kind: classified.kind,
      error: classified.message,
    });
    throw classified;
  }
}

function buildSourcesForPersistence(
  discovered: ResearchSearchResult[],
  documents: CrawledDocument[],
  evidence: Evidence[],
  files: FileContext[]
): {
  sources: ResearchSource[];
  credibilities: SourceCredibility[];
} {
  const docBySourceId = new Map<string, CrawledDocument>();
  for (const d of documents) {
    docBySourceId.set(d.sourceId, d);
  }
  const searchById = new Map(discovered.map((s) => [s.id, s]));
  const seenContentHashes = new Map<string, string>();
  const sources: ResearchSource[] = [];
  const credibilities: SourceCredibility[] = [];

  // Uploaded documents first
  files.forEach((f, idx) => {
    const sourceId = `file-${idx + 1}`;
    const doc = docBySourceId.get(sourceId);
    const evForSource = evidence.filter((e) => e.sourceId === sourceId);
    const citationKey = `S${sources.length + 1}`;

    sources.push({
      id: sourceId,
      citationKey,
      title: f.fileName,
      snippet: f.content.slice(0, 260),
      url: `file://${f.fileName}`,
      canonicalUrl: `file://${f.fileName}`,
      domain: "Uploaded Document",
      sourceType: "uploaded_document",
      crawlStatus: "success",
      credibilityLabel: evForSource.length > 0 ? "strong_supporting" : "useful_secondary",
      credibilityReason: "User-provided document attachment",
      evidenceCount: evForSource.length,
      fetchedAt: doc?.fetchedAt,
    });
    credibilities.push({
      sourceId,
      category: evForSource.length > 0 ? "strong_supporting" : "useful_secondary",
      reasons: ["User-provided local document"],
      sourceType: "uploaded_document",
      primarySourceProximity: "primary",
      hasAuthor: false,
      hasPublicationDate: false,
      independentGroupId: sourceId,
    });
  });

  // Web sources: prefer successfully crawled sources with evidence, then successful crawls, then snippets if degraded
  const candidateIds = Array.from(
    new Set([
      ...documents.filter((d) => d.status === "success").map((d) => d.sourceId),
      ...evidence.map((e) => e.sourceId),
    ])
  ).filter((id) => !id.startsWith("file-"));

  for (const sourceId of candidateIds) {
    const sr = searchById.get(sourceId);
    const doc = docBySourceId.get(sourceId);
    if (!sr && !doc) continue;

    const syntheticSr: ResearchSearchResult = sr ?? {
      id: sourceId,
      title: doc!.title,
      url: doc!.finalUrl,
      canonicalUrl: doc!.canonicalUrl,
      snippet: doc!.text.slice(0, 280),
      domain: doc!.domain,
      engines: ["searxng"],
      query: "",
      rank: 1,
      discoveredAt: doc!.fetchedAt,
    };

    const evForSource = evidence.filter((e) => e.sourceId === sourceId);
    const cred = assessSourceCredibility({
      source: syntheticSr,
      document: doc,
      evidenceForSource: evForSource,
      seenContentHashes,
    });

    const citationKey = `S${sources.length + 1}`;
    sources.push({
      id: sourceId,
      citationKey,
      title: doc?.title || syntheticSr.title,
      snippet:
        evForSource[0]?.exactQuote.slice(0, 280) ||
        syntheticSr.snippet ||
        doc?.text.slice(0, 280) ||
        "",
      url: doc?.finalUrl || syntheticSr.url,
      canonicalUrl: doc?.canonicalUrl || syntheticSr.canonicalUrl,
      domain: doc?.domain || syntheticSr.domain,
      publishedAt: doc?.publishedAt || syntheticSr.publishedAt,
      fetchedAt: doc?.fetchedAt,
      author: doc?.author,
      sourceType: cred.sourceType,
      crawlStatus: doc?.status ?? "failed",
      credibilityLabel: cred.category,
      credibilityReason: cred.reasons.join("; "),
      evidenceCount: evForSource.length,
    });
    credibilities.push(cred);
  }

  return { sources, credibilities };
}

function buildProgrammaticBibliography(sources: ResearchSource[]): string {
  if (sources.length === 0) return "";
  const lines = ["## Verified Sources", ""];
  sources.forEach((s, idx) => {
    const num = idx + 1;
    const parts: string[] = [];
    if (s.domain) parts.push(s.domain);
    if (s.publishedAt) parts.push(`published ${s.publishedAt}`);
    if (s.fetchedAt) parts.push(`retrieved ${s.fetchedAt.slice(0, 10)}`);
    if (s.credibilityLabel) parts.push(s.credibilityLabel.replace(/_/g, " "));
    const meta = parts.length > 0 ? ` — *${parts.join(", ")}*` : "";
    if (s.url.startsWith("http://") || s.url.startsWith("https://")) {
      lines.push(`${num}. [${s.title}](${s.url})${meta}`);
    } else {
      lines.push(`${num}. ${s.title}${meta}`);
    }
  });
  return lines.join("\n");
}

export function createNewResearchId(): string {
  return `res_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}
