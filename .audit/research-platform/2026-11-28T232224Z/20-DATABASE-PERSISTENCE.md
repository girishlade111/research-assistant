# 20 — Database & Persistence

## Engine

| Property | Value |
| --- | --- |
| Driver | `node:sqlite` (Node core, experimental) |
| File | `RESEARCH_DATABASE_PATH`, default `data/resagent.db` |
| Journal | WAL (+ `-wal`, `-shm` sidecars) |
| Access | single `ResearchRepository` class, 878 lines |
| Transactions | used for multi-table writes (run creation, claim/evidence batches) |
| Migrations | **none** — `CREATE TABLE IF NOT EXISTS` only |

`VERIFIED_STATIC`.

## Schema (18 tables)

| Table | Purpose | Key relations |
| --- | --- | --- |
| `research_runs` | run lifecycle, state, session, mode, query | root |
| `research_plans` | plan per run | → run |
| `research_questions` | sub-questions | → plan |
| `search_queries` | issued queries | → run |
| `search_results` | discovered URLs + scores | → query |
| `sources` | selected sources + credibility | → run |
| `crawled_documents` | normalized text, status | → source |
| `evidence` | verbatim quotes + locators | → document |
| `claims` | atomic assertions | → run |
| `claim_evidence` | M:N support links | claim ↔ evidence |
| `verification_results` | per-claim layer outcomes | → claim |
| `contradictions` | conflicting claim pairs | → run |
| `research_events` | SSE event log with `seq` | → run |
| `research_checkpoints` | serialized state snapshots | → run |
| `research_reports` | final markdown + verdict | → run |
| `budget_usage` | per-run counters | → run |
| `daily_usage` | per-day caps | global |

Indexes present on `research_runs(session_id, created_at DESC)`, `research_runs(state)`, `crawled_documents(research_id)`, `evidence(research_id)`, `claims(research_id)`.

`VERIFIED_STATIC`.

## Design quality

**Good**:

- Normalized enough to audit; denormalized enough to avoid N+1 on the hot path.
- Events and checkpoints are separate tables — replay and resume have different access patterns.
- `daily_usage` is a global table, correctly modeling a process-wide cap.
- WAL is the right journal mode for a read-heavy UI plus a writing worker.
- Foreign keys and cascade behavior are declared (verify per table when changing schema).

**Weak**:

- **No migration path.** See BUG-005. This is the single biggest persistence risk.
- **No schema version pragma.** Cannot detect a DB created by an older build.
- **JSON blobs in columns** for plan/checkpoint payloads are opaque to SQL analysis.
- **No vacuum/optimize schedule.** WAL grows; long-lived installs will bloat.
- **Retention deletes without archive** (BUG-020).
- **Single writer.** SQLite serializes writes; the worker plus API writes can contend under load. `INFERRED`.

## Concurrency and leases

`run/worker.ts` acquires a lease on a run before processing. Lease ownership is fenced: a worker that loses the lease throws `worker_failure` rather than writing stale state. `VERIFIED_STATIC`.

This is correct for a single process and **insufficient for multiple processes on a shared file** — SQLite locking plus lease fencing would mostly work, but network filesystems and multi-host access are unsafe. The architecture assumes one host.

## Daily caps

`daily_usage` enforces:

- `RESEARCH_DAILY_LLM_CALL_CAP`
- `RESEARCH_DAILY_CRAWL_CAP`

Checked before billable actions, incremented after. `VERIFIED_STATIC`.

**Gap**: counters are not atomic across concurrent runs unless the increment is inside a transaction. `INFERRED` risk of slight overrun under parallel runs. Verify the increment path before relying on exact caps.

## Retention

`RESEARCH_RETENTION_DAYS` triggers deletion of old runs and children. `VERIFIED_STATIC`. No export, no archive.

## Backup / recovery

| Concern | Status |
| --- | --- |
| Backup procedure documented | No |
| WAL checkpoint on shutdown | Not explicit |
| Corruption detection | `checkHealth()` does a basic query |
| Point-in-time recovery | No |
| Restore procedure | No |

The DB is the entire product state. There is no backup story. For a workstation tool that is tolerable; for anything else it is disqualifying.

## Test coverage

`tests/worker-and-sse.test.ts` and `tests/verification-and-worker.test.ts` exercise persistence against a temp DB. `VERIFIED_RUNTIME`. No migration test (none exist), no retention test, no concurrent-write test.

## Recommendations

1. Add `PRAGMA user_version` + ordered migrations, run at boot, fail closed.
2. Add a `VACUUM`/`wal_checkpoint` maintenance task.
3. Make daily-cap increments transactional and add a test with parallel runs.
4. Document backup/restore; ship a `scripts/backup.mjs`.
5. Archive-before-delete for retention.
6. When multi-instance is required, move to Postgres — do not share the SQLite file.
