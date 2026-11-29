# 12 — Search Subsystem

## Modules

| File | Lines | Role |
| --- | --- | --- |
| `search-router.ts` | 284 | orchestrates SearXNG + academic, degraded fallback |
| `search/searxng.ts` | 252 | SearXNG JSON client, health check |
| `search/academic.ts` | 230 | Crossref + OpenAlex augmentation |
| `search/ranking.ts` | 174 | relevance scoring, dedupe |
| `search/normalization.ts` | 92 | URL canonicalization, domain extraction |
| `search/cache.ts` | 54 | bounded TTL LRU |

## SearXNG client

- Endpoint: `${SEARXNG_URL}/search`, JSON format.
- Optional `categories` and `engines` parameters.
- Timeout: `RESEARCH_SEARCH_TIMEOUT_MS`, composed with any external `AbortSignal` via `AbortSignal.any`.
- Auth: optional `SEARXNG_API_TOKEN` header.
- Response validated with Zod (`results[]` with `url`, `title`, `content`, `engines`).
- Health check `checkSearxngHealth()` used by `/api/health`.

`VERIFIED_STATIC`.

Self-hosted instance config (`infrastructure/searxng/settings.yml`):

- `formats: [html, json]` — JSON output enabled.
- Engines: duckduckgo, wikipedia, arxiv, github, stackoverflow, mdn, wikidata.
- `limiter: true`, `public_instance: false`, `image_proxy: false`, `method: GET`.
- `request_timeout: 6.0`, `max_request_timeout: 10.0`, connection pool 64.

`VERIFIED_STATIC`.

## Academic augmentation

Not arXiv-specific. `search/academic.ts` queries:

- **Crossref**: `https://api.crossref.org/works?query=…`
- **OpenAlex**: `https://api.openalex.org/works?search=…`

Results are normalized into the same `ResearchSearchResult` shape, with DOI-derived canonical URLs when available. `VERIFIED_STATIC`.

Note: arXiv results can still arrive via the SearXNG `arxiv` engine; the academic module adds Crossref/OpenAlex metadata and DOI links.

## Normalization

`normalizeUrl`:

1. Reject non-`http(s)`.
2. Drop fragment.
3. Lowercase hostname, strip leading `www.`.
4. Remove default ports.
5. Remove 16 tracking params (`utm_*`, `fbclid`, `gclid`, `msclkid`, `mc_cid`, `ref`, `source`, `si`, …).
6. Sort remaining params for stable canonical form.

`extractDomain` returns registrable-ish host without `www`.

`VERIFIED_STATIC`.

## Ranking

Dedupe key: canonical URL. Score components:

| Signal | Weight / form |
| --- | --- |
| Title term overlap | weighted |
| Snippet term overlap | weighted |
| Engine rank | `0.22 * 1/(1 + (rank-1)*0.25)` |
| Multi-engine agreement | `+min(0.12, 0.04*(engines-1))` |
| Category/source-type preference | applied downstream in `source-selector` |

Final `relevanceScore` is a clamped weighted sum; results sorted descending. `VERIFIED_STATIC` (`ranking.ts:126-179`).

**Design note**: engine rank and multi-engine agreement are separate signals. A result found by three engines at rank 8 outranks a single-engine rank-1 result only marginally — intentional, since rank is noisy.

## Cache

`BoundedTTLCache`: 250 entries, 10 min TTL, LRU touch on read, SHA-256 key from the request tuple. Process-local. `VERIFIED_STATIC`. See BUG-016.

## Degraded mode

`search-router.ts` has an explicit degraded path: if SearXNG is unreachable and academic sources are configured, the run proceeds with academic-only results; if nothing is available, the orchestrator records a search failure and the run degrades toward `PARTIAL` rather than throwing. `VERIFIED_STATIC`.

## Per-domain politeness

Applied at crawl time, not search time: `fetch/url-security.ts` enforces a per-domain minimum interval and concurrency cap. `VERIFIED_STATIC`.

## Observed gaps

| Gap | Impact |
| --- | --- |
| No query-result quality feedback loop | a query returning junk is not penalized |
| No engine-level health scoring | one slow engine inflates latency for all |
| No result freshness/date parsing at ranking | recency intent is not enforced on results |
| No language/locale parameter surfaced | non-English research relies on SearXNG defaults |
| Cache is per-process | cold after every deploy |
| Live SearXNG behavior | BLOCKED — container not running during audit |

## Test coverage

`tests/search.test.ts` — 7 cases covering normalization, ranking determinism, dedupe, cache TTL. `VERIFIED_RUNTIME` (suite passed).
