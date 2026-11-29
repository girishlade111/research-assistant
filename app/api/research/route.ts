import { NextResponse } from "next/server";
import { runSingleAgent } from "@/lib/engine/agent";
import { enqueueResearchJob } from "@/lib/engine/run/worker";
import { getResearchEventHub } from "@/lib/engine/run/events";
import { getResearchRepository } from "@/lib/engine/run/store";
import { isSimpleGreeting } from "@/lib/engine/research/intent";
import {
  authenticateRequest,
  attachSessionCookie,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import {
  errorJsonResponse,
  formatSSEEnvelope,
  getApiKeysFromEnv,
  ResearchPostRequestSchema,
  validateAttachments,
} from "@/lib/engine/api/validation";
import { ResearchError, classifyError, userFacingMessage } from "@/lib/engine/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "research_post");

    const rawBody = await req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      throw new ResearchError("Invalid JSON request body", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const parsed = ResearchPostRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstMsg = parsed.error.issues[0]?.message || "Invalid request payload";
      throw new ResearchError(firstMsg, "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const {
      query,
      mode,
      workflowMode,
      model,
      webSearchEnabled,
      idempotencyKey,
      files: rawFiles,
      conversationHistory,
    } = parsed.data;

    const files = validateAttachments(rawFiles);
    const apiKeys = getApiKeysFromEnv();

    if (!apiKeys.nvidiaKey && !apiKeys.openrouterKey) {
      return NextResponse.json(
        {
          success: false,
          error: "No API keys configured. Add NVIDIA_API_KEY or OPENROUTER_API_KEY in .env.local.",
          code: "provider_auth",
          providerCode: "MISSING_CONFIGURATION",
        },
        { status: 503 }
      );
    }

    const isDeepResearchRun = workflowMode === "research";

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

    const sendSSE = (eventName: string, data: unknown, seq?: number) => {
      const idLine = seq && seq > 0 ? `id: ${seq}\n` : "";
      writeRaw(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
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

    if (isDeepResearchRun) {
      const repo = getResearchRepository();
      const hub = getResearchEventHub();
      const { run, reused, promise } = enqueueResearchJob({
        sessionId: access.sessionId,
        idempotencyKey,
        query,
        workflowMode,
        mode,
        selectedModel: model,
        webSearchEnabled,
        files,
        apiKeys,
        repository: repo,
      });

      // Replay any already-persisted events first (for idempotent reuse), then attach live
      const deliveredSeqs = new Set<number>();
      const heartbeat = setInterval(() => {
        writeRaw(`: heartbeat ${Date.now()}\n\n`);
      }, 15_000);

      let terminalSent = false;
      const unsubscribe = hub.subscribe(run.id, (envelope) => {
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

      // Emit researchId immediately so client can track/cancel/reconnect
      sendSSE("research_created", { researchId: run.id, mode, workflowMode, query, reused });

      const priorEvents = repo.listEventsAfter(run.id, 0);
      for (const evt of priorEvents) {
        if (deliveredSeqs.has(evt.seq)) continue;
        deliveredSeqs.add(evt.seq);
        writeRaw(formatSSEEnvelope(evt));
        if (evt.type === "done") terminalSent = true;
      }

      if (terminalSent) {
        clearInterval(heartbeat);
        unsubscribe();
        void closeStream();
      } else {
        // If HTTP client disconnects, stop writing SSE but let background worker continue!
        req.signal.addEventListener(
          "abort",
          () => {
            clearInterval(heartbeat);
            unsubscribe();
            void closeStream();
          },
          { once: true }
        );

        void promise.catch(() => {
          // Worker publishes error + done to hub
        });
      }
    } else {
      // Fast path for chat / planning conversations
      const heartbeat = setInterval(() => {
        writeRaw(`: heartbeat ${Date.now()}\n\n`);
      }, 15_000);

      (async () => {
        try {
          const result = await runSingleAgent({
            sessionId: access.sessionId,
            query,
            workflowMode,
            mode,
            selectedModel: model,
            webSearchEnabled,
            files,
            conversationHistory,
            apiKeys,
            signal: req.signal,
            onStatus: (message) => sendSSE("status", { message }),
            onStep: (step) => sendSSE("step", step),
            onToken: (text) => sendSSE("token", { text }),
            onWorkflowMode: (evt) => sendSSE("workflow_mode", evt),
            onEvent: (type, payload) => {
              if (type === "research_created") {
                sendSSE("research_created", payload);
              }
            },
          });
          sendSSE("result", result);
        } catch (error: unknown) {
          if (!req.signal.aborted) {
            const classified = classifyError(error);
            sendSSE("error", {
              message: userFacingMessage(classified),
              detail: classified.message,
              code: classified.kind,
              providerCode: classified.providerCode,
              provider: classified.provider,
              retryable: classified.retryable,
            });
          }
        } finally {
          clearInterval(heartbeat);
          sendSSE("done", {});
          await closeStream();
        }
      })();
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
  } catch (error: unknown) {
    return errorJsonResponse(error, access);
  }
}
