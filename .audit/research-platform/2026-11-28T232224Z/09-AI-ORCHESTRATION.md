# 09 — AI Orchestration

## What it is

`lib/engine/orchestrator.ts` is a **deterministic finite state machine**, not an autonomous agent loop. Every transition is declared; every stage has explicit inputs, outputs, budget checks, event emissions, and a checkpoint hook.

This is the strongest architectural decision in the repository. Research pipelines that let an LLM choose the next step are unpredictable, unbounded, and unauditable. This one cannot wander.

## State machine

```
QUEUED
  → VALIDATING
  → UNDERSTANDING
  → PLANNING
  → SEARCHING
  → COLLECTING
  → EXTRACTING
  → VERIFYING
  → REFLECTING ──(coverage gap, rounds left)──→ SEARCHING
       └───────(covered | rounds exhausted)───→ SYNTHESIZING
  → VALIDATING_REPORT
  → COMPLETED | PARTIAL | FAILED

Any state → CANCELLING → CANCELLED
Any state → FAILED (typed ResearchError)
```

`VALID_TRANSITIONS` is an explicit adjacency map; illegal transitions throw. `VERIFIED_STATIC`.

## Stage contracts

| Stage | Input | Output | Budget consumed |
| --- | --- | --- | --- |
| VALIDATING | query, mode, files | validated request | — |
| UNDERSTANDING | query + context | `ResearchIntent` (kind, complexity, recency need) | 0–1 model call |
| PLANNING | intent | sub-questions + queries | 1 model call (fallback: deterministic) |
| SEARCHING | queries | `ResearchSearchResult[]` | queries, search time |
| COLLECTING | ranked targets | `CrawledDocument[]` | crawl attempts, crawl time |
| EXTRACTING | successful docs | passages, evidence, claims | 0 model calls (deterministic) |
| VERIFYING | claims + evidence | verification results, contradictions | 0–N bounded semantic calls |
| REFLECTING | coverage state | continue / stop | — |
| SYNTHESIZING | verified claims | report markdown + citations | 1 reserved call + output tokens |
| VALIDATING_REPORT | report | `COMPLETED` / `PARTIAL` / `FAILED` | — |

**Key property**: extraction and layer-1/layer-2 verification are deterministic string/number operations. LLM judgment is confined to bounded stages. `VERIFIED_STATIC`.

## Determinism and fallbacks

| Stage | Primary | Fallback |
| --- | --- | --- |
| Intent | heuristic classifier | optional low-cost AI enrichment |
| Planner | LLM decomposition | deterministic sub-question template |
| Query gen | LLM | template from intent + entities |
| Synthesis | LLM grounded writer | deterministic report assembled from verified claims |
| Verification | 3 layers | layer 3 skipped if budget exhausted, layers 1–2 always run |

The deterministic synthesis fallback is important: a provider outage produces a **worse but honest** report rather than an error page. `VERIFIED_STATIC` (`report/writer.ts`).

## Budget enforcement points

`budget/tracker.ts` is consulted before every billable action. Mode limits (`config.ts`) and daily caps (`store.ts`) are both checked. When a limit is hit mid-run, the orchestrator transitions to `SYNTHESIZING` (if evidence exists) or `PARTIAL`, rather than throwing. `VERIFIED_STATIC`.

## Cancellation

Cooperative: `AbortController` per run, plus a persisted cancel flag. Long stages check `signal.aborted` and throw `ResearchError("research_cancelled")`, which maps to `CANCELLED`. `VERIFIED_STATIC`.

## Checkpointing

`saveCheckpointNow(state)` persists the serialized run state at each stage boundary. Resume reloads the latest checkpoint and re-enters at the recorded state. `VERIFIED_STATIC`; covered by `tests/verification-and-worker.test.ts`.

## What is NOT an agent

There is no planner-executor loop, no tool selection by the model, no inter-agent messaging, no shared scratchpad, no reflection prompt that rewrites the plan. The "agents" in the docs are **prompt roles inside fixed stages**. Calling them agents is marketing, and it is the root of BUG-009.

## Model call accounting

`resolveStageModelChain(stage)` in `config.ts` returns an ordered list: primary → same-tier alternate → free fallback → paid (only if `RESEARCH_ALLOW_PAID_MODEL_FALLBACK=true`). Each stage declares its chain. `VERIFIED_STATIC`.

## Quality properties

| Property | Status |
| --- | --- |
| Every state transition persisted | Yes |
| Every event persisted with monotonic seq | Yes |
| Every report claim traceable to stored evidence | Yes (quality gate enforces) |
| Every billable call budgeted before execution | Yes |
| Deterministic stages isolated from LLM stages | Yes |
| Unbounded loops possible | No (`maxRounds`, `maxModelCalls`, `maxDurationMs`) |
| Cross-run state leakage | No (per-run state object) |

## Weaknesses

1. **No stage-level retry policy distinct from provider retry.** A crawl stage that fails 12/12 targets still proceeds to extraction with zero documents, then `PARTIAL`.
2. **Reflection is coverage arithmetic, not reasoning.** It cannot notice that a sub-question was answered badly, only that it has no linked claim.
3. **No human-in-the-loop gate.** Planning mode approximates it, but the pipeline cannot pause mid-run for approval.
4. **No A/B or eval harness in the loop.** `benchmark/harness.ts` exists (575 lines) but is not wired to CI or to a regression baseline.

See `diagrams/state-machine.mmd`.
