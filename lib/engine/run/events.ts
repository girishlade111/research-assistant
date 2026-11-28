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

  publish(
    repo: ResearchRepository,
    researchId: string,
    type: ResearchSSEEventType,
    payload: unknown
  ): ResearchEventEnvelope {
    // Persist every non-token event for durable replay; tokens are streamed live without DB bloat
    const envelope: ResearchEventEnvelope =
      type === "token"
        ? {
            seq: 0,
            researchId,
            type,
            timestamp: new Date().toISOString(),
            payload,
          }
        : repo.appendEvent(researchId, type, payload);

    const listeners = this.subscribers.get(researchId);
    if (listeners) {
      for (const fn of listeners) {
        try {
          fn(envelope);
        } catch {
          // isolate broken subscriber
        }
      }
    }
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
