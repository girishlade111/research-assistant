import { NextResponse } from "next/server";
import { runSingleAgent } from "@/lib/engine/agent";
import type { ApiKeys, SearchMode, WorkflowMode } from "@/lib/engine/types";

function getApiKeys(): ApiKeys {
  return {
    nvidiaKey: process.env.NVIDIA_API_KEY,
    openrouterKey: process.env.OPENROUTER_API_KEY,
  };
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const {
      query,
      mode = "pro",
      workflowMode = "chat",
      model = "auto",
      webSearchEnabled = true,
      files = [],
      conversationHistory = [],
    } = body as {
      query?: string;
      mode?: SearchMode;
      workflowMode?: WorkflowMode;
      model?: string;
      webSearchEnabled?: boolean;
      files?: Array<{ fileName: string; fileType: string; content: string }>;
      conversationHistory?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
    };

    const apiKeys = getApiKeys();
    if (!apiKeys.nvidiaKey && !apiKeys.openrouterKey) {
      return NextResponse.json(
        {
          success: false,
          error: "No API keys configured. Add NVIDIA_API_KEY or OPENROUTER_API_KEY in .env.local.",
        },
        { status: 503 }
      );
    }

    if (!query || !query.trim()) {
      return NextResponse.json(
        { success: false, error: "Query is required" },
        { status: 400 }
      );
    }

    const encoder = new TextEncoder();
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    let isClosed = false;

    const sendSSE = (eventName: string, data: unknown) => {
      if (isClosed) return;
      try {
        const sseString = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
        writer.write(encoder.encode(sseString));
      } catch {
        isClosed = true;
      }
    };

    (async () => {
      try {
        const result = await runSingleAgent({
          query: query.trim(),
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
        });

        sendSSE("result", result);
      } catch (error: unknown) {
        if (!req.signal.aborted) {
          const msg = error instanceof Error ? error.message : String(error);
          sendSSE("error", { message: msg });
        }
      } finally {
        sendSSE("done", {});
        isClosed = true;
        try {
          await writer.close();
        } catch {
          // already closed
        }
      }
    })();

    return new Response(stream.readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
