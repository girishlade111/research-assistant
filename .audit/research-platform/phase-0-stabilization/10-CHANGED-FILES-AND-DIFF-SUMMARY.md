# 10. Changed Files and Diff Summary

Comparing baseline commit `e8fb863ad88e98879555da9f20d373fb648caf03` against current HEAD `384f3a040c51a2f96f06d2b4691b77b59b1e5e31` plus working tree changes (`scripts/browser-e2e.mjs`): **58 files changed (`+6,279 / -1,997` lines)** plus `.audit/research-platform/phase-0-stabilization/*` reports.

## New Source, Script & Config Files

- `lib/engine/config-schema.ts` — Zod runtime env schema validator (`validateEngineEnv`).
- `lib/engine/providers/http-utils.ts` — Provider HTTP/SSE classification, retry parsing, safe error snippets.
- `lib/engine/sse-client.ts` — Reusable chunked SSE stream client parser extracted from `app/page.tsx`.
- `lib/engine/run/migrations.ts` — Transactional SQLite schema migrations (`v1` baseline, `v2` `rate_limits`).
- `lib/engine/run/backup.ts` — WAL-safe `VACUUM INTO` backup and integrity-verified atomic restore helpers.
- `proxy.ts` — Next.js 16 central default-deny `/api/:path*` proxy with same-origin enforcement.
- `scripts/diagnose.mjs`, `scripts/backup.mjs`, `scripts/restore.mjs` — Diagnostics & DB maintenance CLIs.

## New Automated Test Suites (8 files, 64 tests)

- `tests/startup-recovery.test.ts` (5 tests)
- `tests/health-and-providers.test.ts` (5 tests)
- `tests/chat-and-retrieval.test.ts` (3 tests)
- `tests/verification-adversarial.test.ts` (30 tests)
- `tests/context-and-streaming.test.ts` (7 tests)
- `tests/db-migrations-and-budgets.test.ts` (6 tests)
- `tests/file-safety.test.ts` (4 tests)
- `tests/security-routes.test.ts` (4 tests)

## Modified Application, Engine, Config & Documentation Files

- **Boot, Health & Routing**: `instrumentation.ts`, `next.config.ts`, `package.json`, `app/api/health/route.ts`, `app/api/research/route.ts`, `.github/dependabot.yml`
- **Engine & Persistence**: `lib/engine/agent.ts`, `lib/engine/api/validation.ts`, `lib/engine/budget/tracker.ts`, `lib/engine/config.ts`, `lib/engine/context-builder.ts`, `lib/engine/errors.ts`, `lib/engine/extract/evidence.ts`, `lib/engine/fetch/crawl4ai.ts`, `lib/engine/fetch/pdf-extractor.ts`, `lib/engine/file-parser.ts`, `lib/engine/logger.ts`, `lib/engine/orchestrator.ts`, `lib/engine/providers/index.ts`, `lib/engine/providers/nvidia.ts`, `lib/engine/providers/openrouter.ts`, `lib/engine/report/writer.ts`, `lib/engine/run/checkpoints.ts`, `lib/engine/run/events.ts`, `lib/engine/run/store.ts`, `lib/engine/run/worker.ts`, `lib/engine/search/searxng.ts`, `lib/engine/security/access.ts`, `lib/engine/types.ts`, `lib/engine/verify/citations.ts`, `lib/engine/verify/numerical.ts`
- **UI & E2E**: `app/page.tsx`, `components/search/search-input.tsx`, `scripts/browser-e2e.mjs`
- **Docs & Hygiene**: `README.md`, `PROJECT-CONTEXT.md`, `SKILLS.md`, `mcp-tools.md`, `docs/wiki/Agent-Fleet.md`, `git rm --cached next-env.d.ts tsconfig.tsbuildinfo`
