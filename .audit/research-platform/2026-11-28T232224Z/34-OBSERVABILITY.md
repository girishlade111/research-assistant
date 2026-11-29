# 34 — Observability

## What exists

| Signal | Implementation | Persisted |
| --- | --- | --- |
| Application logs | `lib/engine/logger.ts` (91), leveled, secret-redacting | stdout only |
| Run events | `research_events` with monotonic `seq` | Yes (SQLite) |
| Checkpoints | `research_checkpoints` | Yes |
| Budget usage | `budget_usage`, `daily_usage` | Yes |
| Health | `GET /api/health` — DB, providers, SearXNG, Crawl4AI, active jobs | live probe only |
| Metrics | **none** | — |
| Traces | **none** | — |
| Dashboards | **none** | — |
| Alerts | **none** | — |

`VERIFIED_STATIC`. `NOT_FOUND`: `opentelemetry`, `sentry`, `prom-client`, `datadog`, `newrelic` — zero hits.

## The good news

The event log is a **near-complete trace already**. Every stage transition, query, crawl attempt, verification pass, and budget check emits a persisted event with a timestamp and a `seq`. Anyone willing to query SQLite can reconstruct exactly what happened in a run.

That means observability is a *derivation* problem, not an instrumentation problem. The data is there.

## What cannot be answered today

| Question | Answerable | Why |
| --- | --- | --- |
| What happened in run X? | Yes | `research_events` |
| p50/p95 run duration? | Only by hand-written SQL | no aggregation |
| Crawl failure rate this week? | Only by SQL | no metric |
| Provider 429 rate? | Partially | error events, no counter |
| Cost per run? | Yes | `budget_usage` |
| Cost per day? | Yes | `daily_usage` |
| Which stage is slowest? | Only by SQL over events | no timing aggregation |
| Is the worker healthy right now? | Partially | `/api/health` active job count |
| Did recovery fail at boot? | **No** | BUG-001 swallows it |
| Trace id across API → worker → provider? | **No** | no correlation id propagated |

`VERIFIED_STATIC` / `INFERRED`.

## The trace-correlation gap

A run has an id. Individual log lines carry the run id in some places. There is no request-scoped correlation id linking:

```
HTTP request → run creation → worker pickup → stage → provider call → DB write
```

Without it, a slow provider call cannot be tied to the request that caused it, and an error log cannot be tied to the run. `INFERRED`.

**Fix**: generate a `traceId` at `POST /api/research`, persist it on the run, and include it in every log line and event payload.

## Minimum viable observability

Given the data already persisted, the cheapest useful step is a **derivation script**, not a vendor integration:

| Derived metric | Source query |
| --- | --- |
| Runs/day, verdict distribution | `research_runs` grouped by date, `state` |
| Duration p50/p95 | `research_runs` terminal timestamps − created |
| Stage duration | `research_events` deltas by `type` |
| Crawl success rate | `source_failed` vs `evidence_extracted` counts |
| Invalid citation rate | `verification_results` |
| Cost/day | `daily_usage` |
| Failure reason histogram | `PARTIAL` reasons in `research_reports` |

A single `scripts/metrics-report.mjs` producing this as JSON/Markdown would close most of the gap in an afternoon, with no new infrastructure.

## Recommended progression

### Step 1 — Derivation (low effort, high value)
- `scripts/metrics-report.mjs` over the existing tables.
- A `/api/metrics` endpoint (auth-gated) returning the same aggregates.
- Fix BUG-001 so recovery failures are visible.

### Step 2 — Structured logs
- JSON log lines with `traceId`, `runId`, `stage`, `durationMs`, `outcome`.
- No vendor needed; `docker logs` + `jq` becomes usable.

### Step 3 — Metrics endpoint
- Prometheus-format `/api/metrics` with counters/histograms.
- Counters: runs by verdict, provider calls by model and status, crawls by outcome.
- Histograms: run duration, stage duration, provider latency.

### Step 4 — Tracing
- OpenTelemetry with a local collector, spans per stage and per provider call.
- Only worth it once multi-instance or when debugging distributed latency.

### Step 5 — Alerting
- Alert on: repeated `FAILED`, recovery failure, provider error rate > threshold, daily cap hit, DB size growth.

## Anti-recommendation

Do not add Sentry/OTel before fixing BUG-001 and adding the derivation script. Instrumentation without a baseline of what "normal" looks like produces dashboards nobody reads. The event log is already the trace; make it queryable first.

## Cost observability

`budget_usage` per run and `daily_usage` per day exist and are enforced. What is missing is **reporting**: the user sees a budget meter during the run but no post-run cost line, and the operator has no cost trend. Both are one query away.

`VERIFIED_STATIC`.
