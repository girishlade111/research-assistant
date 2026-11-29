# 26 — Jobs, Worker & Resilience

## Worker model

`lib/engine/run/worker.ts` (249 lines). A single long-lived in-process worker, started from the Next.js server runtime.

| Property | Implementation |
| --- | --- |
| Trigger | run enqueued by `POST /api/research` |
| Claim | lease acquired on the run row before processing |
| Fencing | losing the lease throws `worker_failure` instead of writing stale state |
| Concurrency | `RESEARCH_MAX_CONCURRENT_RUNS` |
| Cancellation | persisted flag + `AbortController` |
| Resume | reload latest checkpoint, re-enter recorded state |
| Startup recovery | `recoverStaleJobsOnStartup` from `instrumentation.ts` |
| Active registry | in-memory count exposed to `/api/health` |

`VERIFIED_STATIC`.

## Why leases matter

Without a lease, two workers (or a worker plus a restarted worker) can process the same run and interleave writes. The lease plus fencing turns that into a detectable error rather than silent corruption. This is the correct pattern for a DB-backed queue on SQLite.

`VERIFIED_STATIC`.

## Checkpoints

`run/checkpoints.ts` (59 lines). Serialized state written at each stage boundary. Resume loads the newest and continues. Covered by tests.

`VERIFIED_STATIC`.

## Cancellation semantics

| Layer | Mechanism |
| --- | --- |
| API | `POST /[id]/cancel` sets flag, aborts controller |
| Orchestrator | checks `signal.aborted` in long stages |
| Worker | releases lease, marks `CANCELLED` |
| Client | observes state event |

Guarantee is **cooperative**: cancellation is observed at the next checkpoint, not mid-HTTP-request. A crawl already in flight may complete before the run stops. This is honest and should be documented as such.

`VERIFIED_STATIC`.

## Startup recovery

```
instrumentation.register()
  → if NEXT_RUNTIME !== nodejs → return
  → if NEXT_PHASE === phase-production-build → return
  → once-guard on globalThis
  → recoverStaleJobsOnStartup(apiKeys)
  → catch {}   ← swallows all errors
```

`VERIFIED_STATIC`.

**Defect**: the empty catch (BUG-001) means a failed recovery is invisible. Runs interrupted by a crash stay non-terminal and the health endpoint still reports healthy.

## Failure matrix

| Failure | Detection | Recovery |
| --- | --- | --- |
| Process crash mid-run | lease expiry | startup recovery re-queues |
| Provider 5xx | error mapping | retry, then fallback model |
| Provider 429/402 | error mapping | rotate free model, then paid if allowed |
| Crawl timeout | per-attempt timeout | mark source failed, continue |
| DB locked | SQLite error | retry (verify) / fail run |
| SSE client drop | socket close | events persist; replay on reconnect |
| Cancel request | flag + abort | cooperative stop |
| Startup recovery throws | **none** | **none** — silent |
| Worker unhandled rejection | process | process restart required |

`VERIFIED_STATIC` / `INFERRED`.

## Durability guarantees

| Guarantee | Status |
| --- | --- |
| A run survives a restart | Yes, if recovery succeeds |
| A run resumes at the exact stage | Yes, checkpoint-based |
| No duplicate terminal writes | Yes, lease fencing |
| Events replayable without gaps | Yes, persisted `seq` |
| Exactly-once model calls | **No** — a resumed stage may re-call a model |

The last row matters for cost. Resume re-executes the interrupted stage, so a run that crashes after a model call but before its checkpoint pays twice. `INFERRED` from checkpoint placement.

## Scaling constraints

1. Single process. No external queue.
2. SQLite single-writer.
3. In-memory active-job registry and cancellation map.
4. No worker autoscaling.

`VERIFIED_STATIC`.

**Implication**: horizontal scaling requires replacing the queue and DB first. The worker code is small enough that this is a contained change.

## Test coverage

`tests/worker-and-sse.test.ts` (4) and `tests/verification-and-worker.test.ts` (7) cover lease/checkpoint/replay paths. `VERIFIED_RUNTIME`.

**Gaps**: no crash-restart integration test, no concurrent-worker fencing test, no recovery-failure test (which would have caught BUG-001).

## Recommendations

1. Log and surface startup-recovery failures; add a health field.
2. Make checkpoint placement idempotent per model call, or record call ids to avoid double billing on resume.
3. Add a crash-restart integration test using a temp DB.
4. Add `SIGTERM` handling: stop accepting runs, finish or checkpoint the current one.
5. Move to Postgres + a real queue before running more than one instance.
