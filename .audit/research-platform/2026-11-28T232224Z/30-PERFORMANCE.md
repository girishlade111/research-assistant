# 30 — Performance

## Method

Static analysis of the code paths plus measured build/test timings. No load test, no Lighthouse, no profiling run — those require a live instance with provider credentials (`BLOCKED`).

## Measured

| Metric | Value | Source |
| --- | --- | --- |
| Production build | ~18.3 s | `npm run build` |
| Test suite | ~4.03 s (11 files, 47 tests) | `npm test` |
| Typecheck | clean | `npm run typecheck` |
| Lint | clean | `npm run lint` |
| First-party source | 105 files, 18,136 LOC | inventory |
| Route count | 16 (9 dynamic API groups) | build output |

`VERIFIED_RUNTIME`.

## Where time actually goes

The dominant cost is **network + model latency**, not application code.

| Stage | Latency driver | Typical shape |
| --- | --- | --- |
| UNDERSTANDING | 0–1 model call | 1–3 s |
| PLANNING | 1 model call | 2–6 s |
| SEARCHING | SearXNG fan-out + Crossref/OpenAlex | 1–4 s per query, parallel within `RESEARCH_MAX_SEARCH_CONCURRENCY` |
| COLLECTING | Crawl4AI per source | 2–15 s per page, parallel within `RESEARCH_MAX_CRAWL_CONCURRENCY` |
| EXTRACTING | CPU only, deterministic | fast |
| VERIFYING | L1/L2 free; L3 = N model calls | dominates on `pro` |
| SYNTHESIZING | 1 model call, long output | 5–30 s |

`VERIFIED_STATIC` / `INFERRED` for the timings.

**Implication**: optimization effort belongs in concurrency caps and model-call reduction, not in micro-optimizing extraction.

## Concurrency

| Control | Env | Effect |
| --- | --- | --- |
| Concurrent runs | `RESEARCH_MAX_CONCURRENT_RUNS` | bounds worker load |
| Search concurrency | `RESEARCH_MAX_SEARCH_CONCURRENCY` | bounds SearXNG load |
| Crawl concurrency | `RESEARCH_MAX_CRAWL_CONCURRENCY` | bounds Crawl4AI + target-site load |
| Per-domain crawl | fixed in `url-security.ts` | politeness |

`VERIFIED_STATIC`. These are the right knobs. Defaults are conservative.

## Known performance weaknesses

1. **Worker shares the HTTP event loop** (BUG-019). A CPU-heavy extraction or a large PDF parse delays request handling on the same process. This is the single largest structural performance risk.
2. **Whole-page re-render per SSE event** (28). Every event updates state in the 1114-line root component, re-rendering the entire tree including the rendered markdown report.
3. **No prompt caching.** Long system prompts are re-sent per call. Input tokens are billed and transmitted in full each time.
4. **`contextWindow: 32768` global constant** even though registered models support far more — caps how much evidence reaches synthesis, which can force more rounds than necessary.
5. **Search cache is per-process** (BUG-016) — cold after every deploy.
6. **robots.txt fetched per host** on first contact — adds latency but is correct.
7. **No `VACUUM`/WAL checkpoint schedule** — `research_events` grows monotonically per run; long-lived installs slow down.
8. **History endpoint unpaginated** — response size grows with run count.
9. **OCR is synchronous in the request path** — a large image blocks attachment processing.

## Database performance

- WAL enabled — correct for read-heavy UI + writing worker.
- Indexes on `research_runs(session_id, created_at DESC)`, `research_runs(state)`, `crawled_documents(research_id)`, `evidence(research_id)`, `claims(research_id)`.
- Events are read by `seq` per run. **Index present**: `research_events` declares `PRIMARY KEY (research_id, seq)` (`store.ts:253-259`), which covers the replay query. `VERIFIED_STATIC` — no action needed.
- Single-writer SQLite: API writes (run creation, cancel flags) contend with worker writes.

`VERIFIED_STATIC` / `UNVERIFIED` for the event index.

**Recommendation**: none — verified as already covered by the composite primary key.

## Frontend performance

- Tailwind 4 CSS-first — small generated CSS.
- `framer-motion` adds bundle weight for a few transitions; verify actual usage before keeping it.
- `react-markdown` + `remark-gfm` is the largest client dependency; consider rendering the report server-side or lazy-loading the markdown viewer.
- `pdfjs-dist`, `tesseract.js`, `mammoth` are large — they should be dynamically imported only when a file of that type is attached. `UNVERIFIED` whether dynamic import is used; if they are statically imported into the client bundle, initial load is materially worse.

`VERIFIED_STATIC` (dependencies) / `UNVERIFIED` (import strategy).

## Cost performance

| Lever | Current state |
| --- | --- |
| Free-tier default models | enabled — near-zero marginal cost |
| Stage-based routing | cheap models for cheap stages |
| Budget tracker | caps tokens and estimated USD per run |
| Daily caps | process-wide LLM call + crawl caps |
| Paid fallback | off by default |

`VERIFIED_STATIC`. Cost control is a genuine strength.

**Gap**: no per-run cost report surfaced to the user, and no aggregate cost dashboard.

## Recommendations, ranked

1. Split the worker from the API process once storage moves off SQLite (BUG-019).
2. Lazy-load `pdfjs-dist` / `tesseract.js` / `mammoth` behind attachment type detection.
3. Split `page.tsx` and memoize the report view so SSE events do not re-render rendered markdown.
4. Add prompt caching for the stable system prompt.
5. Raise `contextWindow` per model instead of a global 32k constant.
6. ~~Verify and add the `(research_id, seq)` index~~ — verified present via the composite primary key.
7. Add a scheduled `wal_checkpoint` + `VACUUM`.
8. Paginate `/api/research/history`.
9. Emit per-run duration and stage timing so performance work can be measured instead of guessed (BUG-017).
