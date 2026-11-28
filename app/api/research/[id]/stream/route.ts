import { getResearchEventHub } from "@/lib/engine/run/events";
import { getResearchRepository } from "@/lib/engine/run/store";
import { getActiveJobPromise } from "@/lib/engine/run/worker";
import {
  errorJsonResponse,
  formatSSEEnvelope,
  requireAuthorizedRun,
} from "@/lib/engine/api/validation";
import { attachSessionCookie } from "@/lib/engine/security/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { access, run } = requireAuthorizedRun(req, id);
    const repo = getResearchRepository();
    const hub = getResearchEventHub();

    const url = new URL(req.url);
    const lastEventIdHeader = req.headers.get("last-event-id");
    const afterSeqParam = url.searchParams.get("afterSeq");
    const afterSeq = Number.parseInt(lastEventIdHeader || afterSeqParam || "0", 10) || 0;

    const encoder = new TextEncoder();
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    let isClosed = false;

    const writeRaw = (chunk: string) => {
      if (isClosed) return;
      try {
        writer.write(encoder.encode(chunk));
      } catch {
        isClosed = true;
      }
    };

    const closeStream = async () => {
      if (isClosed) return;
      isClosed = true;
      try {
        await writer.close();
      } catch {
        // already closed
      }
    };

    const deliveredSeqs = new Set<number>();
    let terminalSent = false;

    const heartbeat = setInterval(() => {
      writeRaw(`: heartbeat ${Date.now()}\n\n`);
    }, 15_000);

    const unsubscribe = hub.subscribe(id, (envelope) => {
      if (envelope.seq > 0) {
        if (deliveredSeqs.has(envelope.seq)) return;
        deliveredSeqs.add(envelope.seq);
      }
      writeRaw(formatSSEEnvelope(envelope));
      if (envelope.type === "done") {
        terminalSent = true;
        clearInterval(heartbeat);
        unsubscribe();
        void closeStream();
      }
    });

    // Replay missed events after `afterSeq`
    const missed = repo.listEventsAfter(id, afterSeq);
    for (const evt of missed) {
      if (deliveredSeqs.has(evt.seq)) continue;
      deliveredSeqs.add(evt.seq);
      writeRaw(formatSSEEnvelope(evt));
      if (evt.type === "done") terminalSent = true;
    }

    const isTerminalState =
      run.state === "COMPLETED" ||
      run.state === "PARTIAL" ||
      run.state === "FAILED" ||
      run.state === "CANCELLED";

    if (!terminalSent && isTerminalState && !getActiveJobPromise(id)) {
      const report = repo.getReport(id);
      if (report) {
        writeRaw(`event: result\ndata: ${JSON.stringify(report)}\n\n`);
      }
      writeRaw(`event: done\ndata: ${JSON.stringify({ researchId: id, status: run.state })}\n\n`);
      terminalSent = true;
    }

    if (terminalSent) {
      clearInterval(heartbeat);
      unsubscribe();
      void closeStream();
    } else {
      req.signal.addEventListener(
        "abort",
        () => {
          clearInterval(heartbeat);
          unsubscribe();
          void closeStream();
        },
        { once: true }
      );
    }

    const response = new Response(stream.readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
    attachSessionCookie(response, access);
    return response;
  } catch (err) {
    return errorJsonResponse(err);
  }
}
