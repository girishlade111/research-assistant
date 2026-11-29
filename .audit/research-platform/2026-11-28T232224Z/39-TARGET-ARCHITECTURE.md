# 39 — Target Architecture

## Principle

The current architecture is **correct for its scope**. The target architecture is not a rewrite — it is the same design with the durability, security, and observability gaps closed, and an explicit boundary where multi-instance begins.

Do not redesign what works. The state machine, the verification layers, and the SSRF gate are the strongest parts of the system and should survive unchanged.

## Current vs target

| Concern | Now | Target (single-host) | Target (multi-instance) |
| --- | --- | --- | --- |
| Compute | one Next.js process | same | API + N workers, separate |
| Storage | SQLite file | SQLite + migrations + backup | Postgres |
| Queue | DB lease in-process | same, cleaner | Postgres `SKIP LOCKED` or Redis |
| Auth | shared secret | middleware + identity provider | OIDC + per-user records |
| Rate limit | in-memory | SQLite-backed | Redis |
| Cancellation | in-process map | durable flag polled | durable flag polled |
| Events | SQLite + SSE | same | same + fan-out |
| Metrics | none | derived + Prometheus | Prometheus + traces |
| Files | unsandboxed parsers | worker thread sandbox | separate parse service |
| Search/crawl | self-hosted sidecars | same | same, scaled |

## Target architecture — single host (recommended)

```
                    ┌─────────────────────────────────────┐
   browser ──SSE──▶ │  Next.js (API + UI)                 │
                    │  ├ middleware.ts  (default-deny)    │
                    │  ├ nonce CSP                        │
                    │  ├ rate limit (SQLite-backed)       │
                    │  └ route handlers                   │
                    └──────────────┬──────────────────────┘
                                   │ shared SQLite (WAL)
                    ┌──────────────▼──────────────────────┐
                    │  worker (same process today)         │
                    │  orchestrator: 16-state FSM          │
                    │  ├ migrations at boot                │
                    │  ├ lease + fencing                   │
                    │  ├ checkpoint per stage              │
                    │  └ durable cancel flag               │
                    └──────┬───────────────┬──────────────┘
                           │               │
                    ┌──────▼─────┐  ┌──────▼──────┐
                    │ SearXNG    │  │ Crawl4AI    │──▶ Squid ──▶ internet
                    └────────────┘  └─────────────┘
                           │
                    ┌──────▼─────────────────────────────┐
                    │ NVIDIA NIM / OpenRouter (LLM)      │
                    └────────────────────────────────────┘
```

### Changes from today

1. **`middleware.ts`** — default-deny, explicit allowlist. Replaces per-route opt-in.
2. **Migrations** — `PRAGMA user_version` + ordered migrations, run at boot before recovery, fail closed.
3. **Recovery** — logged, surfaced in health, never silent.
4. **Graceful shutdown** — `SIGTERM` → stop accepting, checkpoint, close DB.
5. **Parse sandbox** — untrusted files parsed in a worker thread with memory/time limits.
6. **Backup job** — daily checkpointed snapshot, restore documented.
7. **Metrics** — derived from existing tables + a Prometheus-format endpoint.
8. **Event integrity** — persist-before-emit, gap detection on replay.
9. **Rate limit** — SQLite-backed counter with lockout on auth.

### Unchanged

- The 16-state orchestrator and its transition map.
- Three-layer verification and the programmatic bibliography.
- SSRF gate + Squid egress policy.
- Deterministic fallbacks at every stage.
- Budget tracker and daily caps.
- SSE with `Last-Event-ID` replay.

## Target architecture — multi-instance

Only pursue when a single host is genuinely insufficient.

```
        ┌──────────┐   ┌──────────┐   ┌──────────┐
client ─│ API x N  │───│ Postgres │───│ workers  │
   ▲    └──────────┘   │  queue   │   │  x M     │
   │         │         └──────────┘   └────┬─────┘
   └──SSE────┘              │              │
                    ┌───────▼──────┐  ┌────▼─────┐
                    │ event stream │  │ sandbox  │
                    │ (Postgres    │  │ parse    │
                    │  LISTEN or   │  │ service  │
                    │  Redis)      │  └──────────┘
                    └──────────────┘
```

### Required migrations

| Component | Change | Why |
| --- | --- | --- |
| Storage | SQLite → Postgres | shared, concurrent, durable |
| Queue | lease in DB → `SELECT … FOR UPDATE SKIP LOCKED` | multi-worker safe |
| Events | SQLite → Postgres table + `LISTEN/NOTIFY` or Redis pub/sub | cross-instance fan-out |
| Cancellation | in-memory map → durable flag polled | any instance can cancel |
| Rate limit | in-memory → Redis | shared counters |
| Parsing | in-process → sandboxed service | isolate untrusted input |
| Sessions | HMAC cookie → OIDC + server-side sessions | real identity |
| Metrics | derived → Prometheus + OTel | distributed tracing |

`INFERRED` — these are standard for this shape; no migration work was performed.

### Migration order (do not reorder)

1. Postgres + schema (mirror the 18 tables).
2. Dual-write behind a flag; verify parity.
3. Cut reads over; keep dual-write for a release.
4. Move the worker to Postgres queue semantics.
5. Move events to Postgres/Redis fan-out.
6. Drop SQLite.

Steps 1–2 are the risky ones; do them with a shadow-run comparison.

## What must never change

| Invariant | Reason |
| --- | --- |
| LLM cannot take actions, only write prose | removes the entire tool-abuse class |
| Deterministic verification before synthesis | the product's trust guarantee |
| Bibliography generated from data, not model output | eliminates fabricated references |
| SSRF gate runs before every fetch | the crawler's safety |
| Budget checked before every billable call | cost safety |
| Fail-closed quality gate | no false "completed" |
| Every loop capped | no runaway runs |

## Architectural anti-goals

| Anti-goal | Why |
| --- | --- |
| Autonomous agent loop | unpredictable, unauditable, no benefit here |
| Vector DB as the primary retrieval path | the corpus is live and small per run |
| Serverless deployment | incompatible with the stateful worker |
| Microservices for their own sake | one host, one operator, one DB |
| GraphQL | 10 REST routes do not need it |
| Real-time bidirectional protocol | SSE matches the data flow |

## Capacity model (single host)

| Resource | Driver | Practical ceiling |
| --- | --- | --- |
| Concurrent runs | `RESEARCH_MAX_CONCURRENT_RUNS` | 3–5 on a 4 vCPU / 8 GB host |
| Search QPS | SearXNG | bounded by the sidecar |
| Crawl QPS | Crawl4AI + per-domain limits | bounded by the sidecar |
| DB writes | SQLite single writer | fine below ~10 runs/min |
| Disk | `research_events` growth | ~MBs per run; retention governs |

`INFERRED` — not load tested (`BLOCKED`).

**When to move to Postgres**: more than one host, or sustained write contention, or more than ~10 concurrent runs. Not before.

## Honest summary

The target architecture is **the current architecture, finished**. The design is sound; the gaps are in durability, silent failure, and proof. Fixing those is a few weeks of focused work, not a rewrite.
