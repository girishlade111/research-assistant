import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { buildUnifiedChatContext, estimateTokensConservative } from "@/lib/engine/context-builder";
import { parsePdfBufferSafely } from "@/lib/engine/fetch/pdf-extractor";
import { readSSEStream } from "@/lib/engine/sse-client";
import { getResearchEventHub } from "@/lib/engine/run/events";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { GET as getStream } from "@/app/api/research/[id]/stream/route";
import type { ResearchRunRecord } from "@/lib/engine/types";

describe("Phase 0I & 0J: Context Budget, PDF Truncation Disclosure & SSE Streaming", () => {
  let repo: SqliteResearchRepository;

  beforeEach(() => {
    repo = new SqliteResearchRepository(":memory:");
    setResearchRepositoryForTest(repo);
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
  });

  it("fits small and multiple attachments cleanly within model context budget", () => {
    const res = buildUnifiedChatContext({
      searchResults: [],
      files: [
        { fileName: "notes.txt", fileType: "text/plain", content: "Alpha metric is 10 ms." },
        { fileName: "spec.md", fileType: "text/markdown", content: "Beta metric is 20 ms." },
      ],
      query: "Compare metrics",
      modelId: "meta-llama/llama-3.3-70b-instruct:free",
    });

    expect(res.sourceCount).toBe(2);
    expect(res.budgetReport.truncated).toBe(false);
    expect(res.budgetReport.modelContextWindow).toBe(131072);
    expect(res.budgetReport.omittedChars).toBe(0);
  });

  it("discloses oversized attachments, long conversation omissions, and source competition", () => {
    const bigText = ("Performance benchmark telemetry line with detailed measurements. ".repeat(120) + "\n").repeat(20);
    const longHistory = Array.from({ length: 18 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `Turn ${i}: ` + "Historical context message with technical details. ".repeat(35),
    }));

    const res = buildUnifiedChatContext({
      searchResults: [
        {
          title: "Web Spec",
          url: "https://example.org/spec",
          snippet: "Official spec snippet " + "details ".repeat(200),
          domain: "example.org",
          relevanceScore: 0.9,
        },
      ],
      files: [
        { fileName: "huge-log.txt", fileType: "text/plain", content: bigText },
      ],
      conversationHistory: longHistory,
      query: "Summarize key benchmark",
      tokenLimitOverride: 4096,
      reservedOutputTokens: 1024,
    });

    expect(res.budgetReport.truncated).toBe(true);
    expect(res.budgetReport.omittedChars).toBeGreaterThan(0);
    expect(res.budgetReport.conversationTurnsOmitted).toBeGreaterThan(0);
    expect(res.budgetReport.attachments[0].truncated).toBe(true);
    expect(res.budgetReport.truncationReasons.length).toBeGreaterThanOrEqual(2);
  });

  it("estimates multilingual non-ASCII text conservatively and rejects invalid context config", () => {
    const asciiTokens = estimateTokensConservative("hello world test");
    const devanagariTokens = estimateTokensConservative("मराठी चाचणी मजकूर");
    expect(devanagariTokens).toBeGreaterThan(asciiTokens);

    expect(() =>
      buildUnifiedChatContext({
        searchResults: [],
        files: [],
        query: "test",
        tokenLimitOverride: 100,
      })
    ).toThrow(/Invalid model context window/i);
  });

  it("discloses PDF page truncation clearly when exceeding 40 pages", async () => {
    const pdfLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
    // Build a valid minimal 1-page PDF buffer first, or spy on getDocument for 55-page PDF metadata
    const fakePages = 55;
    const spy = vi.spyOn(pdfLib, "getDocument").mockReturnValue({
      promise: Promise.resolve({
        numPages: fakePages,
        getMetadata: async () => ({ info: { Title: "Long Spec" } }),
        getPage: async (n: number) => ({
          getTextContent: async () => ({
            items: [{ str: `Page ${n} authoritative specification details and benchmark data.` }],
          }),
        }),
        destroy: async () => {},
      }),
      destroy: async () => {},
    } as unknown as ReturnType<typeof pdfLib.getDocument>);

    try {
      const res = await parsePdfBufferSafely({
        buffer: Buffer.from("%PDF-1.4\n%mock\n"),
        sourceId: "src-pdf",
        requestedUrl: "https://example.org/long.pdf",
        finalUrl: "https://example.org/long.pdf",
        title: "Long Spec",
      });
      expect(res.truncated).toBe(true);
      expect(res.totalPages).toBe(55);
      expect(res.extractedPages).toBe(40);
      expect(res.omittedPages).toBe(15);
      expect(res.document.warnings[0]).toContain("pages 1-40 of 55");
      expect(res.document.warnings[0]).toContain("pages 41-55");
    } finally {
      spy.mockRestore();
    }
  });

  it("parses chunked SSE streams, multi-event chunks, partial boundaries, and deduplicates seq IDs", async () => {
    const encoder = new TextEncoder();
    const chunks = [
      "id: 1\nevent: status\ndata: {\"message\":\"Plan",
      "ning\"}\n\nid: 1\nevent: status\ndata: {\"message\":\"Duplicate\"}\n\nid: 2\nevent: token\ndata: {\"text\":\"Hel\"}\n\nevent: token\ndata: {\"text\":\"lo\"}\n\nid: 3\nevent: done\ndata: {}\n\n",
    ];

    const res = new Response(
      new ReadableStream({
        start(controller) {
          for (const c of chunks) controller.enqueue(encoder.encode(c));
          controller.close();
        },
      })
    );

    const statuses: string[] = [];
    let text = "";
    let doneCount = 0;

    await readSSEStream(res, {
      onStatus: (m) => statuses.push(m),
      onStep: () => {},
      onToken: (t) => {
        text += t;
      },
      onResult: () => {},
      onError: () => {},
      onDone: () => {
        doneCount += 1;
      },
      onWorkflowMode: () => {},
    });

    expect(statuses).toEqual(["Planning"]);
    expect(text).toBe("Hello");
    expect(doneCount).toBe(1);
  });

  it("enforces persist-before-emit and notifies subscribers if DB persistence fails", () => {
    const now = new Date().toISOString();
    repo.createRun({
      id: "res_evt_1",
      sessionId: "sess_1",
      query: "Event test",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "QUEUED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    });

    const hub = getResearchEventHub();
    const received: Array<{ type: string; seq: number }> = [];
    const unsub = hub.subscribe("res_evt_1", (env) => {
      received.push({ type: env.type, seq: env.seq });
    });

    const env1 = hub.publish(repo, "res_evt_1", "status", { message: "Step 1" });
    expect(env1.seq).toBe(1);
    expect(repo.listEventsAfter("res_evt_1", 0)).toHaveLength(1);
    expect(received).toEqual([{ type: "status", seq: 1 }]);

    const spy = vi.spyOn(repo, "appendEvent").mockImplementation(() => {
      throw new Error("DISK_FULL");
    });

    expect(() => hub.publish(repo, "res_evt_1", "plan", { objective: "Fail" })).toThrow(
      /Failed to persist/i
    );
    expect(received.some((e) => e.type === "error")).toBe(true);
    spy.mockRestore();
    unsub();
  });

  it("replays missed events on Last-Event-ID reconnect and delivers terminal state cleanly", async () => {
    const now = new Date().toISOString();
    const run: ResearchRunRecord = {
      id: "res_replay_1",
      sessionId: "op_test",
      query: "Replay query",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "COMPLETED",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
      completedAt: now,
    };
    repo.createRun(run);
    repo.appendEvent("res_replay_1", "status", { message: "First" });
    repo.appendEvent("res_replay_1", "status", { message: "Second" });
    repo.appendEvent("res_replay_1", "done", { researchId: "res_replay_1", status: "COMPLETED" });

    const prevSecret = process.env.RESEARCH_ACCESS_SECRET;
    process.env.RESEARCH_ACCESS_SECRET = "replay-test-secret";
    // Compute matching op_ session ID for Bearer secret
    const crypto = await import("node:crypto");
    const opSession = `op_${crypto.createHash("sha256").update("replay-test-secret").digest("hex").slice(0, 16)}`;
    repo.createRun({
      ...run,
      id: "res_replay_2",
      sessionId: opSession,
    });
    repo.appendEvent("res_replay_2", "status", { message: "Old" });
    repo.appendEvent("res_replay_2", "status", { message: "Missed" });
    repo.appendEvent("res_replay_2", "done", { researchId: "res_replay_2", status: "COMPLETED" });

    try {
      const res = await getStream(
        new Request("http://localhost:3000/api/research/res_replay_2/stream", {
          headers: {
            Authorization: "Bearer replay-test-secret",
            "Last-Event-ID": "1",
          },
        }),
        { params: Promise.resolve({ id: "res_replay_2" }) }
      );
      expect(res.status).toBe(200);
      const body = await res.text();
      expect(body).not.toContain("Old");
      expect(body).toContain("Missed");
      expect(body).toContain("event: done");
    } finally {
      if (prevSecret !== undefined) process.env.RESEARCH_ACCESS_SECRET = prevSecret;
      else delete process.env.RESEARCH_ACCESS_SECRET;
    }
  });
});
