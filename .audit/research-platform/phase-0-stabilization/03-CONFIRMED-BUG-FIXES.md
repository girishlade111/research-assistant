# 03. Confirmed Bug Fixes & Audit Reconciliation

Out of **45 audited findings** (`44` active + `1` withdrawn at baseline):
- **Resolved**: `22`
- **Partially Resolved**: `5` (`BUG-002`, `BUG-008`, `BUG-010`, `BUG-017`, `BUG-026`)
- **Open / Deferred to Phase 1**: `17`
- **Withdrawn**: `1` (`BUG-041`)

## Key Resolved & Mitigated Findings

| ID | Severity | Resolution Summary | Verification | Primary Files |
|---|---|---|---|---|
| `BUG-001` | HIGH | Structured `StartupRecoveryStatus`, corrupt checkpoint `FAILED` transition, max 2 startup retry attempts, non-silent instrumentation boot | `PASS_MOCKED` | `instrumentation.ts`, `lib/engine/run/worker.ts`, `lib/engine/run/checkpoints.ts` |
| `BUG-002` | HIGH | Removed `'unsafe-eval'` in production CSP and added `form-action 'self'` (`'unsafe-inline'` retained pending nonce proxy) | `PASS_STATIC` | `next.config.ts` |
| `BUG-003` | HIGH | Replaced in-memory rate limits with SQLite `rate_limits` table (`v2`) + auth brute-force lockout & `Retry-After` | `PASS_MOCKED` | `lib/engine/security/access.ts`, `lib/engine/run/migrations.ts`, `lib/engine/run/store.ts` |
| `BUG-005` | HIGH | Implemented transactional schema migration framework with `PRAGMA user_version` + rollback + future-version fail-closed guard | `PASS_LIVE` | `lib/engine/run/migrations.ts`, `lib/engine/run/store.ts` |
| `BUG-006` | MEDIUM | Fixed `.github/dependabot.yml` package-ecosystem entries (`npm`, `github-actions`) | `PASS_STATIC` | `.github/dependabot.yml` |
| `BUG-007` | LOW | Untracked `next-env.d.ts` and `tsconfig.tsbuildinfo` via `git rm --cached` | `PASS_LIVE` | `.gitignore` |
| `BUG-008` | MEDIUM | Portable browser resolution, dynamic free port binding, and failure diagnostics in `scripts/browser-e2e.mjs` (`test:e2e`) | `PASS_MOCKED` | `scripts/browser-e2e.mjs`, `package.json` |
| `BUG-009` | HIGH | Removed unimplemented 7-agent/MCP/video claims; documented actual 16-state architecture & CLI tooling | `PASS_STATIC` | `SKILLS.md`, `mcp-tools.md`, `docs/wiki/Agent-Fleet.md`, `README.md`, `PROJECT-CONTEXT.md` |
| `BUG-010` | MEDIUM | Extracted `readSSEStream` helper, fixed duplicate submits, inspected `/api/research/:id` on history selection | `PASS_MOCKED` | `app/page.tsx`, `lib/engine/sse-client.ts` |
| `BUG-014` | MEDIUM | Added Next.js 16 `proxy.ts` central default-deny `/api/*` guard | `PASS_MOCKED` | `proxy.ts`, `tests/security-routes.test.ts` |
| `BUG-015` | MEDIUM | Added 15 `ProviderErrorCode` classifications, no silent paid fallback, fast Chat workflow routing | `PASS_MOCKED` | `lib/engine/errors.ts`, `lib/engine/providers/*`, `app/api/research/route.ts`, `lib/engine/agent.ts` |
| `BUG-017` | MEDIUM | Added `AsyncLocalStorage` request correlation (`withLogContext`) | `PASS_MOCKED` | `lib/engine/logger.ts` |
| `BUG-018` | LOW | Redacted `/api/health` internals on unauthenticated HTTP requests | `PASS_MOCKED` | `app/api/health/route.ts`, `tests/health-and-providers.test.ts` |
| `BUG-020` | LOW | Added archive-before-delete snapshot export in `purgeExpiredRuns` and `retentionDays <= 0` disable switch | `PASS_MOCKED` | `lib/engine/run/store.ts`, `tests/db-migrations-and-budgets.test.ts` |
| `BUG-022` | HIGH | Added WAL-safe `VACUUM INTO` backup + `integrity_check` atomic restore library and CLI (`db:backup`, `db:restore`) | `PASS_LIVE` | `lib/engine/run/backup.ts`, `scripts/backup.mjs`, `scripts/restore.mjs` |
| `BUG-023` | HIGH | Unified model-aware context builder (`buildUnifiedChatContext`) with reserves, safety margin, CJK awareness, 120k parser limit | `PASS_MOCKED` | `lib/engine/context-builder.ts`, `lib/engine/file-parser.ts`, `lib/engine/api/validation.ts` |
| `BUG-024` | MEDIUM | Explicit 40-page PDF truncation disclosure across parser, orchestrator limitations, and UI badge | `PASS_MOCKED` | `lib/engine/fetch/pdf-extractor.ts`, `lib/engine/file-parser.ts`, `lib/engine/orchestrator.ts`, `components/search/search-input.tsx` |
| `BUG-025` | MEDIUM | Added PNG/JPEG dimension (`<= 12000px`) & pixel (`<= 40MP`) validation before Tesseract OCR + concurrency semaphore | `PASS_MOCKED` | `lib/engine/file-parser.ts`, `tests/file-safety.test.ts` |
| `BUG-026` | MEDIUM | Enforced MIME/extension allowlists, byte caps, pixel caps, semaphore (worker-thread sandbox deferred) | `PASS_MOCKED` | `lib/engine/file-parser.ts`, `tests/file-safety.test.ts` |
| `BUG-027` | MEDIUM | Enforced persist-before-emit event sequencing, `emitTransient` fallback, chunked CRLF SSE client parsing | `PASS_MOCKED` | `lib/engine/run/events.ts`, `lib/engine/run/worker.ts`, `lib/engine/sse-client.ts` |
| `BUG-028` | LOW | Guarded mid-round resume FSM transitions in orchestrator & capped startup recovery retries at 2 | `PASS_MOCKED` | `lib/engine/orchestrator.ts`, `lib/engine/run/worker.ts`, `tests/startup-recovery.test.ts` |
| `BUG-029` | LOW | Added startup env Zod validation (`validateEngineEnv`) and `npm run diagnose` | `PASS_LIVE` | `lib/engine/config-schema.ts`, `instrumentation.ts`, `scripts/diagnose.mjs` |
| `BUG-031` | MEDIUM | Added route enumeration security test across all `/api/*` handlers | `PASS_MOCKED` | `tests/security-routes.test.ts` |
| `BUG-032` | HIGH | Added 30 adversarial citation tests and fixed quote offset/cross-source/multiplier/unit/year/topical gaps | `PASS_MOCKED` | `lib/engine/extract/evidence.ts`, `lib/engine/verify/citations.ts`, `lib/engine/verify/numerical.ts`, `tests/verification-adversarial.test.ts` |
| `BUG-036` | LOW | Enforced `Origin` vs `Host` and `Sec-Fetch-Site: cross-site` across proxy and API mutation guards | `PASS_MOCKED` | `proxy.ts`, `lib/engine/security/access.ts`, `tests/security-routes.test.ts` |
| `BUG-039` | LOW | Redacted raw query/quote/prompt keys below debug log level | `PASS_MOCKED` | `lib/engine/logger.ts` |
| `BUG-042` | LOW | Implemented `BEGIN IMMEDIATE` atomic daily quota reservation (`tryConsumeDailyQuota`) | `PASS_MOCKED` | `lib/engine/run/store.ts`, `lib/engine/budget/tracker.ts`, `tests/db-migrations-and-budgets.test.ts` |
| `BUG-043` | LOW | Surfaced dropped history turns and truncated attachment chunks in `ContextBudgetReport` & UI notice | `PASS_MOCKED` | `lib/engine/context-builder.ts`, `app/page.tsx`, `tests/context-and-streaming.test.ts` |

See `bug-resolution-register.json` for all `45` items including open/deferred findings.
