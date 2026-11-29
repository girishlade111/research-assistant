# 45 - Master Project Context

Self-contained. A reader with no access to the repository, the other 44 reports, or this conversation should be able to understand what ResAgent is, what it does, what is real, what is broken, and what to do next.

---

## 1. Identity

| Field | Value |
| --- | --- |
| Name | ResAgent (`research-agent` in `package.json`) |
| Version | 0.1.0 |
| Repository | `git@github.com:girishlade111/research-assistant.git` |
| Branch | `master` |
| Commit audited | `10e9295530ea9d2dfd673e6b25026562d373e446` |
| Audit date | 2026-11-28 |
| License | not declared in repository |

## 2. What it is

A **single-operator, self-hosted deep-research application**. The operator types a question, optionally attaches documents, and receives a markdown research report in which every factual claim is linked to a verbatim quote from a fetched source. If a claim cannot be tied to a quote, it does not survive into the report.

That constraint is the product. Everything else — the chat UI, the streaming progress panel, the export buttons — is packaging around it.

## 3. What it is not

Confirmed absent by repository-wide search, not by assumption:

- No multi-user accounts, OAuth, SSO, RBAC, teams, workspaces, or projects.
- No video or audio ingestion.
- No skills, plugins, connectors, or MCP integration.
- No RAG, embeddings, or vector database.
- No ORM (Prisma, Drizzle).
- No Redis, message broker, or external job queue.
- No WebSockets — SSE only.
- No Stripe, billing, or subscription logic.
- No Sentry, OpenTelemetry, metrics endpoint, or dashboards.
- No autonomous agent fleet. The pipeline is a deterministic state machine that calls an LLM at defined points.

The last point is the largest documentation defect: `SKILLS.md` (306 lines) and `docs/wiki/Agent-Fleet.md` (162 lines) describe seven specialised agents running in parallel with per-agent primary and fallback models. No such abstraction exists in the codebase.

## 4. Stack

| Layer | Choice | Version |
| --- | --- | --- |
| Framework | Next.js, App Router, Turbopack | 16.2.4 |
| UI runtime | React | 19.2.4 |
| Language | TypeScript | ^5 |
| Styling | Tailwind CSS, CSS-first `@theme` | 4 |
| Primitives | `@base-ui/react` (not Radix) | 1.4.0 |
| Motion | framer-motion | 12 |
| Markdown | react-markdown + remark-gfm | 10 |
| Validation | zod | ^4.6.7 |
| Database | `node:sqlite` (built-in, experimental) | Node 24/26 |
| Tests | vitest | 3.2.7 |
| E2E | playwright-core | 1.65 |
| Lint | eslint + eslint-config-next | 9 / 16.2.4 |
| Attachments | mammoth, papaparse, pdfjs-dist 5, tesseract.js 7, jspdf 4 |
| Icons | lucide-react | — |
| Runtime (measured) | Node v26.4.0, npm 11.17.0 | local |
| Runtime (container) | `node:24-alpine` | `Dockerfile` |

No `engines` field, no `.nvmrc`. Local Node 26, container Node 24 — an undeclared version skew (`BUG-011`).

Dependency count: 21 direct, 11 dev, 966 resolved in the lockfile.

## 5. Size

| Measure | Value |
| --- | --- |
| First-party source files | 105 |
| First-party LOC | 18,136 |
| API route files | 10 |
| API route LOC | 635 |
| Test suites | 11 |
| Tests | 47 |
| SQLite tables | 17 |
| Pages (static) | 4 |

Largest single file: `app/page.tsx`, 1,114 lines — the entire UI in one component (`BUG-010`). Largest engine file: `lib/engine/orchestrator.ts`, 912 lines.

## 6. Architecture

One long-lived Node process serves both the HTTP API and the research worker. There is no separate worker process, no queue broker, and no horizontal scale story.

```
Browser (single page, localStorage history)
   │  SSE
   ▼
Next.js process ──────────────────────────────────────
  API routes (10)  →  access control (secret + cookie/Bearer)
                   →  rate limit (in-memory, per IP)
                   →  Zod validation + attachment caps
  Orchestrator (16-state FSM)
    → security: SSRF gate, prompt-injection envelopes
    → budget: per-run caps + global daily caps
    → verification: 3 layers + contradictions
    → repository → SQLite (WAL, 17 tables)
    → events → SSE emitter with replay
  Worker: lease, checkpoint, cooperative cancel
──────────────────────────────────────────────────────
   │                    │                     │
   ▼                    ▼                     ▼
SearXNG            Crawl4AI → Squid       NVIDIA NIM
(self-hosted)      (internal net)         OpenRouter
                   (egress allowlist)      arXiv/Crossref/OpenAlex
```

Full diagrams: `diagrams/architecture.mmd`, `pipeline-stages.mmd`, `state-machine.mmd`, `sequence-research-run.mmd`, `data-flow.mmd`, `data-model.mmd`, `deployment-topology.mmd`.

## 7. The pipeline

Eight stages, with bounded iteration between discovery and verification.

1. **Intake.** Zod validation. Attachments parsed: PDF (10 MB / 40 pages / 15 s), DOCX, CSV, TXT, MD, JSON, images via OCR. Caps: ≤8 files, ≤120,000 chars each, ≤300,000 total.
2. **Intent and planning.** Deterministic classifier, optional cheap-model enrichment, Zod-validated sub-question decomposition, deterministic fallback plan when the model is unavailable.
3. **Discovery.** Self-hosted SearXNG plus arXiv, Crossref, OpenAlex. URL canonicalisation, deduplication, multi-signal deterministic ranking.
4. **Acquisition.** Every URL passes an SSRF gate (scheme, host, port, DNS rebinding, cloud metadata endpoints), then robots.txt, then a per-domain rate limit, then Crawl4AI through a Squid egress proxy on an allowlist.
5. **Evidence.** Passage chunking, verbatim quote extraction, and a deterministic containment check that the quote actually appears in the document at the recorded offsets.
6. **Claims.** LLM claim extraction, deduplication, and source-independence clustering via 5-gram shingles.
7. **Verification.** Layer 1 structural (claim has evidence), Layer 2 containment (quote verbatim, units and numbers match), Layer 3 bounded semantic (does the quote support the claim). Plus contradiction detection across claims and categorical source credibility.
8. **Synthesis.** Report generated only from verified claims, bibliography built programmatically from data, post-generation citation validation, then a fail-closed quality gate.

**The quality gate is the strongest design decision in the codebase.** `COMPLETED` requires full coverage and zero invalid citations. Degraded runs are marked `PARTIAL`. A run with no content or no evidence is `FAILED`. The system will not claim success it cannot substantiate.

## 8. The 16-state machine

`QUEUED → PLANNING → SEARCHING → RANKING → CRAWLING → EXTRACTING → CLAIMING → VERIFYING → CONTRADICTION_CHECK → COVERAGE_CHECK`, which either loops back to `SEARCHING` or proceeds to `SYNTHESIZING → QUALITY_GATE → COMPLETED | PARTIAL | FAILED`. `CANCELLED` is reachable from any active state.

The loop is bounded by `maxRounds`, `maxModelCalls`, `maxSearchQueries`, `maxCrawlAttempts`, `maxDurationMs`, and global daily caps. There is no unbounded path.

## 9. Data model

17 tables in `lib/engine/run/store.ts`. `research_runs` is the root aggregate; every child table cascades on delete. Notable:

- `sources` has a unique index on `(research_id, canonical_url)` — URL dedupe enforced at the storage layer, not in application code.
- `research_events` declares `PRIMARY KEY (research_id, seq)`, which is the covering index for SSE replay. No additional index is needed. (This was initially flagged as missing and then **withdrawn** after verification.)
- `daily_usage` uses an atomic `INSERT … ON CONFLICT DO UPDATE` increment, but the cap check is a separate read — a time-of-check/time-of-use gap under concurrency (`BUG-042`).

## 10. Authentication

One shared secret, `RESEARCH_ACCESS_SECRET`. Two transports:

- **Cookie.** HMAC-signed, `HttpOnly`, set by `POST /api/auth/session`.
- **Bearer.** `Authorization: Bearer <master secret>`, compared with `timingSafeEqual`.

A same-origin check runs when an `Origin` header is present (`access.ts:69`); an absent `Origin` is treated as a non-browser client.

There is no `middleware.ts`, so protection is per-route opt-in rather than default-deny (`BUG-014`), and there is no test that enumerates routes and asserts protection (`BUG-031`). Rate limiting is an in-memory per-IP sliding window that resets on restart (`BUG-003`). There are no CSRF tokens (`BUG-036`).

For one operator on a trusted network this is workable. For anything exposed it is not.

## 11. Streaming

`POST /api/research` returns SSE for the creating request. `GET /api/research/:id/stream` supports reconnect via `Last-Event-ID` or `afterSeq`, replaying from `research_events`. Heartbeats are installed at `app/api/research/route.ts:130-131` and `182-183`, cleared on every exit path, and `Connection: keep-alive` is set at line 222.

The protocol design is correct. What is unproven is ordering: event persist-versus-emit ordering is not tested, so a client reconnecting after a database write failure could in principle skip an event (`BUG-027`).

## 12. Providers

Two free-tier paths:

- **NVIDIA NIM** as primary.
- **OpenRouter** with five free models rotated on HTTP 429/402.

Retries: 2, with a 600 ms base and 4 s cap. `TOKEN_LIMITS.contextWindow = 32768`.

A paid fallback exists but is gated behind `RESEARCH_ALLOW_PAID_MODEL_FALLBACK` and is off by default. A deployment that has not set that flag and has exhausted free quota will fail, and the failure will look like a bug rather than a billing state (`BUG-015`, `RISK-07`).

## 13. Quality gates, measured

| Gate | Command | Exit | Result |
| --- | --- | --- | --- |
| Types | `npm run typecheck` | 0 | PASS |
| Lint | `npm run lint` | 0 | PASS |
| Unit | `npm test` | 0 | 11 files, 47 tests, 4.17 s |
| Build | `npm run build` | 0 | 16 routes, Turbopack |

All four pass. They cover types, style, unit behaviour, and buildability. They do not cover live integration, browser behaviour, accessibility, security scanning, or coverage. Passing them is necessary, not sufficient.

## 14. Findings

45 findings, deduplicated, each with a file reference.

| Severity | Count | Examples |
| --- | --- | --- |
| CRITICAL | 0 | — |
| HIGH | 8 | startup recovery swallows errors (001), CSP `unsafe-inline`/`unsafe-eval` (002), in-memory rate limit (003), no migrations (005), docs describe a nonexistent agent fleet (009), no backup (022), attachment cap exceeds context window (023), no adversarial citation tests (032) |
| MEDIUM | 18 | cancel registry in-process (004), invalid Dependabot config (006), no route-protection test (031), 1,114-line page (010) |
| LOW | 18 | tracked build artifacts (007), pagination (035), OpenAPI (034) |
| WITHDRAWN | 1 | 041 — the replay index exists |

No CRITICAL was assigned. That is deliberate calibration: nothing here is remotely exploitable without credentials, and the data-loss scenario requires a host failure. Calling a single-operator self-hosted tool CRITICAL would be inflation.

Eight HIGH is high for 18k LOC, and the reason is structural: the product's central promise — verified citations — is untested against the input that would break it (`BUG-032`).

## 15. Risk register

15 risks, scored likelihood × impact on a 1–5 scale.

| ID | Risk | Rating |
| --- | --- | --- |
| RISK-01 | Total history loss on disk or host failure | HIGH (16) |
| RISK-02 | Schema evolution bricks existing databases | HIGH (16) |
| RISK-04 | Citation guarantee fails under adversarial input, undiscovered | HIGH (16) |
| RISK-06 | Reputation damage from documentation describing a nonexistent product | HIGH (16) |
| RISK-14 | Unreachable for assistive-technology users | HIGH (15) |
| RISK-03 | Silent stall: runs stuck with no operator signal | HIGH (12) |

Full table with mechanisms and mitigations: `json/risk-register.json`.

## 16. Remediation

43 actions in eight waves, sequenced by dependency rather than severity alone.

| Wave | Theme | Why here |
| --- | --- | --- |
| 0 | Stop the bleeding | Docs, Dependabot, recovery logging, repo hygiene — hours of work, immediate trust gain |
| 1 | Data durability | Migrations, backup, archive-before-delete, atomic caps |
| 2 | Security hardening | Default-deny middleware, nonce CSP, persistent rate limit, parse sandbox |
| 3 | Correctness and trust | Adversarial citation tests, context reconciliation, truncation disclosure |
| 4 | Frontend and UX | Page decomposition, resume/cancel surfaced, accessibility |
| 5 | Observability and testing | Derived metrics, portable E2E, route-protection test, coverage |
| 6 | Performance and scale | Graceful shutdown, worker separation, circuit breaker |
| 7 | Privacy and compliance | Provider disclosure, log verbosity, PII warning, OpenAPI, SBOM |

Sequencing notes that matter:

- **R4 (migrations) must precede R17 (worker separation).** Moving the worker out of the HTTP process requires SQLite to become multi-process safe or to be replaced; that is impossible without a migration path.
- **R30 (adversarial citation suite) is the highest-value single action.** It is the only item that tests the product's core promise.
- **R2 (nonce CSP) depends on R11 (middleware).** Nonces require a request-scoped middleware to inject them.

Explicit non-goals: do not add a vector database, do not build an agent framework, do not move to Postgres before multi-instance is actually needed, do not add Sentry before fixing startup recovery, do not rewrite the UI framework, do not add Kubernetes.

## 17. Documentation reality

| Document | Lines | Accuracy |
| --- | --- | --- |
| `README.md` | 70 | Mostly accurate |
| `SECURITY.md` | 24 | Accurate and verified |
| `docs/wiki/Configuration.md` | 113 | Accurate and verified |
| `PROJECT-CONTEXT.md` | 13 | Accurate |
| `docs/wiki/Getting-Started.md` | 105 | Accurate |
| `docs/wiki/Research-Modes.md` | 134 | Accurate |
| `docs/wiki/FAQ.md` | 106 | Mostly accurate |
| `docs/wiki/API-Reference.md` | 20 | Thin but not wrong |
| `docs/wiki/Architecture.md` | 12 | Thin |
| `SKILLS.md` | 306 | **Materially false** — 7-agent fleet, per-agent models, coding agent |
| `docs/wiki/Agent-Fleet.md` | 162 | **Materially false** — describes a nonexistent subsystem |
| `mcp-tools.md` | 106 | **False** — no MCP integration exists |
| `docs/wiki/planning.md` | 0 | Empty file |

The accurate docs describe the real product. The false ones describe a different, larger product. This split is itself diagnostic: someone wrote accurate docs from the code and aspirational docs from a design document.

## 18. Deployment

`compose.yml` defines four services:

- **resagent** — Next.js standalone, `node:24-alpine`, port 3000, host volume `./data:/app/data`.
- **searxng** — port 8080.
- **crawl4ai** — port 11235, on an internal network with no direct egress.
- **squid** — port 3128, policy in `infrastructure/security/crawler-egress-policy/squid.conf`, allowlisted egress for the crawler only.

The network design is better than most projects this size: the crawler cannot reach the internet except through an allowlisting proxy. `next.config.ts` sets `output: 'standalone'` and security headers.

Gaps: no digest pinning on the base image, no SBOM, no image scan, no healthcheck-based restart policy review, no backup volume, and no graceful shutdown on `SIGTERM` (`BUG-021`, `BUG-040`).

## 19. Privacy

What leaves the process:

- The user's query.
- Extracted quotes from crawled pages.
- Extracted text from user attachments.

All three go to NVIDIA NIM or OpenRouter. There is no UI disclosure that attachment contents are transmitted to a third-party model provider (`BUG-038`), and no warning that attachments may contain personal or confidential data (`BUG-045`). Logs are structured JSON and record content verbosely (`BUG-039`).

Provider retention terms were not fetched during this audit, so what the providers do with that data is `UNVERIFIED`.

## 20. Honest one-paragraph description

ResAgent is a single-operator, self-hosted deep-research engine. It plans sub-questions deterministically, searches a self-hosted SearXNG instance plus academic APIs, crawls results through an SSRF-hardened fetcher behind an egress proxy, extracts verbatim quotes with character offsets, derives claims, and verifies each claim through three layers including a deterministic containment check that the quote really appears where it claims to. Reports are generated only from verified claims, bibliographies are built from data rather than written by the model, and a fail-closed quality gate refuses to mark a run `COMPLETED` unless coverage is full and every citation is valid. It has one shared-secret login, no multi-user accounts, no vector database, no agent fleet, and no video support, and it runs as a single long-lived Node process backed by one SQLite file. Its engineering discipline in the verification path is genuinely above average; its platform surface — identity, tenancy, scale, operations, observability — is prototype grade.

## 21. If you read only one thing

The verification stack is the asset. The platform shell is the debt. Ship it as a research workstation for one operator, fix the eight HIGH findings, rewrite the two false documents, and add the adversarial citation suite before making any claim about accuracy.

## 22. Pointers

| Need | File |
| --- | --- |
| Full bug list | `37-BUG-CONSOLIDATION.md`, `json/bug-register.json` |
| What to do first | `38-REMEDIATION-PLAN.md`, `json/remediation-plan.json` |
| Claim-by-claim verdicts | `42-CLAIMS-VERIFICATION-MATRIX.md` |
| Target design | `39-TARGET-ARCHITECTURE.md` |
| Sequenced roadmap | `40-ROADMAP.md` |
| What was checked and what was not | `44-VALIDATION-REPORT.md`, `json/diagnostics.json` |
| Everything in the bundle | `43-ARTIFACT-MANIFEST.md` |
