import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SqliteResearchRepository } from "@/lib/engine/run/store";
import {
  enqueueResearchJob,
  initiateGracefulShutdown,
  isServerShuttingDown,
  launchWorkerExecution,
  recoverStaleJobsOnStartup,
  registerGracefulShutdownHandlers,
  resetShutdownStateForTest,
} from "@/lib/engine/run/worker";
import { parsePdfBufferSafely } from "@/lib/engine/fetch/pdf-extractor";
import { SHUTDOWN_ABORT_REASON, isRunCancelled } from "@/lib/engine/run/cancellation";

function buildMultiPagePdf(pagesCount: number, fillerSentence: string): Uint8Array {
  const objects: string[] = [];
  const kidsRefs: string[] = [];
  let nextId = 4;

  const fontId = 3;
  const pageContents: Array<{ pageId: number; contentId: number; text: string }> = [];
  for (let i = 1; i <= pagesCount; i++) {
    const pageId = nextId++;
    const contentId = nextId++;
    kidsRefs.push(`${pageId} 0 R`);
    pageContents.push({
      pageId,
      contentId,
      text: `Page ${i}: ${fillerSentence}`,
    });
  }

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRefs.join(" ")} ] /Count ${pagesCount} >>\nendobj\n`);
  objects.push(`${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  for (const p of pageContents) {
    const stream = `BT /F1 12 Tf 72 720 Td (${p.text.replace(/[()\\]/g, "")}) Tj ET`;
    objects.push(
      `${p.pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${p.contentId} 0 R >>\nendobj\n`
    );
    objects.push(
      `${p.contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(pdf, "utf8"));
}

describe("Phase 0.5: Graceful Shutdown, Idempotency Recovery & PDF Worker Isolation", () => {
  beforeEach(() => {
    resetShutdownStateForTest();
  });

  afterEach(() => {
    resetShutdownStateForTest();
  });

  it("registers signal handlers idempotently without duplicating listeners", () => {
    const beforeTerm = process.listenerCount("SIGTERM");
    const first = registerGracefulShutdownHandlers();
    const afterFirst = process.listenerCount("SIGTERM");
    const second = registerGracefulShutdownHandlers();
    const afterSecond = process.listenerCount("SIGTERM");

    if (first) {
      expect(afterFirst).toBe(beforeTerm + 1);
    }
    expect(second).toBe(false);
    expect(afterSecond).toBe(afterFirst);
  });

  it("distinguishes server shutdown abort from user cancellation and blocks new jobs cleanly", async () => {
    const repo = new SqliteResearchRepository(":memory:");
    const controller = new AbortController();
    const now = new Date().toISOString();

    repo.createRun({
      id: "res_shutdown_1",
      sessionId: "sess_1",
      query: "graceful shutdown test",
      workflowMode: "research",
      mode: "deep",
      selectedModel: "auto",
      webSearchEnabled: true,
      state: "SEARCHING",
      cancelRequested: false,
      createdAt: now,
      updatedAt: now,
    });

    controller.abort(SHUTDOWN_ABORT_REASON);
    expect(isRunCancelled(repo, "res_shutdown_1", controller.signal)).toBe(false);

    const report = await initiateGracefulShutdown("SIGTERM", {
      timeoutMs: 500,
      repository: repo,
    });

    expect(report.signal).toBe("SIGTERM");
    expect(report.drainedCleanly).toBe(true);
    expect(report.repositoryClosed).toBe(true);
    expect(isServerShuttingDown()).toBe(true);

    expect(() =>
      enqueueResearchJob({
        sessionId: "sess_1",
        query: "rejected during shutdown",
        workflowMode: "research",
        mode: "deep",
        selectedModel: "auto",
        webSearchEnabled: true,
        files: [],
        apiKeys: {},
      })
    ).toThrow(/shutting down/i);
  });

  it("handles reused idempotency keys without UNIQUE constraint crashes when prior run is terminal or stale", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-idem-"));
    const dbPath = path.join(tmpDir, "idem.db");
    const repo = new SqliteResearchRepository(dbPath);
    const now = new Date().toISOString();

    try {
      repo.createRun({
        id: "res_failed_idem",
        sessionId: "sess_idem",
        idempotencyKey: "key-failed-1",
        query: "prior failed query",
        workflowMode: "research",
        mode: "deep",
        selectedModel: "auto",
        webSearchEnabled: true,
        state: "FAILED",
        cancelRequested: false,
        createdAt: now,
        updatedAt: now,
      });

      expect(() =>
        enqueueResearchJob({
          sessionId: "sess_idem",
          idempotencyKey: "key-failed-1",
          query: "retry same key",
          workflowMode: "research",
          mode: "deep",
          selectedModel: "auto",
          webSearchEnabled: true,
          files: [],
          apiKeys: {},
          repository: repo,
        })
      ).toThrow(/ended as FAILED/i);

      // Interrupt non-terminal run under expired lease, then verify startup recovery + clean DB shutdown
      repo.createRun({
        id: "res_stale_idem",
        sessionId: "sess_idem",
        idempotencyKey: "key-stale-1",
        query: "explain tcp congestion control",
        workflowMode: "research",
        mode: "corpus",
        selectedModel: "auto",
        webSearchEnabled: false,
        state: "PLANNING",
        cancelRequested: false,
        workerId: "dead-worker",
        leaseExpiresAt: new Date(Date.now() - 60_000).toISOString(),
        createdAt: now,
        updatedAt: now,
      });

      const status = recoverStaleJobsOnStartup({}, repo);
      expect(status.ok).toBe(true);
      expect(status.resumed).toBe(1);

      const shutdown = await initiateGracefulShutdown("SIGINT", {
        timeoutMs: 2500,
        repository: repo,
      });
      expect(shutdown.repositoryClosed).toBe(true);
    } finally {
      try {
        repo.close();
      } catch {
        // already closed by initiateGracefulShutdown
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("extracts multi-page PDF inside isolated Node worker thread and terminates on tight timeout", async () => {
    const pdfBytes = buildMultiPagePdf(
      3,
      "HTTP Cache-Control directives and conditional ETags control intermediary revalidation cleanly across servers."
    );

    const parsed = await parsePdfBufferSafely({
      buffer: pdfBytes,
      sourceId: "src_worker_pdf",
      requestedUrl: "https://example.org/spec.pdf",
      finalUrl: "https://example.org/spec.pdf",
      title: "HTTP Caching Spec",
    });

    expect(parsed.isolatedWorker).toBe(true);
    expect(parsed.document.status).toBe("success");
    expect(parsed.totalPages).toBe(3);
    expect(parsed.extractedPages).toBe(3);
    expect(parsed.document.text).toContain("Cache-Control");

    const timedOut = await parsePdfBufferSafely({
      buffer: pdfBytes,
      sourceId: "src_worker_timeout",
      requestedUrl: "https://example.org/slow.pdf",
      finalUrl: "https://example.org/slow.pdf",
      title: "Slow PDF",
      timeoutMs: 1,
    });

    expect(timedOut.isolatedWorker).toBe(true);
    expect(timedOut.document.status).toBe("failed");
    expect(timedOut.document.warnings[0]).toMatch(/timed out/i);

    expect(typeof launchWorkerExecution).toBe("function");
  });
});
