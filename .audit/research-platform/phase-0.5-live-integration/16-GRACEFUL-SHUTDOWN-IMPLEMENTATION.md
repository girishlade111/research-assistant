# 16. Graceful Shutdown Implementation (`BUG-021`)

- **Files**: `lib/engine/run/worker.ts`, `lib/engine/run/cancellation.ts`, `lib/engine/orchestrator.ts`, `instrumentation.ts`
- **How It Works**:
  1. `registerGracefulShutdownHandlers()` registers `SIGTERM`/`SIGINT` once via `globalThis.__resagent_shutdown_handlers__` (safe across Next.js dev reloads).
  2. On signal, `initiateGracefulShutdown(signal, { timeoutMs: 8000 })` marks `isServerShuttingDown() = true`, causing `enqueueResearchJob` and `resumeResearchJob` to fail closed with `503`.
  3. Active run `AbortController`s abort with sentinel reason `SHUTDOWN_ABORT_REASON`, which `isRunCancelled` and `orchestrator.ts` distinguish from user cancellation: instead of transitioning to `CANCELLED` or `FAILED`, `orchestrator.ts` saves the current checkpoint and leaves the run in its recoverable non-terminal state.
  4. Active worker promises are awaited up to `timeoutMs`; only after settlement/timeout are leases cleared cleanly and SQLite `repo.close()` invoked without premature `process.exit()`.
- **Verification**: Verified in `tests/shutdown-and-isolation.test.ts` (`PASS_MOCKED`). Next.js internal server socket teardown remains managed by the Next.js runtime process.
