# 26. Updated Master Project Context — ResAgent (Post Phase 0.5)

## 1. Project Overview & Current Repository State
- **Product / Package**: ResAgent (`research-agent`), AI deep-research assistant built on Next.js `16.2.4`, intended to evolve into an all-in-one AI Research Operating System (future platform modules NOT built yet).
- **Branch / Commit**: `master`, HEAD `8aee15564d8f21e880015bfbd7d611b0c9f9e10c`. `.audit/research-platform/phase-0.5-live-integration/` added cleanly.

## 2. Technology Stack & Runtime Environment
- **Core Framework**: Next.js `16.2.4` (App Router, Turbopack, `proxy.ts` middleware convention), React `19.2.4`, TypeScript `5.9.3`, Tailwind CSS `4`, Zod `4`, Base UI, Framer Motion.
- **Target Runtime**: Node.js `24` LTS (`>=24 <27` in `package.json`, `.nvmrc`, `.github/workflows/ci.yml`, `Dockerfile`). Host currently runs `Node v26.4.0` on Windows 11 Build `26340` (`8 GB` RAM, `~101 GB` free disk, Chrome installed, WSL 2 enabled with zero distros, Docker absent).
- **External Stack**: SearXNG (`searxng/searxng`), Crawl4AI (`unclecode/crawl4ai:0.9.6`), Squid (`ubuntu/squid:6.6-24.04_beta`), arXiv, Crossref, OpenAlex, OpenRouter (`OPENROUTER_API_KEY` set in `.env.local`), NVIDIA NIM (`NVIDIA_API_KEY` unset).
- **Document & Browser Tooling**: `pdfjs-dist` `5.6.205`, `mammoth` `1.12.0`, `papaparse` `5.5.3`, `tesseract.js` `7.0.0`, `jspdf` `4.2.1`, `vitest` `3.2.7`, `playwright-core` `1.65.1`.

## 3. Architecture & Operational Reality
- **AI Providers (`lib/engine/providers/`)**: OpenRouter + NVIDIA NIM adapters (`http-utils.ts`) classifying 15 `ProviderErrorCode`s; `resolveStageModelChain` prevents silent paid escalation when `RESEARCH_ALLOW_PAID_MODEL_FALLBACK=false`.
- **Normal Chat & Planning (`app/api/research/route.ts`, `lib/engine/agent.ts`, `planning-workflow.ts`)**: `workflowMode !== "research"` uses fast-path `runSingleAgent` with optional lightweight SearXNG snippet search (`maxResults=5`, never Crawl4AI). Planning mode uses conversational prompts + `detectPlanningTransition` handoff into Deep Research.
- **Deep Research Orchestrator (`lib/engine/orchestrator.ts`)**: 16-state FSM (`QUEUED -> ... -> COMPLETED/PARTIAL/FAILED/CANCELLED`) coordinated by `lib/engine/run/worker.ts` with SQLite checkpoints, lease fencing, idempotent key lookup (`NEW-002` fixed), and graceful `SIGTERM`/`SIGINT` checkpoint pausing (`BUG-021` via `SHUTDOWN_ABORT_REASON`).
- **Citation & Verification (`lib/engine/extract/*`, `lib/engine/verify/*`)**: Exact substring character offsets (`locateQuoteOffsets`), cross-source identity checks, scale-multiplier/currency/unit/year numeric validation, topical support checks, 5-gram shingle source independence clustering, programmatic bibliography generation, and fail-closed `runReportQualityGate`.
- **Database (`lib/engine/run/store.ts`, `migrations.ts`, `backup.ts`)**: Built-in `node:sqlite`, `19` tables, `PRAGMA user_version = 2` (`schema_migrations`, `rate_limits`), WAL-safe `VACUUM INTO` backups (`db:backup`, `db:restore`), archive-before-delete retention, and `BEGIN IMMEDIATE` atomic daily quota tracking. `data/resagent.db` holds `1` preserved research run (`60` events).
- **Authentication, Proxy & Privacy (`proxy.ts`, `lib/engine/security/access.ts`, `logger.ts`)**: Next.js 16 `proxy.ts` default-deny `/api/*` guard + per-route HMAC cookie / Bearer verification, `Origin`/`Sec-Fetch-Site` CSRF checks, persistent SQLite rate limits ignoring spoofable forwarded IP headers by default (`NEW-003`), redacted `/api/health`, production `'unsafe-eval'` CSP removal, non-debug log content redaction (`NEW-004`), and external LLM disclosure in UI footer.
- **File Processing (`lib/engine/fetch/pdf-extractor.ts`, `pdf-worker-script.mjs`, `lib/engine/file-parser.ts`)**: Remote server PDFs parse inside bounded `node:worker_threads` workers (`256MB` V8 limit, concurrency `2`, hard `worker.terminate()` timeout) disclosing >40-page truncation. Client image OCR enforces pre-OCR pixel/dimension caps and explicit `worker.terminate()`.

## 4. Verification Status Matrix (Phase 0.5)
- **Live Verified (`PASS_LIVE`)**: Repository state, Node/toolchain, `data/resagent.db` `v2` integrity, strict `chat` capability diagnostics, synthetic backup/restore CLIs.
- **Mock Verified (`PASS_MOCKED`)**: All `21` Vitest suites (`119/119` tests passing) + portable headless Chrome `npm run test:e2e` (`pageErrors=0`, `cspViolations=0`, `375px` mobile clean).
- **Static Verified (`PASS_STATIC`)**: `tsc --noEmit`, `eslint`, `next build`, Compose/Squid loopback port fix, CI `.github/workflows/ci.yml` E2E addition.
- **Blocked / Not Live-Tested**: Live Docker Compose (`SearXNG`, `Crawl4AI`, `Squid` — Docker unavailable), live OpenRouter completion & live Deep Research (`NOT_TESTED` / `BLOCKED` pending user authorization & Docker), live NVIDIA NIM (`NVIDIA_API_KEY` empty).

## 5. Key Entry Points & Files for Next Session
- `package.json`, `compose.yml`, `next.config.ts`, `proxy.ts`, `instrumentation.ts`
- `scripts/{diagnose.mjs,infra.mjs,live-integration.mjs,browser-e2e.mjs,backup.mjs,restore.mjs}`
- `lib/engine/{agent.ts,orchestrator.ts,config.ts,config-schema.ts,context-builder.ts,errors.ts,file-parser.ts,logger.ts}`
- `lib/engine/fetch/{crawl4ai.ts,url-security.ts,pdf-extractor.ts,pdf-worker-script.mjs}`
- `lib/engine/run/{worker.ts,store.ts,migrations.ts,checkpoints.ts,cancellation.ts,events.ts,backup.ts}`
- `app/page.tsx`, `app/api/health/route.ts`, `app/api/research/route.ts`

## 6. Next User Decisions & Phase 1 Prerequisite
1. Approve installing Docker Desktop + WSL Ubuntu (or provide Docker host access) and verify `npm run infra:up`.
2. Authorize minimal bounded OpenRouter completion + tiny Deep Research test via `LIVE_TEST_AUTHORIZED=true npm run test:live`.
3. Optionally configure `NVIDIA_API_KEY` if testing NVIDIA NIM parity.
