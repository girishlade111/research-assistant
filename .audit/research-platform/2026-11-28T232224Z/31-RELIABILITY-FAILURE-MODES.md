# 31 — Reliability & Failure Modes

## Failure inventory

Every failure path below was read in source. Runtime confirmation exists only where a test covers it.

| # | Failure | Detected by | Behavior | User-visible | Label |
| --- | --- | --- | --- | --- | --- |
| F1 | No provider keys | API pre-check | `503` before run creation | clear error | VERIFIED_STATIC |
| F2 | Provider 5xx/timeout | error mapping | retry ×2, then next model | run continues | VERIFIED_STATIC |
| F3 | Provider 429/402 | error mapping | rotate free model | run continues | VERIFIED_STATIC |
| F4 | All models exhausted | chain empty | stage fails → `PARTIAL`/`FAILED` | partial reason | VERIFIED_STATIC |
| F5 | SearXNG down | health + error | academic-only degraded search | `PARTIAL` reason | VERIFIED_STATIC |
| F6 | Crawl4AI down | error | all crawls fail → no evidence → `FAILED` | clear | VERIFIED_STATIC |
| F7 | robots.txt deny | gate | source skipped, `source_failed` event | visible in sources | VERIFIED_STATIC |
| F8 | SSRF attempt | gate | rejected pre-request | `source_failed` | VERIFIED_RUNTIME (test) |
| F9 | PDF > 40 pages | extractor cap | silent truncation | **not disclosed** | VERIFIED_STATIC |
| F10 | Process crash mid-run | lease expiry | startup recovery re-queues | resumes | VERIFIED_STATIC |
| F11 | Startup recovery throws | **nothing** | **silent**; run stuck forever | **none** | VERIFIED_STATIC (BUG-001) |
| F12 | DB locked | SQLite error | run fails | generic error | INFERRED |
| F13 | SSE client drop | socket close | events persist, replay on reconnect | resumes | VERIFIED_RUNTIME (test) |
| F14 | Cancel request | flag + abort | cooperative stop at next checkpoint | `CANCELLED` | VERIFIED_STATIC |
| F15 | Budget exhausted | tracker | jump to synthesis, then `PARTIAL` | partial reason | VERIFIED_STATIC |
| F16 | Zero questions planned | plan validation | synthesis with no evidence → `FAILED` | clear | INFERRED |
| F17 | Model returns invalid JSON | Zod parse | deterministic fallback | none | VERIFIED_STATIC |
| F18 | Attachment parse fails | parser throw | typed error, request rejected | clear | VERIFIED_STATIC |
| F19 | OCR returns empty | — | file accepted, no text | **not disclosed** | INFERRED |
| F20 | Event write fails mid-emit | — | possible replay gap | **none** | INFERRED |
| F21 | Worker unhandled rejection | process | process dies | outage | INFERRED |
| F22 | Retention deletes old run | timer | gone, no archive | data loss | VERIFIED_STATIC (BUG-020) |

## The three failures that matter most

### F11 — silent startup recovery failure (BUG-001)

The only failure mode where the system is **actively lying about its health**. `instrumentation.ts` catches all errors with an empty block. If recovery fails, every interrupted run stays non-terminal forever and `/api/health` reports healthy.

Severity is HIGH because it converts a recoverable state into permanent corruption with no signal. This is the first thing to fix.

### F20 — event write vs emit ordering

If an event is emitted to the live SSE stream but its persistence fails, a reconnecting client with `Last-Event-ID` never receives it. There is no gap detection. `INFERRED` — the code persists events but there is no explicit transaction guaranteeing persist-before-emit for every path.

If confirmed, fix: persist first, then emit; on persist failure, emit an error event and fail the run rather than continue with a hole in the log.

### F22 — retention without archive (BUG-020)

Research artifacts are deleted on a timer with no export. For a tool whose value is the audit trail, silent expiry is a data-loss path. Make retention opt-in or archive-before-delete.

## Degradation ladder

The system degrades in a sensible order:

```
full quality
  → fewer models (rotation)
  → academic-only search (no SearXNG)
  → fewer sources (crawl failures)
  → deterministic report (no synthesis model)
  → PARTIAL with reason
  → FAILED with reason
```

`VERIFIED_STATIC`. Every step below "full quality" is reported, not hidden — with the two exceptions F9 and F19.

## Idempotency and duplicate work

| Concern | Status |
| --- | --- |
| Duplicate run creation | `idempotencyKey` supported |
| Duplicate terminal write | lease fencing prevents |
| Duplicate model call on resume | **possible** — stage re-executes |
| Duplicate crawl on resume | **possible** — same as above |
| Duplicate SSE events on replay | prevented by `seq` cursor |

`VERIFIED_STATIC` / `INFERRED`. Resume re-execution is the main cost-correctness gap.

## Blast radius

| Component failure | Blast radius |
| --- | --- |
| Provider | one run degrades |
| SearXNG | all runs lose general web search |
| Crawl4AI | all runs lose crawling |
| SQLite | **everything** — no runs, no history, no reports |
| Process | all in-flight runs, recovered on restart |
| Startup recovery | silent permanent stall of interrupted runs |

`VERIFIED_STATIC`. SQLite is a single point of failure with no backup story (20).

## Missing reliability controls

1. No `SIGTERM` handler — in-flight runs are killed, not checkpointed.
2. No circuit breaker per provider — a dead provider is retried per call.
3. No gap detection on the event log.
4. No backup/restore.
5. No readiness vs liveness split (one `/api/health`).
6. No retry budget per stage distinct from provider retry.
7. No alerting on repeated `FAILED` runs.

## Recommendations, ordered by risk reduction

1. Fix BUG-001 — log, surface, and fail-loud on recovery error.
2. Make event persist-before-emit explicit; add gap detection on replay.
3. Add `SIGTERM` graceful shutdown: stop accepting, checkpoint, exit.
4. Archive-before-delete for retention.
5. Add provider circuit breaker (open after N consecutive failures, half-open probe).
6. Split `/api/health` into `/api/health/live` (process) and `/api/health/ready` (dependencies).
7. Disclose PDF truncation and empty-OCR outcomes in the UI.
8. Add a backup script and a documented restore drill.
