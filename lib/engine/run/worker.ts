import crypto from "node:crypto";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { logError, logInfo, logWarn } from "../logger";
import type {
  ApiKeys,
  FileContext,
  ResearchResult,
  ResearchRunRecord,
  SearchMode,
  WorkflowMode,
} from "../types";
import type { EditableResearchPlan, ResearchRunConfig } from "../../core/research";
import { createNewResearchId, runDeepResearchOrchestrator } from "../orchestrator";
import {
  SHUTDOWN_ABORT_REASON,
  isShutdownAbortSignal,
  registerRunAbortController,
  triggerCooperativeCancellation,
  unregisterRunAbortController,
} from "./cancellation";
import { parseRunCheckpoint } from "./checkpoints";
import { getResearchEventHub } from "./events";
import { getResearchRepository, type ResearchRepository } from "./store";
import { SqliteExecutionRepository } from "../agents/executions";
import { SqliteAutomationRepository } from "../automations/repository";

const WORKER_ID = `worker_${process.pid}_${crypto.randomUUID().slice(0, 6)}`;
const LEASE_MS = 180_000;

interface ActiveJobEntry {
  researchId: string;
  promise: Promise<ResearchResult>;
  controller: AbortController;
}

const globalWorkerKey = "__resagent_active_jobs__";
const globalShutdownFlagKey = "__resagent_shutting_down__";
const globalShutdownHandlersKey = "__resagent_shutdown_handlers__";
const g = globalThis as Record<string, unknown>;

export function isServerShuttingDown(): boolean {
  return Boolean(g[globalShutdownFlagKey]);
}

export function resetShutdownStateForTest(): void {
  g[globalShutdownFlagKey] = false;
}

function getActiveJobs(): Map<string, ActiveJobEntry> {
  if (!g[globalWorkerKey]) {
    g[globalWorkerKey] = new Map<string, ActiveJobEntry>();
  }
  return g[globalWorkerKey] as Map<string, ActiveJobEntry>;
}

export interface EnqueueResearchJobParams {
  sessionId: string;
  workspaceId?: string;
  projectId?: string;
  conversationId?: string;
  idempotencyKey?: string;
  title?: string;
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  selectedModel: string;
  webSearchEnabled: boolean;
  files: FileContext[];
  apiKeys: ApiKeys;
  preset?: string;
  planDraftId?: string;
  approvedPlanVersion?: number;
  approvedPlan?: EditableResearchPlan;
  researchConfig?: ResearchRunConfig;
  parentResearchId?: string;
  knowledgeBaseIds?: string[];
  selectedDocumentIds?: string[];
  retrievalStrategy?: "keyword" | "semantic" | "hybrid" | "auto";
  repository?: ResearchRepository;
}

/**
 * Creates or retrieves an idempotent research run and starts background execution
 * decoupled from the HTTP client socket so browser disconnects do not kill active research.
 */
export function enqueueResearchJob(params: EnqueueResearchJobParams): {
  run: ResearchRunRecord;
  reused: boolean;
  promise: Promise<ResearchResult>;
} {
  if (isServerShuttingDown()) {
    throw new ResearchError(
      "Server is shutting down; not accepting new research jobs.",
      "worker_failure",
      { statusCode: 503, retryable: true }
    );
  }

  const repo = params.repository ?? getResearchRepository();
  const env = getEngineEnvConfig();
  const activeJobs = getActiveJobs();

  // Check idempotency key first
  if (params.idempotencyKey) {
    const existing = repo.findRunByIdempotencyKey(params.sessionId, params.idempotencyKey);
    if (existing) {
      const running = activeJobs.get(existing.id);
      if (running) {
        return { run: existing, reused: true, promise: running.promise };
      }
      const savedReport = repo.getReport(existing.id);
      if (savedReport) {
        return { run: existing, reused: true, promise: Promise.resolve(savedReport) };
      }
      if (existing.state === "FAILED" || existing.state === "CANCELLED") {
        throw new ResearchError(
          `Previous request with this idempotency key ended as ${existing.state}`,
          existing.state === "CANCELLED" ? "research_cancelled" : "worker_failure",
          { statusCode: 409, retryable: false }
        );
      }
      const resumed = resumeResearchJob(existing.id, params.apiKeys, repo);
      return { run: resumed.run, reused: true, promise: resumed.promise };
    }
  }

  // Enforce bounded concurrent runs
  if (activeJobs.size >= env.maxConcurrentRuns) {
    throw new ResearchError(
      `Maximum concurrent research runs (${env.maxConcurrentRuns}) active; try again shortly.`,
      "rate_limited",
      { statusCode: 429, retryable: true }
    );
  }

  const now = new Date().toISOString();
  const researchId = createNewResearchId();
  const effectiveConfig = params.researchConfig ?? params.approvedPlan?.config;
  const run: ResearchRunRecord = {
    id: researchId,
    sessionId: params.sessionId,
    workspaceId: params.workspaceId,
    projectId: params.projectId,
    conversationId: params.conversationId,
    idempotencyKey: params.idempotencyKey,
    title: params.title,
    query: params.query,
    workflowMode: params.workflowMode,
    mode: params.mode,
    preset: params.preset ?? effectiveConfig?.preset ?? "deep",
    planDraftId: params.planDraftId,
    approvedPlanVersion: params.approvedPlanVersion,
    parentResearchId: params.parentResearchId,
    configSnapshotJson: effectiveConfig ? JSON.stringify(effectiveConfig) : undefined,
    selectedModel: params.selectedModel,
    webSearchEnabled: params.webSearchEnabled,
    state: "QUEUED",
    cancelRequested: false,
    pauseRequested: false,
    createdAt: now,
    updatedAt: now,
  };

  repo.createRun(run);
  const promise = launchWorkerExecution(run, params.files, params.apiKeys, repo, {
    approvedPlan: params.approvedPlan,
    researchConfig: effectiveConfig,
    knowledgeBaseIds: params.knowledgeBaseIds,
    selectedDocumentIds: params.selectedDocumentIds,
    retrievalStrategy: params.retrievalStrategy,
  });

  // Opportunistic retention cleanup
  try {
    repo.purgeExpiredRuns(env.retentionDays);
  } catch {
    // non-fatal
  }

  return { run, reused: false, promise };
}

export function launchWorkerExecution(
  run: ResearchRunRecord,
  files: FileContext[],
  apiKeys: ApiKeys,
  repo: ResearchRepository = getResearchRepository(),
  extras?: {
    approvedPlan?: EditableResearchPlan;
    researchConfig?: ResearchRunConfig;
    knowledgeBaseIds?: string[];
    selectedDocumentIds?: string[];
    retrievalStrategy?: "keyword" | "semantic" | "hybrid" | "auto";
  }
): Promise<ResearchResult> {
  const activeJobs = getActiveJobs();
  const existing = activeJobs.get(run.id);
  if (existing) return existing.promise;

  if (!repo.tryAcquireLease(run.id, WORKER_ID, LEASE_MS)) {
    throw new ResearchError("Research job is already leased or finished", "worker_failure", {
      retryable: false,
    });
  }

  let resolvedConfig = extras?.researchConfig;
  if (!resolvedConfig && run.configSnapshotJson) {
    try {
      resolvedConfig = JSON.parse(run.configSnapshotJson) as ResearchRunConfig;
    } catch {
      resolvedConfig = undefined;
    }
  }

  const controller = new AbortController();
  registerRunAbortController(run.id, controller);
  const hub = getResearchEventHub();

  const promise = (async () => {
    // Periodically renew lease during long jobs
    const leaseTimer = setInterval(() => {
      try {
        repo.tryAcquireLease(run.id, WORKER_ID, LEASE_MS);
      } catch {
        // ignore
      }
    }, 30_000);

    try {
      const result = await runDeepResearchOrchestrator({
        researchId: run.id,
        sessionId: run.sessionId,
        workspaceId: run.workspaceId,
        projectId: run.projectId,
        workerId: WORKER_ID,
        query: run.query,
        workflowMode: run.workflowMode,
        mode: run.mode,
        selectedModel: run.selectedModel,
        webSearchEnabled: run.webSearchEnabled,
        preset: run.preset,
        planDraftId: run.planDraftId,
        approvedPlanVersion: run.approvedPlanVersion,
        approvedPlan: extras?.approvedPlan,
        researchConfig: resolvedConfig,
        knowledgeBaseIds: extras?.knowledgeBaseIds,
        selectedDocumentIds: extras?.selectedDocumentIds,
        retrievalStrategy: extras?.retrievalStrategy,
        parentResearchId: run.parentResearchId,
        files,
        apiKeys,
        repository: repo,
        signal: controller.signal,
        onToken: (text) => hub.publish(repo, run.id, "token", { text }),
      });
      hub.publish(repo, run.id, "result", result);
      hub.publish(repo, run.id, "done", { researchId: run.id, status: result.metadata.status });
      return result;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const safeEmit = (type: "error" | "done", payload: unknown) => {
        try {
          hub.publish(repo, run.id, type, payload);
        } catch {
          hub.emitTransient(run.id, type, payload);
        }
      };
      if (err instanceof ResearchError && Boolean(err.details?.paused)) {
        safeEmit("done", { researchId: run.id, status: "PAUSED" });
      } else if (err instanceof ResearchError && err.kind === "research_cancelled") {
        safeEmit("done", { researchId: run.id, status: "CANCELLED" });
      } else if (
        isShutdownAbortSignal(controller.signal) ||
        (err instanceof ResearchError && Boolean(err.details?.shutdown))
      ) {
        try {
          hub.publish(repo, run.id, "warning", {
            kind: "server_shutdown",
            message: "Server shutting down; checkpoint preserved for recovery.",
          });
        } catch {
          // ignore if DB already closed on timeout
        }
        safeEmit("error", {
          message: "Server shutting down; research paused cleanly at checkpoint and can be resumed.",
        });
        safeEmit("done", { researchId: run.id, status: "PAUSED" });
      } else {
        safeEmit("error", { message: msg });
        safeEmit("done", { researchId: run.id, status: "FAILED" });
      }
      throw err;
    } finally {
      clearInterval(leaseTimer);
      unregisterRunAbortController(run.id);
      activeJobs.delete(run.id);
    }
  })();

  // Prevent unhandled rejection if HTTP caller disconnected
  promise.catch((err) => {
    logWarn("Background research job terminated", {
      researchId: run.id,
      reason: err instanceof Error ? err.message : String(err),
    });
  });

  activeJobs.set(run.id, { researchId: run.id, promise, controller });
  return promise;
}

export function resumeResearchJob(
  researchId: string,
  apiKeys: ApiKeys,
  repo: ResearchRepository = getResearchRepository()
): { run: ResearchRunRecord; promise: Promise<ResearchResult> } {
  if (isServerShuttingDown()) {
    throw new ResearchError(
      "Server is shutting down; resume requests are rejected.",
      "worker_failure",
      { statusCode: 503, retryable: true }
    );
  }
  const run = repo.getRun(researchId);
  if (!run) {
    throw new ResearchError("Research run not found", "invalid_request", {
      statusCode: 404,
      retryable: false,
    });
  }
  if (
    run.state === "COMPLETED" ||
    run.state === "PARTIAL" ||
    run.state === "CANCELLED"
  ) {
    const report = repo.getReport(researchId);
    if (report) {
      return { run, promise: Promise.resolve(report) };
    }
    throw new ResearchError(`Research run is already in terminal state ${run.state}`, "invalid_request", {
      statusCode: 409,
      retryable: false,
    });
  }
  if (run.state === "FAILED") {
    throw new ResearchError("Cannot resume a failed research run", "invalid_request", {
      statusCode: 409,
      retryable: false,
    });
  }
  if (run.cancelRequested) {
    throw new ResearchError("Cannot resume a cancelled research run", "research_cancelled", {
      statusCode: 409,
      retryable: false,
    });
  }

  const activeJobs = getActiveJobs();
  if (activeJobs.has(researchId)) {
    return { run, promise: activeJobs.get(researchId)!.promise };
  }
  if (activeJobs.size >= getEngineEnvConfig().maxConcurrentRuns) {
    throw new ResearchError(
      `Maximum concurrent research runs (${getEngineEnvConfig().maxConcurrentRuns}) active; recovery deferred.`,
      "rate_limited",
      { statusCode: 429, retryable: true }
    );
  }

  // Clear stale lease if expired or dead worker
  repo.updateRunState(researchId, run.state, {
    workerId: undefined,
    leaseExpiresAt: undefined,
  });

  const promise = launchWorkerExecution(run, [], apiKeys, repo);
  return { run, promise };
}

export function cancelResearchJob(
  researchId: string,
  repo: ResearchRepository = getResearchRepository()
): boolean {
  return triggerCooperativeCancellation(repo, researchId);
}

export function pauseResearchJob(
  researchId: string,
  repo: ResearchRepository = getResearchRepository()
): boolean {
  return repo.requestPause(researchId);
}

export interface StartupRecoveryFailure {
  researchId: string;
  error: string;
  permanent: boolean;
}

export interface StartupRecoveryStatus {
  ok: boolean;
  executed: boolean;
  attempted: number;
  resumed: number;
  cancelled: number;
  deferred: number;
  failed: StartupRecoveryFailure[];
  stuckRuns: number;
  error?: string;
  timestamp: string;
}

const MAX_STARTUP_RECOVERY_ATTEMPTS = 2;
const globalRecoveryStatusKey = "__resagent_startup_recovery_status__";

export function getStartupRecoveryStatus(): StartupRecoveryStatus {
  const existing = g[globalRecoveryStatusKey] as StartupRecoveryStatus | undefined;
  if (existing) return existing;
  return {
    ok: true,
    executed: false,
    attempted: 0,
    resumed: 0,
    cancelled: 0,
    deferred: 0,
    failed: [],
    stuckRuns: 0,
    timestamp: new Date(0).toISOString(),
  };
}

export function setStartupRecoveryStatus(status: StartupRecoveryStatus): void {
  g[globalRecoveryStatusKey] = status;
}

const TERMINAL_STATES = new Set(["COMPLETED", "PARTIAL", "FAILED", "CANCELLED"]);

export function recoverStaleJobsOnStartup(
  apiKeys: ApiKeys,
  repo: ResearchRepository = getResearchRepository()
): StartupRecoveryStatus {
  const nowIso = new Date().toISOString();
  const failed: StartupRecoveryFailure[] = [];
  let attempted = 0;
  let resumed = 0;
  let cancelled = 0;
  let deferred = 0;

  try {
    try {
      new SqliteExecutionRepository().recoverInterruptedExecutionsOnStartup();
    } catch {
      // Non-fatal if executions table not yet initialized
    }
    try {
      new SqliteAutomationRepository().recoverInterruptedAutomationsOnStartup();
    } catch {
      // Non-fatal if automations table not yet initialized
    }
    const stale = repo.listStaleRuns(nowIso);
    for (const run of stale) {
      if (TERMINAL_STATES.has(run.state)) continue;
      attempted += 1;

      if (run.cancelRequested) {
        repo.updateRunState(run.id, "CANCELLED", {
          completedAt: nowIso,
          partialReason: "Cancelled prior to worker recovery",
          workerId: undefined,
          leaseExpiresAt: undefined,
        });
        cancelled += 1;
        continue;
      }

      const checkpointCheck = parseRunCheckpoint(repo, run.id);
      if (checkpointCheck.status === "corrupt") {
        logError("Startup recovery found malformed checkpoint", {
          researchId: run.id,
          state: run.state,
          error: checkpointCheck.error,
        });
        repo.updateRunState(run.id, "FAILED", {
          errorCode: "persistence_failure",
          errorMessage: `Startup recovery failed: ${checkpointCheck.error}`,
          completedAt: nowIso,
          workerId: undefined,
          leaseExpiresAt: undefined,
        });
        failed.push({
          researchId: run.id,
          error: checkpointCheck.error,
          permanent: true,
        });
        continue;
      }

      const events = repo.listEventsAfter(run.id, 0);
      const priorRecoveryCount = events.filter(
        (e) =>
          e.type === "warning" &&
          typeof e.payload === "object" &&
          e.payload !== null &&
          (e.payload as Record<string, unknown>).kind === "startup_recovery"
      ).length;

      if (priorRecoveryCount >= MAX_STARTUP_RECOVERY_ATTEMPTS) {
        const limitErr = `Exceeded maximum startup recovery attempts (${MAX_STARTUP_RECOVERY_ATTEMPTS})`;
        logError("Startup recovery limit exceeded", {
          researchId: run.id,
          state: run.state,
          attempts: priorRecoveryCount,
        });
        repo.updateRunState(run.id, "FAILED", {
          errorCode: "worker_failure",
          errorMessage: limitErr,
          completedAt: nowIso,
          workerId: undefined,
          leaseExpiresAt: undefined,
        });
        failed.push({
          researchId: run.id,
          error: limitErr,
          permanent: true,
        });
        continue;
      }

      try {
        repo.appendEvent(run.id, "warning", {
          kind: "startup_recovery",
          attempt: priorRecoveryCount + 1,
          fromState: run.state,
        });
        logInfo("Recovering stale research run from checkpoint", {
          researchId: run.id,
          state: run.state,
          attempt: priorRecoveryCount + 1,
        });
        resumeResearchJob(run.id, apiKeys, repo);
        resumed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isConcurrencyDeferred =
          err instanceof ResearchError && err.kind === "rate_limited";
        if (isConcurrencyDeferred) {
          deferred += 1;
          logWarn("Deferred stale research recovery due to concurrency limit", {
            researchId: run.id,
            state: run.state,
          });
        } else {
          const isPermanent = !(err instanceof ResearchError) || !err.retryable;
          logError("Failed to recover stale research run", {
            researchId: run.id,
            state: run.state,
            error: msg,
            permanent: isPermanent,
          });
          if (isPermanent) {
            try {
              repo.updateRunState(run.id, "FAILED", {
                errorCode: err instanceof ResearchError ? err.kind : "worker_failure",
                errorMessage: `Startup recovery failed: ${msg}`,
                completedAt: nowIso,
                workerId: undefined,
                leaseExpiresAt: undefined,
              });
            } catch {
              // If state update itself fails, stuckRuns will reflect it
            }
          }
          failed.push({
            researchId: run.id,
            error: msg,
            permanent: isPermanent,
          });
        }
      }
    }

    const remainingStuck = repo.listStaleRuns(new Date().toISOString()).filter(
      (r) => !TERMINAL_STATES.has(r.state)
    ).length;

    const status: StartupRecoveryStatus = {
      ok: failed.length === 0,
      executed: true,
      attempted,
      resumed,
      cancelled,
      deferred,
      failed,
      stuckRuns: remainingStuck,
      timestamp: new Date().toISOString(),
    };
    setStartupRecoveryStatus(status);
    return status;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logError("Startup recovery encountered a critical failure", {
      error: msg,
    });
    const status: StartupRecoveryStatus = {
      ok: false,
      executed: true,
      attempted,
      resumed,
      cancelled,
      deferred,
      failed,
      stuckRuns: -1,
      error: msg,
      timestamp: new Date().toISOString(),
    };
    setStartupRecoveryStatus(status);
    return status;
  }
}

export function getActiveJobPromise(researchId: string): Promise<ResearchResult> | null {
  return getActiveJobs().get(researchId)?.promise ?? null;
}

export function getActiveJobCount(): number {
  return getActiveJobs().size;
}

export interface ShutdownReport {
  signal: string;
  activeAtStart: number;
  drainedCleanly: boolean;
  timedOut: boolean;
  elapsedMs: number;
  repositoryClosed: boolean;
}

/**
 * Coordinates a bounded graceful shutdown:
 * stops accepting new jobs, signals active loops via SHUTDOWN_ABORT_REASON (preserving
 * recoverable non-terminal state and checkpoints), waits up to timeoutMs for active promises
 * before clearing leases and closing default SQLite handles. Never calls process.exit prematurely.
 */
export async function initiateGracefulShutdown(
  signalName: string = "SIGTERM",
  options?: {
    timeoutMs?: number;
    repository?: ResearchRepository;
  }
): Promise<ShutdownReport> {
  const startedAt = Date.now();
  const timeoutMs = Math.max(100, options?.timeoutMs ?? 8_000);
  g[globalShutdownFlagKey] = true;

  const activeJobs = getActiveJobs();
  const entries = Array.from(activeJobs.values());
  const activeAtStart = entries.length;

  logWarn("Graceful shutdown initiated", {
    signal: signalName,
    activeJobs: activeAtStart,
    timeoutMs,
  });

  for (const entry of entries) {
    if (!entry.controller.signal.aborted) {
      entry.controller.abort(SHUTDOWN_ABORT_REASON);
    }
  }

  let timedOut = false;
  if (entries.length > 0) {
    const settled = await Promise.race([
      Promise.allSettled(entries.map((e) => e.promise)).then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
    timedOut = !settled;
  }

  const repo = options?.repository ?? getResearchRepository();
  let repositoryClosed = false;
  if (!timedOut) {
    for (const entry of entries) {
      try {
        const current = repo.getRun(entry.researchId);
        if (current && !TERMINAL_STATES.has(current.state)) {
          repo.updateRunState(entry.researchId, current.state, {
            workerId: undefined,
            leaseExpiresAt: undefined,
          });
        }
      } catch {
        // ignore if run state unchanged or DB closed
      }
    }
  }

  try {
    repo.close();
    repositoryClosed = true;
  } catch {
    repositoryClosed = false;
  }

  const elapsedMs = Date.now() - startedAt;
  logInfo("Graceful shutdown complete", {
    signal: signalName,
    activeAtStart,
    timedOut,
    elapsedMs,
    repositoryClosed,
  });

  return {
    signal: signalName,
    activeAtStart,
    drainedCleanly: !timedOut,
    timedOut,
    elapsedMs,
    repositoryClosed,
  };
}

export function registerGracefulShutdownHandlers(): boolean {
  if (g[globalShutdownHandlersKey]) {
    return false;
  }
  g[globalShutdownHandlersKey] = true;

  const handleSignal = (sig: NodeJS.Signals) => {
    if (isServerShuttingDown()) return;
    void initiateGracefulShutdown(sig).catch((err) => {
      logError("Graceful shutdown failed", {
        signal: sig,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  };

  process.once("SIGTERM", handleSignal);
  process.once("SIGINT", handleSignal);
  return true;
}
