# 23 — Memory & Context

## Three different things called "memory"

| Kind | Implemented | Storage | Lifetime |
| --- | --- | --- | --- |
| Conversation context within a request | Yes | request payload | one request |
| Research run state | Yes | SQLite + checkpoints | until retention deletes it |
| Cross-session user memory | **No** | — | — |

`VERIFIED_STATIC` / `NOT_FOUND`.

## In-request conversation context

`conversationHistory` is accepted by `POST /api/research` and assembled by `context-builder.ts` (263 lines) within the token budget.

- Turns are included most-recent-first until the budget is exhausted.
- No summarization of older turns.
- No retrieval over older turns.
- No deduplication of repeated context.

`VERIFIED_STATIC`.

**Consequence**: a long conversation silently loses its early turns. There is no signal to the user that context was truncated. `INFERRED` UX risk.

## Run state

The orchestrator holds a per-run state object containing:

- intent, plan, questions, queries
- discovered results, selected sources
- crawled documents, evidence, claims
- verification results, contradictions
- budget snapshot, round counter

Serialized to `research_checkpoints` at stage boundaries. Resume restores it. `VERIFIED_STATIC`.

This is **operational memory**, not conversational memory. It exists so a crash does not lose work.

## Client-side history

`hooks/use-cache.ts` (232 lines) persists prior results in `localStorage`, keyed by query + mode + workflow + model. The sidebar reads from it.

| Property | Value |
| --- | --- |
| Scope | one browser profile |
| Survives restart | Yes |
| Survives cache clear | No |
| Shared across devices | No |
| Server-authoritative | No |
| Eviction | bounded cache (see hook) |

`VERIFIED_STATIC`. See BUG-010.

## Server-side history

`research_runs` is the authoritative record. `GET /api/research/history` exposes it. **The UI does not hydrate from it on load** — it reads localStorage. So the server has better data than the client displays.

`VERIFIED_STATIC`.

## Context assembly budget

`TOKEN_LIMITS.contextWindow = 32768`. `context-builder.ts` allocates across:

1. system prompt
2. conversation history
3. attached documents
4. evidence/claim context for synthesis
5. reserved output tokens

`VERIFIED_STATIC` / `INFERRED` for exact allocation order.

**Risk**: attached documents (up to 300k chars ≈ 85k tokens by the 3.5 chars/token heuristic) **exceed** the 32k context window by a wide margin. The builder must truncate. There is no explicit test that a 300k-char attachment is handled gracefully rather than truncated arbitrarily.

`INFERRED` — flagged as a correctness risk: the file caps and the context window are not reconciled.

## What is missing for real memory

1. **No user profile** — preferences, domains of interest, prior conclusions.
2. **No cross-run retrieval** — a new run cannot ask "what did we conclude last week".
3. **No entity memory** — repeated subjects are re-researched from scratch.
4. **No feedback memory** — user corrections do not influence future runs.
5. **No summarization tier** — long conversations are truncated, not compressed.
6. **No server-side conversation persistence** — `conversationHistory` is client-supplied and unverified.

## Recommendations

1. Reconcile attachment caps with the context window; reject or chunk oversize attachments explicitly.
2. Hydrate the sidebar from `/api/research/history` and treat localStorage as a cache.
3. Add a conversation summarizer for turns beyond the budget.
4. Persist conversations server-side, scoped to session, before adding multi-user.
5. If cross-run memory is a goal, build it on the existing claim/evidence registry — the data model already supports it.
