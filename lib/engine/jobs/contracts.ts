import type { JobContext, JobDefinition, JobHandler } from "../../core/contracts";
import { getApplicationEventBus } from "../events/bus";

export class JobHandlerRegistry {
  private readonly handlers = new Map<string, JobHandler>();

  register<TPayload, TResult>(handler: JobHandler<TPayload, TResult>): void {
    this.handlers.set(handler.jobType, handler as JobHandler);
  }

  get(jobType: string): JobHandler | undefined {
    return this.handlers.get(jobType);
  }

  async run<TPayload, TResult>(
    job: JobDefinition<TPayload>,
    signal: AbortSignal,
    correlationId: string
  ): Promise<TResult> {
    const handler = this.handlers.get(job.jobType);
    if (!handler) {
      throw new Error(`No JobHandler registered for type '${job.jobType}'`);
    }
    const bus = getApplicationEventBus();
    const ctx: JobContext = {
      signal,
      correlationId,
      reportProgress: (progress, message) => {
        bus.emit({
          eventType: "job.progress",
          resourceId: job.resourceId,
          actorScope: job.actor.ownerScope,
          correlationId,
          payload: { jobId: job.jobId, jobType: job.jobType, progress, message },
        });
      },
      saveCheckpoint: (state) => {
        bus.emit({
          eventType: "job.checkpoint",
          resourceId: job.resourceId,
          actorScope: job.actor.ownerScope,
          correlationId,
          payload: { jobId: job.jobId, state },
        });
      },
    };
    return (await handler.execute(job, ctx)) as TResult;
  }
}

const globalJobRegistryKey = "__resagent_job_registry__";
const g = globalThis as Record<string, unknown>;

export function getJobHandlerRegistry(): JobHandlerRegistry {
  if (!g[globalJobRegistryKey]) {
    g[globalJobRegistryKey] = new JobHandlerRegistry();
  }
  return g[globalJobRegistryKey] as JobHandlerRegistry;
}
