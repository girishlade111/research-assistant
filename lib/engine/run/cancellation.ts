import type { ResearchRepository } from "./store";

const globalCancelKey = "__resagent_cancel_controllers__";
const g = globalThis as Record<string, unknown>;

function getControllerMap(): Map<string, AbortController> {
  if (!g[globalCancelKey]) {
    g[globalCancelKey] = new Map<string, AbortController>();
  }
  return g[globalCancelKey] as Map<string, AbortController>;
}

export function registerRunAbortController(
  researchId: string,
  controller: AbortController
): void {
  getControllerMap().set(researchId, controller);
}

export function unregisterRunAbortController(researchId: string): void {
  getControllerMap().delete(researchId);
}

export function triggerCooperativeCancellation(
  repo: ResearchRepository,
  researchId: string
): boolean {
  const updated = repo.requestCancel(researchId);
  const controller = getControllerMap().get(researchId);
  if (controller && !controller.signal.aborted) {
    controller.abort(new Error("Research cancelled by user"));
  }
  return updated;
}

export const SHUTDOWN_ABORT_REASON = "RESAGENT_SERVER_SHUTDOWN";

export function isShutdownAbortSignal(signal?: AbortSignal): boolean {
  return Boolean(signal?.aborted && signal.reason === SHUTDOWN_ABORT_REASON);
}

export function isRunCancelled(
  repo: ResearchRepository,
  researchId: string,
  signal?: AbortSignal
): boolean {
  if (signal?.aborted) {
    if (signal.reason === SHUTDOWN_ABORT_REASON) {
      return repo.isCancelRequested(researchId);
    }
    return true;
  }
  return repo.isCancelRequested(researchId);
}
