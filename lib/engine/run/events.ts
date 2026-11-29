import { ResearchError } from "../errors";
import { logError } from "../logger";
import type { ResearchEventEnvelope, ResearchSSEEventType } from "../types";
import type { ResearchRepository } from "./store";

type EventSubscriber = (envelope: ResearchEventEnvelope) => void;

class ResearchEventHub {
  private readonly subscribers = new Map<string, Set<EventSubscriber>>();

  subscribe(researchId: string, listener: EventSubscriber): () => void {
    let set = this.subscribers.get(researchId);
    if (!set) {
      set = new Set();
      this.subscribers.set(researchId, set);
    }
    set.add(listener);
    return () => {
      const current = this.subscribers.get(researchId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.subscribers.delete(researchId);
      }
    };
  }

  private notifySubscribers(researchId: string, envelope: ResearchEventEnvelope): void {
    const listeners = this.subscribers.get(researchId);
    if (!listeners) return;
    for (const fn of listeners) {
      try {
        fn(envelope);
      } catch {
        // isolate broken subscriber
      }
    }
  }

  emitTransient(
    researchId: string,
    type: ResearchSSEEventType,
    payload: unknown
  ): ResearchEventEnvelope {
    const envelope: ResearchEventEnvelope = {
      seq: 0,
      researchId,
      type,
      timestamp: new Date().toISOString(),
      payload,
    };
    this.notifySubscribers(researchId, envelope);
    return envelope;
  }

  /**
   * Persist-before-emit for all non-token research events so reconnecting clients
   * never observe unpersisted sequence gaps. On persistence failure, notifies live
   * subscribers with an explicit error envelope and throws a persistence_failure error.
   */
  publish(
    repo: ResearchRepository,
    researchId: string,
    type: ResearchSSEEventType,
    payload: unknown
  ): ResearchEventEnvelope {
    if (type === "token") {
      return this.emitTransient(researchId, type, payload);
    }

    let envelope: ResearchEventEnvelope;
    try {
      envelope = repo.appendEvent(researchId, type, payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logError("Failed to persist research event before emit", {
        researchId,
        type,
        error: msg,
      });
      this.emitTransient(researchId, "error", {
        message: "Failed to persist research progress event.",
        code: "persistence_failure",
      });
      throw new ResearchError(`Failed to persist event ${type}: ${msg}`, "persistence_failure", {
        retryable: false,
      });
    }

    this.notifySubscribers(researchId, envelope);
    return envelope;
  }

  subscriberCount(researchId: string): number {
    return this.subscribers.get(researchId)?.size ?? 0;
  }
}

const globalHubKey = "__resagent_event_hub__";
const g = globalThis as Record<string, unknown>;

export function getResearchEventHub(): ResearchEventHub {
  if (!g[globalHubKey]) {
    g[globalHubKey] = new ResearchEventHub();
  }
  return g[globalHubKey] as ResearchEventHub;
}
