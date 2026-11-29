# 13. Updated Master Project Context

## Actual Architecture Overview (Post Phase 0)

- **Framework**: Next.js `16.2.4` (App Router + Turbopack + Next.js 16 `proxy.ts`), React `19.2.4`, TypeScript `5.9.3`, Tailwind CSS `4`, Zod `4`.
- **Database**: Node.js built-in `node:sqlite` (`19` tables including `schema_migrations` and `rate_limits`, `PRAGMA user_version = 2`), WAL-safe backup (`scripts/backup.mjs`), integrity-checked restore (`scripts/restore.mjs`), archive-before-delete retention, and atomic `BEGIN IMMEDIATE` daily budget caps.
- **Access & Security**: Central default-deny `proxy.ts` for `/api/*` + route-level HMAC session cookies, timing-safe comparison, `Origin`/`Sec-Fetch-Site` cross-origin defense, SQLite-persisted rate limiting with auth brute-force lockout, unauthenticated `/api/health` redaction, non-debug log content redaction, and production `'unsafe-eval'` CSP removal.
- **Search & Crawling**: Self-hosted SearXNG (`SEARXNG_URL`), arXiv/Crossref/OpenAlex academic search, self-hosted Crawl4AI (`CRAWL4AI_URL`) tunneled through Squid egress proxy (`RESEARCH_EGRESS_PROXY_URL`) with DNS rebinding / SSRF protection, and `robots.txt` + domain rate limits. (Docker services currently unreachable on local host due to absent Docker daemon.)
- **AI Workflows & Integrity**:
  - **Chat & Planning Modes (`workflowMode !== "research"`)**: Fast-path `runSingleAgent` (`lib/engine/agent.ts`) using model-aware `buildUnifiedChatContext`, optional lightweight snippet web search, structured `ProviderErrorCode` reporting, and explicit context/truncation notices.
  - **Deep Research Mode (`workflowMode === "research"`)**: 16-state FSM orchestrator (`lib/engine/orchestrator.ts`) with checkpointed resume recovery (`instrumentation.ts`, `lib/engine/run/worker.ts`), persist-before-emit SSE replay (`lib/engine/run/events.ts`), 40-page PDF truncation disclosure (`lib/engine/fetch/pdf-extractor.ts`), quote offset + cross-source + scale/unit/currency/year verification (`lib/engine/verify/*`), and fail-closed `runReportQualityGate` (`lib/engine/report/quality-gate.ts`).
- **Verification Posture**:
  - Static & build checks pass (`typecheck`, `lint`, `build`).
  - `19` Vitest suites (`111` tests) and headless Chrome Playwright E2E (`npm run test:e2e`) pass against mocks & temporary SQLite databases.
  - Production SQLite (`data/resagent.db`) preserved and upgraded cleanly to `v2`.
  - Live Docker services (`SearXNG`, `Crawl4AI`, `Squid`) remain `BLOCKED` on local host; live external LLM API calls remain `NOT_TESTED`.
