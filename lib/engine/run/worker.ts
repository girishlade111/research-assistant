import crypto from "node:crypto";
import { getEngineEnvConfig } from "../config";
import { ResearchError } from "../errors";
import { logInfo, logWarn } from "../logger";
import type {
  ApiKeys,
  FileContext,
  ResearchResult,
  ResearchRunRecord,
  SearchMode,
  WorkflowMode,
} from "../types";
import { createNewResearchId, runDeepResearchOrchestrator } from "../orchestrator";
import {
  registerRunAbortController,
  triggerCooperativeCancellation,
  unregisterRunAbortController,
} from "./cancellation";
import { getResearchEventHub } from "./events";
import { getResearchRepository, type ResearchRepository } from "./store";

const WORKER_ID = `worker_${process.pid}_${crypto.randomUUID().slice(0, 6)}`;
const LEASE_MS = 180_000;

interface ActiveJobEntry {
  researchId: string;
  promise: Promise<ResearchResult>;
  controller: AbortController;
}

const globalWorkerKey = "__resagent_active_jobs__";
const g = globalThis as Record<string, unknown>;

function getActiveJobs(): Map<string, ActiveJobEntry> {
  if (!g[globalWorkerKey]) {
    g[globalWorkerKey] = new Map<string, ActiveJobEntry>();
  }
  return g[globalWorkerKey] as Map<string, ActiveJobEntry>;
}

export interface EnqueueResearchJobParams {
  sessionId: string;
  idempotencyKey?: string;
  query: string;
  workflowMode: WorkflowMode;
  mode: SearchMode;
  selectedModel: string;
  webSearchEnabled: boolean;
  files: FileContext[];
  apiKeys: ApiKeys;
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
  const run: ResearchRunRecord = {
    id: researchId,
    sessionId: params.sessionId,
    idempotencyKey: params.idempotencyKey,
    query: params.query,
    workflowMode: params.workflowMode,
    mode: params.mode,
    selectedModel: params.selectedModel,
    webSearchEnabled: params.webSearchEnabled,
    state: "QUEUED",
    cancelRequested: false,
    createdAt: now,
    updatedAt: now,
  };

  repo.createRun(run);
  const promise = launchWorkerExecution(run, params.files, params.apiKeys, repo);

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
  repo: ResearchRepository = getResearchRepository()
): Promise<ResearchResult> {
  const activeJobs = getActiveJobs();
  const existing = activeJobs.get(run.id);
  if (existing) return existing.promise;

  if (!repo.tryAcquireLease(run.id, WORKER_ID, LEASE_MS)) {
    throw new ResearchError("Research job is already leased or finished", "worker_failure", {
      retryable: false,
    });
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
        workerId: WORKER_ID,
        query: run.query,
        workflowMode: run.workflowMode,
        mode: run.mode,
        selectedModel: run.selectedModel,
        webSearchEnabled: run.webSearchEnabled,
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
      if (err instanceof ResearchError && err.kind === "research_cancelled") {
        hub.publish(repo, run.id, "done", { researchId: run.id, status: "CANCELLED" });
      } else {
        hub.publish(repo, run.id, "error", { message: msg });
        hub.publish(repo, run.id, "done", { researchId: run.id, status: "FAILED" });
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
  }
  if (run.cancelRequested) {
    throw new ResearchError("Cannot resume a cancelled research run", "research_cancelled", {
      statusCode: 409,
      retryable: false,
    });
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

export function recoverStaleJobsOnStartup(
  apiKeys: ApiKeys,
  repo: ResearchRepository = getResearchRepository()
): number {
  const stale = repo.listStaleRuns(new Date().toISOString());
  let resumed = 0;
  for (const run of stale) {
    if (run.cancelRequested) {
      repo.updateRunState(run.id, "CANCELLED", { completedAt: new Date().toISOString() });
      continue;
    }
    try {
      logInfo("Recovering stale research run from checkpoint", {
        researchId: run.id,
        state: run.state,
      });
      resumeResearchJob(run.id, apiKeys, repo);
      resumed += 1;
    } catch {
      // ignore if concurrency cap reached
    }
  }
  return resumed;
}

export function getActiveJobPromise(researchId: string): Promise<ResearchResult> | null {
  return getActiveJobs().get(researchId)?.promise ?? null;
}

export function getActiveJobCount(): number {
  return getActiveJobs().size;
}
