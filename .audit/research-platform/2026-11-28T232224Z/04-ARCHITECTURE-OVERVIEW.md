# 04 — Architecture Overview

## Shape

Single Next.js 16 application, Node.js runtime, one process. HTTP handlers and a long-lived background research worker share that process. Persistence is a local SQLite file. All external work goes through three self-hosted sidecars.

```
Browser (React 19 SPA at /)
   │  fetch + EventSource/SSE
   ▼
Next.js App Router  ──────────────────────────────────────────────┐
   app/api/research            POST → create run → enqueue        │
   app/api/research/[id]/*     read / cancel / resume / stream    │
   app/api/auth/session        HMAC cookie issue/clear            │
   app/api/health              liveness + dependency probes       │
   │                                                              │
   ├── security/access.ts      session, rate limit                │
   ├── api/validation.ts       Zod schemas, file caps             │
   ▼                                                              │
lib/engine/run/worker.ts  (background, lease-owned)               │
   │  claim run → orchestrator.runResearch()                      │
   ▼                                                              │
lib/engine/orchestrator.ts  (16-state machine)                    │
   │                                                              │
   ├── research/intent.ts      → ResearchIntent                    │
   ├── research/planner.ts     → sub-questions                     │
   ├── research/query-generator → search queries                   │
   ├── search-router.ts        → SearXNG (+ academic)              │
   ├── research/source-selector → crawl targets                    │
   ├── fetch/crawl4ai.ts       → Crawl4AI (via Squid)              │
   ├── fetch/pdf-extractor.ts  → PDF text                          │
   ├── extract/evidence+claims → quotes, claims                    │
   ├── verify/*                → 3 layers + contradictions         │
   ├── research/coverage.ts    → continue or stop                  │
   ├── report/writer.ts        → grounded report                   │
   └── report/quality-gate.ts  → COMPLETED / PARTIAL / FAILED      │
   │                                                              │
   ├── budget/tracker.ts       → per-run + daily caps              │
   ├── run/events.ts           → SSE event persistence             │
   ├── run/checkpoints.ts      → resumable snapshots               │
   └── run/store.ts            → SQLite (node:sqlite, WAL)         │
                                                                  │
External:  SearXNG :8080   Crawl4AI :11235 → Squid :3128 → Internet│
           NVIDIA NIM / OpenRouter (HTTPS)                         │
└──────────────────────────────────────────────────────────────────┘
```

## Component responsibilities

| Component | File | Responsibility | Boundary |
| --- | --- | --- | --- |
| API surface | `app/api/**` (10 routes, 635 LOC) | HTTP contract, auth, validation, SSE | thin, no business logic |
| Worker | `run/worker.ts` (249) | lease acquisition, run loop, cancellation, resume | owns run lifecycle |
| Orchestrator | `orchestrator.ts` (912) | state machine, stage sequencing, budgets, events | single source of pipeline truth |
| Repository | `run/store.ts` (878) | all SQL, transactions, caps, retention | only module touching SQLite |
| Providers | `providers/*` (835 total) | model calls, retry, rotation, cost | no pipeline knowledge |
| Security | `security/access.ts`, `fetch/url-security.ts` | auth, rate limit, SSRF, robots | enforced at edges |
| Report | `report/writer.ts` + `quality-gate.ts` | grounded synthesis, verdict | terminal stage |

## Layering quality

**Good**: unidirectional dependencies. `orchestrator` → domain modules → `store`. No circular imports found. `store` does not import `orchestrator`. Providers do not import pipeline. Security primitives are pure functions plus a small in-memory bucket map.

**Weak**: `config.ts` is a god-module (493 lines) mixing env parsing, mode budgets, and a static model registry. `types.ts` is 557 lines with no domain partitioning. `app/page.tsx` (1,114) holds fetch, SSE parsing, history, composer, and rendering.

## Concurrency model

- **Runs**: `RESEARCH_MAX_CONCURRENT_RUNS` gates how many the worker processes at once.
- **Search**: `RESEARCH_MAX_SEARCH_CONCURRENCY`.
- **Crawl**: `RESEARCH_MAX_CRAWL_CONCURRENCY`.
- **Per-domain crawl politeness**: `fetch/url-security.ts` maintains a per-domain rate limiter.
- **Cancellation**: `Map<researchId, AbortController>` on `globalThis` (`run/cancellation.ts`).

`INFERRED`: the maps are process-local. Two instances would not see each other's controllers or rate-limit buckets.

## Failure boundaries

| Failure | Containment |
| --- | --- |
| One source crawl fails | `source_failed` event, run continues |
| SearXNG down | degraded search path / partial run |
| One model call fails | provider retry → fallback model chain |
| All providers fail | run `FAILED` with typed error |
| Process crash | lease expiry + `instrumentation.ts` recovery |
| Report invalid citations | quality gate downgrades to `PARTIAL` |

## Architecture verdict

The engine is a **well-factored modular monolith** with unusually explicit boundaries for its size. The deployment shape is **single-node by construction**, not by accident: SQLite, process-local maps, and an in-process worker are all deliberate. That is a defensible choice for a workstation product and an indefensible one for a multi-tenant SaaS.

See `diagrams/architecture.mmd` and `diagrams/pipeline.mmd`.
