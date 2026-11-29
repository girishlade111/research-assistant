# 15. Research Cancellation and Recovery

- **Cooperative Cancellation (`lib/engine/run/cancellation.ts`, `orchestrator.ts`)**: `triggerCooperativeCancellation` sets DB `cancel_requested = 1` and aborts the active `AbortController`; verified stopping mid-run in `tests/worker-and-sse.test.ts`.
- **Idempotency Fall-Through Fix (`NEW-002`, `lib/engine/run/worker.ts`)**: Previously, reusing an `idempotencyKey` after an exited/non-cached DB run fell through to `repo.createRun()`, risking `SQLITE_CONSTRAINT_UNIQUE`. Now terminal `FAILED`/`CANCELLED` keys return HTTP `409 Conflict` cleanly and non-terminal interrupted keys resume via `resumeResearchJob`.
- **Restart Recovery & SSE Replay**: `recoverStaleJobsOnStartup` caps retries at `MAX_STARTUP_RECOVERY_ATTEMPTS = 2`, marks corrupt checkpoints `FAILED`, preserves active leases, and `events.ts` + `sse-client.ts` replay missed events on `Last-Event-ID`.
- **UI Recovery (`BUG-037`)**: Selecting an interrupted non-terminal run in `app/page.tsx` displays a functional **Resume research** button wired to `POST /api/research/:id/resume` and `/api/research/:id/stream`.
