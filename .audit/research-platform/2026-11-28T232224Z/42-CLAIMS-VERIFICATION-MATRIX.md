# 42 — Claims Verification Matrix

## Purpose

Every capability asserted by the repository, the brief, or the UI is scored against evidence. No claim is accepted because a document says so.

## Evidence labels

| Label | Meaning |
| --- | --- |
| `VERIFIED_RUNTIME` | observed executing in this environment |
| `VERIFIED_STATIC` | traced to a specific file and code path |
| `REPRODUCED_FAILURE` | executed and observed failing |
| `INFERRED` | follows from code but not directly exercised |
| `UNVERIFIED` | plausible, not confirmed either way |
| `BLOCKED` | could not be tested in this environment |
| `NOT_FOUND` | no code, config, or dependency exists |

## A. Core engine claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| A1 | Deterministic research orchestrator | `VERIFIED_STATIC` | `lib/engine/orchestrator.ts`, 16 explicit states, transition guards |
| A2 | 16 pipeline states | `VERIFIED_STATIC` | state enum + transition map |
| A3 | Bounded iteration with deterministic stopping rules | `VERIFIED_STATIC` | `lib/engine/research/coverage.ts` |
| A4 | Budget tracking with daily caps | `VERIFIED_STATIC` | `lib/engine/budget/tracker.ts`, `daily_usage` table |
| A5 | Checkpoint per stage, resumable | `VERIFIED_STATIC` | `lib/engine/run/checkpoints.ts` |
| A6 | Lease-based worker ownership | `VERIFIED_STATIC` | `lib/engine/run/worker.ts` |
| A7 | Startup recovery of stale jobs | `VERIFIED_STATIC` but **failures swallowed** | `instrumentation.ts` (BUG-001) |
| A8 | Cooperative cancellation | `VERIFIED_STATIC` | in-process registry (BUG-004) |
| A9 | Live end-to-end research run | `BLOCKED` | requires SearXNG + Crawl4AI containers + provider keys |

## B. Search & retrieval claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| B1 | Self-hosted SearXNG metasearch | `VERIFIED_STATIC` | `lib/engine/search/searxng.ts`, `compose.yml` |
| B2 | Multi-signal deterministic ranking | `VERIFIED_STATIC` | `lib/engine/search/ranking.ts` |
| B3 | URL canonicalisation + dedupe | `VERIFIED_STATIC` | same |
| B4 | Degraded fallback when SearXNG unreachable | `VERIFIED_STATIC` | `lib/engine/search-router.ts` |
| B5 | Academic augmentation arXiv / Crossref / OpenAlex | `VERIFIED_STATIC` | `lib/engine/search/academic.ts` |
| B6 | Self-hosted Crawl4AI extraction | `VERIFIED_STATIC` | `lib/engine/fetch/crawl4ai.ts` |
| B7 | Remote PDF extraction | `VERIFIED_STATIC` | `lib/engine/fetch/pdf-extractor.ts` |
| B8 | SSRF + DNS-rebinding + metadata-endpoint blocking | `VERIFIED_STATIC` | `lib/engine/fetch/url-security.ts` — strongest security code in repo |
| B9 | robots.txt compliance | `VERIFIED_STATIC` | `url-security.ts` |
| B10 | Per-domain rate limiting | `VERIFIED_STATIC` | `url-security.ts` |
| B11 | Squid egress proxy with internal network isolation | `VERIFIED_STATIC` | `compose.yml`, `squid.conf` |
| B12 | Live crawl of a real URL | `BLOCKED` | needs containers |

## C. Evidence & verification claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| C1 | Passage chunking from crawled text | `VERIFIED_STATIC` | `lib/engine/extract/evidence.ts` |
| C2 | Structured quote extraction | `VERIFIED_STATIC` | same |
| C3 | Deterministic quote containment check | `VERIFIED_STATIC` | `lib/engine/verify/citations.ts` |
| C4 | 5-gram shingle source-independence clustering | `VERIFIED_STATIC` | `lib/engine/extract/claims.ts` |
| C5 | Claim deduplication | `VERIFIED_STATIC` | same |
| C6 | Three-layer verification (structural / quote+unit / semantic) | `VERIFIED_STATIC` | `lib/engine/verify/*` |
| C7 | Numeric/unit containment checks | `VERIFIED_STATIC` | verification layer 2 |
| C8 | Cross-claim contradiction detection | `VERIFIED_STATIC` | `lib/engine/verify/contradictions.ts` |
| C9 | Categorical credibility assessment | `VERIFIED_STATIC` | `lib/engine/verify/*` |
| C10 | Programmatic bibliography (not model-generated) | `VERIFIED_STATIC` | `lib/engine/report/writer.ts` |
| C11 | Post-generation citation validation | `VERIFIED_STATIC` | quality gate |
| C12 | Verification resists adversarial citations | **`UNVERIFIED`** — no adversarial test suite (BUG-032) | tests cover happy path only |
| C13 | Verification accuracy on real documents | `BLOCKED` | no live corpus |

## D. Report claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| D1 | Markdown report with inline citations | `VERIFIED_STATIC` | `report/writer.ts` |
| D2 | Quality gate: COMPLETED requires full coverage + zero invalid citations | `VERIFIED_STATIC` | `report/quality-gate.ts` |
| D3 | PARTIAL verdict for degraded runs | `VERIFIED_STATIC` | same |
| D4 | FAILED verdict when no content/evidence | `VERIFIED_STATIC` | same |
| D5 | PDF export | `VERIFIED_STATIC` | jspdf + autotable |
| D6 | Markdown download | `VERIFIED_STATIC` | client |
| D7 | Report rendering with GFM tables | `VERIFIED_STATIC` | react-markdown + remark-gfm |
| D8 | HTML in model output is escaped (no raw HTML render) | `VERIFIED_STATIC` | no `rehype-raw`; `sanitizeMarkdown` |

## E. Streaming claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| E1 | SSE with monotonic event ids | `VERIFIED_STATIC` | `lib/engine/run/events.ts` |
| E2 | Replay via `Last-Event-ID` / `afterSeq` | `VERIFIED_STATIC` | stream route |
| E3 | Heartbeat comments | `VERIFIED_STATIC` | `app/api/research/route.ts:130-131,182-183` |
| E4 | `Connection: keep-alive` | `VERIFIED_STATIC` | route line 222 |
| E5 | Cooperative cancel over the stream | `VERIFIED_STATIC` | route + worker |
| E6 | Reconnect backoff `retry:` directive | `NOT_FOUND` | absent |
| E7 | Replay has no gaps under write failure | `UNVERIFIED` — ordering risk (BUG-027) | |
| E8 | Two concurrent clients on one run | `UNVERIFIED` — supported by emitter, untested | |

## F. Provider claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| F1 | NVIDIA NIM provider | `VERIFIED_STATIC` | `providers/nvidia.ts` |
| F2 | OpenRouter provider | `VERIFIED_STATIC` | `providers/openrouter.ts` |
| F3 | Per-stage model chain resolution | `VERIFIED_STATIC` | `config.ts::resolveStageModelChain` |
| F4 | Free-model rotation on 429/402 | `VERIFIED_STATIC` | 5 free models rotated |
| F5 | Paid fallback gated by env flag | `VERIFIED_STATIC` | `RESEARCH_ALLOW_PAID_MODEL_FALLBACK` |
| F6 | Retry budget (2 retries, 600 ms base, 4 s cap) | `VERIFIED_STATIC` | `RETRY_CONFIG` |
| F7 | Live provider call succeeds | `BLOCKED` | requires keys |
| F8 | Provider circuit breaker | `NOT_FOUND` | (BUG-015 adjacent) |

## G. File handling claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| G1 | PDF upload + text extraction | `VERIFIED_STATIC` | `file-parser.ts`, pdfjs |
| G2 | DOCX via mammoth | `VERIFIED_STATIC` | `file-parser.ts` |
| G3 | CSV via papaparse | `VERIFIED_STATIC` | same |
| G4 | TXT / MD / JSON | `VERIFIED_STATIC` | same |
| G5 | Image OCR via tesseract.js | `VERIFIED_STATIC` | same |
| G6 | Caps: ≤8 files, ≤120k chars/file, ≤300k total | `VERIFIED_STATIC` | `api/validation.ts` |
| G7 | PDF caps: 10 MB / 40 pages / 15 s | `VERIFIED_STATIC` | `fetch/pdf-extractor.ts` |
| G8 | **Video attachment support** | **`NOT_FOUND`** | no video parser, no ffmpeg, no frame extraction |
| G9 | Audio transcription | `NOT_FOUND` | absent |
| G10 | Attachment size fits the model context | **FALSE** — 300k chars vs 32k-token window (BUG-023) | |
| G11 | PDF truncation is disclosed to the user | `NOT_FOUND` — silent (BUG-024) | |

## H. Persistence claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| H1 | SQLite via `node:sqlite` | `VERIFIED_STATIC` | `run/store.ts` |
| H2 | WAL mode | `VERIFIED_STATIC` | PRAGMA at open |
| H3 | 18 tables | `VERIFIED_STATIC` | schema in `store.ts` |
| H4 | Retention via `RESEARCH_RETENTION_DAYS` | `VERIFIED_STATIC` | delete-without-archive (BUG-020) |
| H5 | Schema migrations | **`NOT_FOUND`** (BUG-005) | no `user_version`, no migration files |
| H6 | Backup/restore | **`NOT_FOUND`** (BUG-022) | no script, no doc |
| H7 | Encryption at rest | **`NOT_FOUND`** | plaintext file |
| H8 | `node:sqlite` is stable API | **FALSE** — experimental (BUG-011) | |

## I. Auth claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| I1 | HMAC-signed HttpOnly cookie | `VERIFIED_STATIC` | `security/access.ts` |
| I2 | Bearer token transport | `VERIFIED_STATIC` | `access.ts:107-119`, `timingSafeEqual` |
| I3 | Same-origin validation | `VERIFIED_STATIC` | `access.ts:69` |
| I4 | Per-IP rate limiting | `VERIFIED_STATIC` but **in-memory** (BUG-003) | |
| I5 | Production fails closed without `RESEARCH_ACCESS_SECRET` | `VERIFIED_STATIC` | `access.ts` |
| I6 | Dev bypass flag | `VERIFIED_STATIC` | `RESEARCH_DEV_ALLOW_UNAUTHENTICATED` |
| I7 | **Multi-user accounts** | **`NOT_FOUND`** | single shared secret |
| I8 | **OAuth / SSO / NextAuth / Auth0 / Clerk** | **`NOT_FOUND`** | zero hits |
| I9 | Central route protection | **`NOT_FOUND`** — no `middleware.ts` (BUG-014) | |
| I10 | CSRF token | **`NOT_FOUND`** — relies on `SameSite=Lax` (BUG-036) | |
| I11 | Auth UI | `VERIFIED_STATIC` — modal in `page.tsx` | |

## J. API claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| J1 | 10 route files / 635 LOC | `VERIFIED_STATIC` | measured |
| J2 | Zod request validation | `VERIFIED_STATIC` | `api/validation.ts` |
| J3 | Consistent error envelope | `VERIFIED_STATIC` | `ResearchError` |
| J4 | Health endpoint | `VERIFIED_STATIC` — **unauthenticated detail** (BUG-018) | |
| J5 | OpenAPI spec | **`NOT_FOUND`** (BUG-034) | |
| J6 | History pagination | **`NOT_FOUND`** (BUG-035) | |
| J7 | Run-delete endpoint | **`NOT_FOUND`** | only retention deletes |

## K. Frontend claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| K1 | Single-page research UI | `VERIFIED_STATIC` | `app/page.tsx`, 1114 lines |
| K2 | Stage progress display | `VERIFIED_STATIC` | |
| K3 | Live report render | `VERIFIED_STATIC` | |
| K4 | Source list with citations | `VERIFIED_STATIC` | |
| K5 | Chat history | `VERIFIED_STATIC` but **localStorage only** (BUG-010) | not server-side |
| K6 | History syncs across devices | **FALSE** | client-local |
| K7 | Resume a run from the UI | **`NOT_FOUND`** — API exists, UI does not (BUG-037) | |
| K8 | Cancel a run from the UI | `VERIFIED_STATIC` | |
| K9 | Accessibility: `aria-live` announcements | **`NOT_FOUND`** — 0 occurrences (BUG-030) | |
| K10 | Accessibility: `prefers-reduced-motion` | **`NOT_FOUND`** — 0 occurrences | |
| K11 | Accessibility: image `alt` text | **`NOT_FOUND`** — 0 occurrences | |
| K12 | Accessibility: ARIA roles | **`NOT_FOUND`** — 0 `role=` | |
| K13 | Accessibility: labels | Partial — 15 `aria-label`, 1 `sr-only` | |
| K14 | Keyboard focus rings | Partial — 4 `focus-visible` | |
| K15 | Mobile responsive | `VERIFIED_STATIC` — Tailwind breakpoints present | |
| K16 | Dark mode | `VERIFIED_STATIC` | |
| K17 | Live browser E2E | `BLOCKED` — script not portable, not in CI (BUG-008) | |

## L. Capabilities claimed in the brief but absent

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| L1 | Video analysis | `NOT_FOUND` | zero video code |
| L2 | RAG / embeddings / vector DB | `NOT_FOUND` | pgvector, qdrant, pinecone, weaviate, chroma, embedding = 0 hits |
| L3 | Autonomous agent fleet | `NOT_FOUND` | deterministic FSM only |
| L4 | Projects / workspaces | `NOT_FOUND` | zero hits |
| L5 | Skills / plugins / connectors | `NOT_FOUND` | one non-implementation hit for "plugin" |
| L6 | Multi-user teams | `NOT_FOUND` | shared secret |
| L7 | Billing / Stripe | `NOT_FOUND` | zero hits |
| L8 | ORM (Prisma / Drizzle) | `NOT_FOUND` | zero hits; raw SQL |
| L9 | Redis | `NOT_FOUND` | 1 hit, non-implementation |
| L10 | WebSockets | `NOT_FOUND` | SSE only |
| L11 | Sentry / OpenTelemetry | `NOT_FOUND` | zero hits |
| L12 | Server-side chat history | `NOT_FOUND` | localStorage only |
| L13 | Cloud sync | `NOT_FOUND` | local SQLite |
| L14 | Prompt caching | `NOT_FOUND` | absent |
| L15 | Multi-tenant isolation | `NOT_FOUND` | session-tagged, not identity-scoped |

## M. Engineering claims

| # | Claim | Label | Evidence |
| --- | --- | --- | --- |
| M1 | TypeScript strict | `VERIFIED_RUNTIME` | `npm run typecheck` EXIT=0 |
| M2 | Lint clean | `VERIFIED_RUNTIME` | `npm run lint` EXIT=0 |
| M3 | Tests pass | `VERIFIED_RUNTIME` | `npm test` EXIT=0, 11 files, 47 tests, ~4.03 s |
| M4 | Production build succeeds | `VERIFIED_RUNTIME` | `npm run build` EXIT=0, Next 16.2.4 Turbopack, ~18.3 s, 16 routes |
| M5 | Test coverage measured | **`NOT_FOUND`** — no coverage provider (BUG-033) | |
| M6 | Adversarial verification tests | **`NOT_FOUND`** (BUG-032) | |
| M7 | Route-protection enumeration test | **`NOT_FOUND`** (BUG-031) | |
| M8 | E2E in CI | **`NOT_FOUND`** (BUG-008) | |
| M9 | Dependabot active | **FALSE** — invalid config (BUG-006) | |
| M10 | Docker Compose stack runnable | `UNVERIFIED` / `BLOCKED` | not started here |
| M11 | Metrics / dashboards | `NOT_FOUND` (BUG-017) | |
| M12 | Graceful shutdown on SIGTERM | `NOT_FOUND` (BUG-021) | |

## Score

| Category | Verified | Absent/False | Unverified/Blocked |
| --- | --- | --- | --- |
| Core engine | 8 | 0 | 1 |
| Search & retrieval | 11 | 0 | 1 |
| Evidence & verification | 11 | 0 | 2 |
| Report | 8 | 0 | 0 |
| Streaming | 5 | 0 | 2 |
| Providers | 6 | 0 | 1 |
| Files | 7 | 4 | 0 |
| Persistence | 4 | 4 | 0 |
| Auth | 6 | 5 | 0 |
| API | 3 | 4 | 0 |
| Frontend | 7 | 9 | 1 |
| Brief claims | 0 | 15 | 0 |
| Engineering | 4 | 8 | 1 |

**Interpretation**: the **engine is real and largely verified**. The **periphery** — auth breadth, file types, persistence durability, frontend accessibility, engineering gates — is where claims outrun code. The single most damaging category is L: fifteen capabilities named in the brief that have no implementation at all.

## The honest one-paragraph description

> ResAgent is a single-operator, self-hosted deep-research engine. It plans sub-questions deterministically, searches through a self-hosted SearXNG, crawls through a self-hosted Crawl4AI behind an SSRF gate and an egress proxy, extracts verbatim quotes into an evidence registry, verifies every citation across three layers, and synthesises a markdown report whose bibliography is generated from data rather than from the model. It streams progress over SSE with replay, persists runs in SQLite, and gates completion on full coverage with zero invalid citations. It has one shared-secret login, no multi-user accounts, no vector database, no agent fleet, and no video support. It must run as a single long-lived Node process.

That paragraph is defensible line by line. Nothing currently in `README.md` or `SKILLS.md` is more persuasive than it.
