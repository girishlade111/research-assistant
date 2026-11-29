# 05 — Data Flow & Pipeline

## End-to-end lifecycle

### 1. Client submits research

`POST /api/research` body (Zod-validated):

```
query: string
mode: "corpus" | "deep" | "pro"
workflowMode: "chat" | "planning" | "research"
model?: string
webSearchEnabled?: boolean
idempotencyKey?: string
files?: Attachment[]        max 8, 120k chars each, 300k total
conversationHistory?: Turn[]
```

Guards, in order: session auth → rate limit → Zod parse → file caps → provider config check → idempotency lookup → create run → enqueue → return SSE stream.

`VERIFIED_STATIC` (`app/api/research/route.ts`).

### 2. Workflow dispatch

| workflowMode | Path |
| --- | --- |
| `chat` + trivial/corpus | direct LLM completion, `lib/engine/agent.ts`, no pipeline |
| `chat` + web enabled + non-trivial | full research pipeline |
| `planning` | `planning-workflow.ts`; `detectPlanningTransition` flips to `research` on confirm |
| `research` | full pipeline immediately |

### 3. Orchestrator state machine (16 states)

```
QUEUED → VALIDATING → UNDERSTANDING → PLANNING
      → SEARCHING → COLLECTING → EXTRACTING → VERIFYING → REFLECTING
      → (SEARCHING … next round) | SYNTHESIZING
      → VALIDATING_REPORT → COMPLETED | PARTIAL | FAILED

Side states: CANCELLING → CANCELLED, any → FAILED
```

Transition table is explicit in `orchestrator.ts` (`VALID_TRANSITIONS`). `VERIFIED_STATIC`.

| State | Work | Emits |
| --- | --- | --- |
| VALIDATING | budget + input checks | `budget` |
| UNDERSTANDING | intent classification | `research_created` |
| PLANNING | sub-questions, query plan | `plan` |
| SEARCHING | SearXNG + academic per query | `query_completed` |
| COLLECTING | crawl selected targets | `source_crawling`, `source_failed` |
| EXTRACTING | passages, quotes, claims | `evidence_extracted` |
| VERIFYING | 3 layers, contradictions | `verification_started` |
| REFLECTING | coverage check → continue or stop | `round_started` |
| SYNTHESIZING | grounded report | `report_*` |
| VALIDATING_REPORT | quality gate | terminal event |

### 4. Evidence path

```
HTML/Markdown/PDF
  → document-normalizer (boilerplate strip, whitespace)
  → chunking (bounded passages)
  → evidence extraction (verbatim quotes + locator)
  → claim extraction (atomic assertions)
  → claim_evidence links
  → verification_results (layer1/2/3)
  → contradictions (cross-claim)
  → report citations (must resolve to stored evidence)
```

Every hop persists. `VERIFIED_STATIC`.

### 5. Budget accounting

`budget/tracker.ts` records, per run and per day: search queries, crawl attempts, model calls, input tokens, output tokens, estimated USD. Hard stops at mode limits. `daily_usage` enforces `RESEARCH_DAILY_LLM_CALL_CAP` and `RESEARCH_DAILY_CRAWL_CAP` across runs. `VERIFIED_STATIC`.

### 6. Event stream

Events persisted to `research_events` with monotonically increasing `seq`. Client connects to `GET /api/research/[id]/stream`, supplies `Last-Event-ID` or `?afterSeq=`, receives replay then live tail. `VERIFIED_STATIC`; replay behavior covered by `tests/worker-and-sse.test.ts`.

### 7. Terminal verdict

`quality-gate.ts` requires full question coverage **and** zero invalid citations for `COMPLETED`. Degraded runs → `PARTIAL` with reason. No usable evidence → `FAILED`. `VERIFIED_STATIC`.

## Round budget by mode

| Mode | Questions | Queries | Crawl success/attempts | Rounds | Model calls | Duration |
| --- | --- | --- | --- | --- | --- | --- |
| `corpus` | 2 | 0 | 0/0 | 1 | 4 | 120 s |
| `deep` | 4 | 8 | 12/18 | 2 | 12 | 180 s |
| `pro` | 8 | 20 | 30/45 | 3 | 25 | 420 s |

`VERIFIED_STATIC` (`config.ts`), matches `docs/MODES_EXPLANATION.md`.

## Critical path latency

`INFERRED` from timeouts and budgets: worst-case `pro` run is bounded at 420 s by the mode duration cap, with per-call ceilings (`RESEARCH_LLM_TIMEOUT_MS`, `RESEARCH_SEARCH_TIMEOUT_MS`, `RESEARCH_CRAWL_TIMEOUT_MS`) nested inside. A run cannot exceed the cap; it degrades to `PARTIAL` instead.

## Data retention

`RESEARCH_RETENTION_DAYS` drives a cleanup pass in the repository. `VERIFIED_STATIC`. No archival tier, no export-before-delete, no per-user scoping.

See `diagrams/data-flow.mmd`, `diagrams/state-machine.mmd`.
