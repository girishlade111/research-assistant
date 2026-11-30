import crypto from "node:crypto";
import type { ApplicationEvent, ApplicationEventError } from "../../core/contracts";

type AppEventListener = (event: ApplicationEvent) => void;

class ApplicationEventBus {
  private readonly listeners = new Map<string, Set<AppEventListener>>();
  private readonly globalListeners = new Set<AppEventListener>();
  private readonly seqByResource = new Map<string, number>();

  subscribe(resourceId: string, listener: AppEventListener): () => void {
    let set = this.listeners.get(resourceId);
    if (!set) {
      set = new Set();
      this.listeners.set(resourceId, set);
    }
    set.add(listener);
    return () => {
      const current = this.listeners.get(resourceId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) this.listeners.delete(resourceId);
    };
  }

  subscribeAll(listener: AppEventListener): () => void {
    this.globalListeners.add(listener);
    return () => {
      this.globalListeners.delete(listener);
    };
  }

  emit<T>(params: {
    eventType: string;
    resourceId: string;
    actorScope: string;
    payload: T;
    correlationId?: string;
    sequence?: number;
    error?: ApplicationEventError;
  }): ApplicationEvent<T> {
    const nextSeq =
      params.sequence ?? (this.seqByResource.get(params.resourceId) ?? 0) + 1;
    this.seqByResource.set(params.resourceId, nextSeq);

    const event: ApplicationEvent<T> = {
      eventId: crypto.randomUUID(),
      eventType: params.eventType,
      sequence: nextSeq,
      resourceId: params.resourceId,
      actorScope: params.actorScope,
      correlationId: params.correlationId,
      timestamp: new Date().toISOString(),
      payload: params.payload,
      error: params.error,
    };

    const listeners = this.listeners.get(params.resourceId);
    if (listeners) {
      for (const fn of listeners) {
        try {
          fn(event);
        } catch {
          // isolate broken listener
        }
      }
    }
    for (const fn of this.globalListeners) {
      try {
        fn(event);
      } catch {
        // isolate broken global listener
      }
    }
    return event;
  }
}

const globalBusKey = "__resagent_app_event_bus__";
const g = globalThis as Record<string, unknown>;

export function getApplicationEventBus(): ApplicationEventBus {
  if (!g[globalBusKey]) {
    g[globalBusKey] = new ApplicationEventBus();
  }
  return g[globalBusKey] as ApplicationEventBus;
}
