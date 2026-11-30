import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { getApplicationEventBus } from "@/lib/engine/events/bus";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: Promise<{ executionId: string }> }) {
  let access;
  try {
    access = authenticateRequest(req);
    enforceRateLimit(req, "executions_stream");
    const actor = actorFromAccessContext(access);
    const { executionId } = await context.params;
    const execRepo = new SqliteExecutionRepository();
    const execution = execRepo.requireExecution(actor, executionId);

    const lastEventId = Number(
      req.headers.get("last-event-id") || new URL(req.url).searchParams.get("afterSeq") || 0
    );
    const prior = execRepo.listEvents(actor, execution.id, Number.isFinite(lastEventId) ? lastEventId : 0);

    const encoder = new TextEncoder();
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    let closed = false;

    const sendEvent = (seq: number, eventType: string, payload: unknown) => {
      if (closed) return;
      try {
        writer.write(encoder.encode(`id: ${seq}\nevent: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`));
      } catch {
        closed = true;
      }
    };

    for (const evt of prior) {
      sendEvent(evt.seq, evt.eventType, evt);
    }

    const isTerminal =
      execution.status === "COMPLETED" ||
      execution.status === "PARTIAL" ||
      execution.status === "FAILED" ||
      execution.status === "CANCELLED";

    if (isTerminal) {
      sendEvent(prior.length + 1, "done", { status: execution.status });
      closed = true;
      void writer.close().catch(() => {});
    } else {
      const bus = getApplicationEventBus();
      const unsub = bus.subscribe(execution.id, (evt) => {
        sendEvent(evt.sequence, evt.eventType, evt);
        if (evt.eventType === "execution_completed" || evt.eventType === "execution_failed" || evt.eventType === "execution_cancelled") {
          sendEvent(evt.sequence + 1, "done", { eventType: evt.eventType });
          unsub();
          if (!closed) {
            closed = true;
            void writer.close().catch(() => {});
          }
        }
      });

      req.signal.addEventListener(
        "abort",
        () => {
          unsub();
          if (!closed) {
            closed = true;
            void writer.close().catch(() => {});
          }
        },
        { once: true }
      );
    }

    const response = new Response(stream.readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
    attachSessionCookie(response, access);
    return response;
  } catch (error) {
    return errorJsonResponse(error, access);
  }
}
