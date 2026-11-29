import type { AgentStepEvent, ResearchResult, WorkflowMode } from "./types";

export interface SSEStreamCallbacks {
  onGenerationStarted?: (payload: {
    requestedModel: string;
    selectedModel: string;
    provider: string;
    routingStrategy?: string;
    taskCategory?: string;
  }) => void;
  onResearchCreated?: (payload: { researchId: string }) => void;
  onTaskUpdated?: (payload: Record<string, unknown>) => void;
  onResearchPaused?: (payload: { researchId: string; pausedFromState?: string }) => void;
  onStatus: (message: string) => void;
  onStep: (step: AgentStepEvent) => void;
  onToken: (text: string) => void;
  onReasoningStatus?: (message: string) => void;
  onToolCall?: (payload: { id: string; name: string; arguments: Record<string, unknown> }) => void;
  onToolResult?: (payload: { id: string; name: string; output: unknown }) => void;
  onUsage?: (payload: {
    requestedModel: string;
    actualModel: string;
    provider: string;
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    actualCostUsd?: number | null;
    estimatedCostUsd?: number | null;
    durationMs: number;
  }) => void;
  onContextWarning?: (payload: { reasons: string[] }) => void;
  onModelFallback?: (payload: {
    fromModel: string;
    toModel: string;
    provider: string;
    reason?: string;
  }) => void;
  onResult: (result: ResearchResult) => void;
  onError: (message: string) => void;
  onDone: () => void;
  onWorkflowMode: (event: { mode: WorkflowMode; autoSwitched?: boolean; reason?: string }) => void;
  onSeq?: (seq: number) => void;
}

/**
 * Robust SSE stream reader supporting arbitrary chunk boundaries, CRLF/LF newlines,
 * multiple events per chunk, sequence-based deduplication, and clean stream teardown.
 */
export async function readSSEStream(
  response: Response,
  callbacks: SSEStreamCallbacks
): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("No response stream");

  const decoder = new TextDecoder();
  const seenSeqs = new Set<number>();
  let buffer = "";
  let currentEvent = "";
  let currentId = 0;
  let dataLines: string[] = [];

  const dispatchEvent = () => {
    if (dataLines.length === 0) {
      currentEvent = "";
      currentId = 0;
      return;
    }
    const rawData = dataLines.join("\n").trim();
    const eventName = currentEvent;
    const seqId = currentId;
    dataLines = [];
    currentEvent = "";
    currentId = 0;

    if (!rawData) return;

    if (seqId > 0) {
      if (seenSeqs.has(seqId)) return;
      seenSeqs.add(seqId);
      callbacks.onSeq?.(seqId);
    }

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData) as Record<string, unknown>;
    } catch {
      return;
    }

    switch (eventName) {
      case "generation_started":
        callbacks.onGenerationStarted?.(
          parsed as unknown as {
            requestedModel: string;
            selectedModel: string;
            provider: string;
            routingStrategy?: string;
            taskCategory?: string;
          }
        );
        break;
      case "research_created":
        if (typeof parsed?.researchId === "string") {
          callbacks.onResearchCreated?.(parsed as { researchId: string });
        }
        break;
      case "reasoning_status":
        callbacks.onReasoningStatus?.(String(parsed.message ?? ""));
        break;
      case "tool_call":
        callbacks.onToolCall?.(
          parsed as unknown as { id: string; name: string; arguments: Record<string, unknown> }
        );
        break;
      case "tool_result":
        callbacks.onToolResult?.(
          parsed as unknown as { id: string; name: string; output: unknown }
        );
        break;
      case "usage":
        callbacks.onUsage?.(
          parsed as unknown as {
            requestedModel: string;
            actualModel: string;
            provider: string;
            inputTokens: number;
            outputTokens: number;
            totalTokens: number;
            actualCostUsd?: number | null;
            estimatedCostUsd?: number | null;
            durationMs: number;
          }
        );
        break;
      case "context_warning":
        callbacks.onContextWarning?.(parsed as unknown as { reasons: string[] });
        break;
      case "model_fallback":
        callbacks.onModelFallback?.(
          parsed as unknown as {
            fromModel: string;
            toModel: string;
            provider: string;
            reason?: string;
          }
        );
        break;
      case "status":
        callbacks.onStatus(String(parsed.message ?? ""));
        break;
      case "step":
        callbacks.onStep(parsed as unknown as AgentStepEvent);
        break;
      case "query_started":
        callbacks.onStatus(`Searching: "${String(parsed.query ?? "")}"`);
        break;
      case "source_crawling":
        callbacks.onStatus(`Reading source: ${String(parsed.domain ?? "")}`);
        break;
      case "evidence_extracted":
        callbacks.onStatus(`Extracted ${Number(parsed.totalEvidence ?? 0)} verified quote(s)...`);
        break;
      case "verification_completed":
        callbacks.onStatus(
          `Verified ${Number(parsed.claimsSupported ?? 0)}/${Number(parsed.claimsTotal ?? 0)} claim(s)...`
        );
        break;
      case "research_partial":
        if (parsed?.result) {
          callbacks.onResult(parsed.result as ResearchResult);
        }
        break;
      case "task_updated":
        callbacks.onTaskUpdated?.(parsed);
        break;
      case "research_paused":
        callbacks.onResearchPaused?.(
          parsed as unknown as { researchId: string; pausedFromState?: string }
        );
        callbacks.onStatus("Research paused cleanly at checkpoint.");
        break;
      case "research_cancelled":
        callbacks.onStatus("Research cancelled.");
        break;
      case "token":
        callbacks.onToken(String(parsed.text ?? ""));
        break;
      case "result":
        callbacks.onResult(parsed as unknown as ResearchResult);
        break;
      case "error":
        callbacks.onError(String(parsed.message ?? "Unknown error"));
        break;
      case "workflow_mode":
        callbacks.onWorkflowMode(
          parsed as unknown as { mode: WorkflowMode; autoSwitched?: boolean; reason?: string }
        );
        break;
      case "done":
        callbacks.onDone();
        break;
    }
  };

  const processLine = (rawLine: string) => {
    const line = rawLine.replace(/\r$/, "");
    if (!line) {
      dispatchEvent();
      return;
    }
    if (line.startsWith(":")) {
      return;
    }
    if (line.startsWith("id:")) {
      const seq = Number.parseInt(line.slice(3).trim(), 10);
      if (Number.isFinite(seq) && seq > 0) {
        currentId = seq;
      }
    } else if (line.startsWith("event:")) {
      currentEvent = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trimStart());
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const rawLine of lines) {
        processLine(rawLine);
      }
    }
    buffer += decoder.decode();
    if (buffer) {
      for (const rawLine of buffer.split("\n")) {
        processLine(rawLine);
      }
    }
    dispatchEvent();
  } finally {
    reader.releaseLock();
  }
}
