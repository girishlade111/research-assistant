# 06 — Feature Matrix

Legend: `VERIFIED_RUNTIME` / `VERIFIED_STATIC` / `REPRODUCED_FAILURE` / `INFERRED` / `UNVERIFIED` / `BLOCKED` / `NOT_FOUND`.

## Core research

| # | Capability | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Natural-language research query | VERIFIED_STATIC | `app/page.tsx` composer → `POST /api/research` |
| 2 | Three depth modes (corpus/deep/pro) | VERIFIED_STATIC | `config.ts` mode budgets; `search-controls.tsx` |
| 3 | Three workflow modes (chat/planning/research) | VERIFIED_STATIC | `types.ts`, `planning-workflow.ts`, `page.tsx:387-401` |
| 4 | Sub-question decomposition | VERIFIED_STATIC | `research/planner.ts` + Zod schema + deterministic fallback |
| 5 | Intent classification | VERIFIED_STATIC | `research/intent.ts` (222 lines) |
| 6 | Query generation per sub-question | VERIFIED_STATIC | `research/query-generator.ts` |
| 7 | Bounded multi-round iteration | VERIFIED_STATIC | `orchestrator.ts` REFLECTING → SEARCHING, `maxRounds` |
| 8 | Deterministic stopping rules | VERIFIED_STATIC | `research/coverage.ts` |
| 9 | Cooperative cancellation | VERIFIED_STATIC | `run/cancellation.ts`, `[id]/cancel/route.ts` |
| 10 | Resume from checkpoint | VERIFIED_STATIC | `[id]/resume/route.ts`, `run/checkpoints.ts` |
| 11 | Stale-job recovery on boot | VERIFIED_STATIC (logic) / INFERRED (effect) | `instrumentation.ts` → `recoverStaleJobsOnStartup` |

## Search

| # | Capability | Status | Evidence |
| --- | --- | --- | --- |
| 12 | Self-hosted metasearch | VERIFIED_STATIC | `search/searxng.ts`; `infrastructure/searxng/settings.yml` |
| 13 | Academic augmentation (arXiv/Semantic Scholar) | VERIFIED_STATIC | `search/academic.ts` (230 lines) |
| 14 | URL canonicalization + tracking-param strip | VERIFIED_STATIC | `search/normalization.ts` |
| 15 | Multi-signal ranking + dedupe | VERIFIED_STATIC | `search/ranking.ts` (174 lines) |
| 16 | Bounded TTL search cache | VERIFIED_STATIC | `search/cache.ts` (250 entries, 10 min) |
| 17 | Live SearXNG reachability | BLOCKED | Requires running container; no live call in audit |
| 18 | Degraded fallback when search down | VERIFIED_STATIC | `search-router.ts` explicit degraded path |

## Crawl & extraction

| # | Capability | Status | Evidence |
| --- | --- | --- | --- |
| 19 | Crawl4AI page extraction | VERIFIED_STATIC | `fetch/crawl4ai.ts` (621 lines), Zod-validated |
| 20 | SSRF / private-IP blocking (v4 + v6) | VERIFIED_STATIC | `fetch/url-security.ts` (623 lines) |
| 21 | DNS-rebinding defense (resolve + pin) | VERIFIED_STATIC | `url-security.ts` |
| 22 | robots.txt compliance | VERIFIED_STATIC | `url-security.ts` |
| 23 | Per-domain rate limiting | VERIFIED_STATIC | `url-security.ts` |
| 24 | Egress proxy enforcement | VERIFIED_STATIC | `url-security.ts` + `compose.yml` Squid policy |
| 25 | Redirect cap (5) and size cap (10 MB) | VERIFIED_STATIC | `crawl4ai.ts` |
| 26 | PDF text extraction | VERIFIED_STATIC | `fetch/pdf-extractor.ts` (10 MB / 40 pages / 15 s) |
| 27 | Boilerplate normalization | VERIFIED_STATIC | `fetch/document-normalizer.ts` |
| 28 | Live crawl against real site | BLOCKED | Container not started during audit |

## Verification & integrity

| # | Capability | Status | Evidence |
| --- | --- | --- | --- |
| 29 | Passage chunking | VERIFIED_STATIC | `extract/chunking.ts` |
| 30 | Verbatim quote extraction with locators | VERIFIED_STATIC | `extract/evidence.ts` (319) |
| 31 | Atomic claim extraction + dedupe | VERIFIED_STATIC | `extract/claims.ts` (173) |
| 32 | Layer 1 structural integrity | VERIFIED_STATIC | `verify/citations.ts` (310) |
| 33 | Layer 2 quote/unit containment | VERIFIED_STATIC | `verify/citations.ts`, `verify/numerical.ts` |
| 34 | Layer 3 bounded semantic support | VERIFIED_STATIC | `verify/semantic-support.ts` (123) |
| 35 | Cross-claim contradiction detection | VERIFIED_STATIC | `verify/contradictions.ts` (152) |
| 36 | Categorical source credibility | VERIFIED_STATIC | `verify/source-credibility.ts` (94) |
| 37 | Post-generation citation validation | VERIFIED_STATIC | `report/writer.ts` + `verify/citations.ts` |
| 38 | Source independence tracking | VERIFIED_STATIC | `extract/claims.ts` |
| 39 | Quality gate verdicts | VERIFIED_STATIC | `report/quality-gate.ts` (131) |

## Output & UX

| # | Capability | Status | Evidence |
| --- | --- | --- | --- |
| 40 | Streaming progress (SSE) | VERIFIED_STATIC | `[id]/stream/route.ts`, `run/events.ts` |
| 41 | Event replay via `Last-Event-ID` | VERIFIED_STATIC | `events.ts`, `worker-and-sse.test.ts` |
| 42 | Markdown report rendering | VERIFIED_STATIC | `response-area.tsx`, react-markdown |
| 43 | Source cards + source modal | VERIFIED_STATIC | `source-card.tsx`, `source-modal.tsx` |
| 44 | Thinking / step panel | VERIFIED_STATIC | `thinking-panel.tsx` |
| 45 | PDF export | VERIFIED_STATIC | `lib/export-pdf.ts`, `export-buttons.tsx` |
| 46 | Markdown/JSON export | VERIFIED_STATIC | `page.tsx:998` |
| 47 | Image/PNG export | VERIFIED_STATIC | `html-to-image` dependency + export buttons |
| 48 | Conversation history | VERIFIED_STATIC (client-only) | `hooks/use-cache.ts` → localStorage |
| 49 | Server-side history API | VERIFIED_STATIC | `api/research/history/route.ts` (lists runs for session) |
| 50 | File attachments | VERIFIED_STATIC | `file-parser.ts`; 8 files / 120k each / 300k total |
| 51 | OCR for images | VERIFIED_STATIC | `tesseract.js` in `file-parser.ts` |
| 52 | Video attachment / analysis | **NOT_FOUND** | `video=0` across source |
| 53 | Live browser E2E in CI | **NOT_FOUND** | script exists, not wired to CI |

## Platform

| # | Capability | Status | Evidence |
| --- | --- | --- | --- |
| 54 | Session auth (shared secret) | VERIFIED_STATIC | `security/access.ts`, `api/auth/session` |
| 55 | Multi-user accounts / OAuth / SSO | **NOT_FOUND** | `oauth=0`, `next-auth=0`, `auth0=0`, `clerk=0` |
| 56 | RBAC / teams / workspaces | **NOT_FOUND** | `workspace=0` |
| 57 | Per-IP rate limiting | VERIFIED_STATIC | `access.ts` 60 s window, in-memory |
| 58 | Idempotency keys | VERIFIED_STATIC | `api/validation.ts`, run creation |
| 59 | Daily caps (LLM calls, crawls) | VERIFIED_STATIC | `run/store.ts` `daily_usage` |
| 60 | Per-run cost/token budget | VERIFIED_STATIC | `budget/tracker.ts` |
| 61 | Paid-model fallback gate | VERIFIED_STATIC | `RESEARCH_ALLOW_PAID_MODEL_FALLBACK` |
| 62 | Health endpoint | VERIFIED_STATIC | `api/health/route.ts`, probes DB/providers/search/crawler |
| 63 | Structured logs | VERIFIED_STATIC | `logger.ts` |
| 64 | Metrics / tracing / dashboards | **NOT_FOUND** | `opentelemetry=0`, `sentry=0` |
| 65 | RAG / embeddings / vector DB | **NOT_FOUND** | `embedding=0`, `pgvector=0`, etc. |
| 66 | WebSockets | **NOT_FOUND** | `websocket=0` (SSE only) |
| 67 | Billing / subscriptions | **NOT_FOUND** | `stripe=0` |
| 68 | Skills / plugins / connectors runtime | **NOT_FOUND** | `plugin=1` (docs mention only), `connector=0` |
| 69 | Docker deployment | VERIFIED_STATIC (files) / BLOCKED (runtime) | `Dockerfile`, `compose.yml` |
| 70 | CI gates | VERIFIED_STATIC | `.github/workflows/ci.yml` |

## Tally

| Status | Count |
| --- | --- |
| Verified (static or runtime) | 55 |
| Blocked (needs live infra/credentials) | 3 |
| Not found (claimed or expected, absent) | 12 |
