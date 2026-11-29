# 22 — API Reference (Verified)

10 route files, 635 LOC. All run `runtime = "nodejs"`.

## Auth

### `POST /api/auth/session`
Body: `{ "secret": "<RESEARCH_ACCESS_SECRET>" }`
- `200` → sets `resagent_session` cookie, returns `{ success, authenticated, isLocalDevMode }`
- `401` → invalid secret
- `429` → rate limited

### `GET /api/auth/session`
- `200` → `{ success, authenticated, isLocalDevMode }`

### `DELETE /api/auth/session`
- `200` → clears cookie

`VERIFIED_STATIC`.

## Research

### `POST /api/research`

Zod-validated body:

```ts
{
  query: string
  mode: "corpus" | "deep" | "pro"
  workflowMode: "chat" | "planning" | "research"
  model?: string
  webSearchEnabled?: boolean
  idempotencyKey?: string
  files?: Array<{ name: string; type: string; content: string }>
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>
}
```

Constraints: ≤8 files, ≤120,000 chars/file, ≤300,000 chars total.

Responses:

| Status | Condition |
| --- | --- |
| `200` `text/event-stream` | run created (or idempotent replay) |
| `400` | schema/file-cap violation |
| `401` | no valid session |
| `429` | rate limited |
| `503` | no provider keys configured |

`VERIFIED_STATIC`.

### `GET /api/research/history`
Returns runs for the current session, newest first. `200` with run summaries. `VERIFIED_STATIC`.

### `GET /api/research/[id]`
Returns `{ success, run, plan, budgetUsage, hasReport }`. Ownership enforced. `404` for unknown/foreign run. `VERIFIED_STATIC`.

### `POST /api/research/[id]/cancel`
Sets the persisted cancel flag and aborts the in-process controller. `200` on success. Idempotent. `VERIFIED_STATIC`.

### `POST /api/research/[id]/resume`
Resumes a non-terminal run from the latest checkpoint. `409`-class behavior for terminal runs (verify exact status in code). `VERIFIED_STATIC`.

### `GET /api/research/[id]/report`
Returns the finalized or partial `ResearchResult`. `404` if no report yet. `VERIFIED_STATIC`.

### `GET /api/research/[id]/sources`
Returns discovered/crawled sources with credibility assessments. `VERIFIED_STATIC`.

### `GET /api/research/[id]/stream`
`text/event-stream`. Honors `Last-Event-ID` header and `?afterSeq=`. Replays persisted events, then tails live runs. `VERIFIED_STATIC`.

## Ops

### `GET /api/health`
Unauthenticated. Probes:

- database (`repo.checkHealth()`)
- providers (`anyConfigured`)
- SearXNG (health + latency)
- Crawl4AI (health + latency)
- active worker jobs

`200` when DB healthy **and** at least one provider configured; otherwise `503` with `status: "degraded"`.

Note: health does **not** require search/crawler to be healthy — a degraded-but-usable instance still returns `200`. `VERIFIED_STATIC`.

## Error shape

`lib/engine/errors.ts` (198 lines) defines `ResearchError` with `kind`, `statusCode`, `retryable`, and a safe message. Routes map to JSON `{ success: false, error: { kind, message } }` without leaking internals. `VERIFIED_STATIC`.

## Contract gaps

| Gap | Impact |
| --- | --- |
| No OpenAPI spec | no generated client, no contract test |
| No API versioning | breaking changes are silent |
| No pagination on history | unbounded response as runs accumulate |
| No `Retry-After` header on 429 | clients cannot back off correctly |
| No ETag/caching on report | repeated fetches re-read SQLite |
| No documented rate-limit headers | clients discover limits by failing |
| Resume status code not asserted in tests | contract drift risk |

## Idempotency

`idempotencyKey` is accepted and used to avoid duplicate run creation. Exact semantics (scope, TTL) should be confirmed before relying on it for billing-grade guarantees. `VERIFIED_STATIC` (presence), `UNVERIFIED` (edge cases).
