# 09. Complete Test & Verification Results

All automated checks below were executed after all application code edits completed (`2026-11-29T12:25Z`):

## Static & Build Gates

| Command | Exit Code | Notes |
|---|---|---|
| `npm run typecheck` | `0` | Zero TypeScript errors (`tsc --noEmit`) |
| `npm run lint` | `0` | Zero ESLint errors or warnings |
| `npm run build` | `0` | Clean Next.js `16.2.4` Turbopack production build (`16` routes + `ƒ Proxy`), `13.2s` compile + `10.8s` TypeScript |

## Vitest Automated Suite (`npm test`)

- **Result**: `19` test files passed (`19/19`), `111` tests passed (`111/111`), `6.76s` total duration, `exitCode = 0` (`PASS_MOCKED`).

| Test File | Tests Passed | Duration | Origin |
|---|---|---|---|
| `tests/verification-adversarial.test.ts` | `30` | `50ms` | Phase 0 Added |
| `tests/context-and-streaming.test.ts` | `7` | `1196ms` | Phase 0 Added |
| `tests/db-migrations-and-budgets.test.ts` | `6` | `407ms` | Phase 0 Added |
| `tests/startup-recovery.test.ts` | `5` | `175ms` | Phase 0 Added |
| `tests/health-and-providers.test.ts` | `5` | `149ms` | Phase 0 Added |
| `tests/file-safety.test.ts` | `4` | `44ms` | Phase 0 Added |
| `tests/security-routes.test.ts` | `4` | `120ms` | Phase 0 Added |
| `tests/chat-and-retrieval.test.ts` | `3` | `1635ms` | Phase 0 Added |
| `tests/verification-and-worker.test.ts` | `7` | `455ms` | Baseline |
| `tests/search.test.ts` | `7` | `5088ms` | Baseline |
| `tests/security.test.ts` | `6` | `91ms` | Baseline |
| `tests/engine.test.ts` | `6` | `28ms` | Baseline |
| `tests/crawler.test.ts` | `4` | `536ms` | Baseline |
| `tests/worker-and-sse.test.ts` | `4` | `140ms` | Baseline |
| `tests/security-hardening.test.ts` | `4` | `124ms` | Baseline |
| `tests/pdf-and-academic.test.ts` | `3` | `1588ms` | Baseline |
| `tests/budget.test.ts` | `2` | `11ms` | Baseline |
| `tests/citations.test.ts` | `2` | `11ms` | Baseline |
| `tests/frontend-regression.test.ts` | `2` | `7ms` | Baseline |

## Portable Browser E2E (`npm run test:e2e`)

- **Command**: `node scripts/browser-e2e.mjs` -> `exitCode = 0` (`PASS_MOCKED`)
- **Test Setup**: Launches production `next start` against a temporary SQLite DB, operator auth secret, local HTTP mock server for SearXNG (`/search`) and Crawl4AI (`/crawl`), `NVIDIA_API_KEY` placeholder (`OPENROUTER_API_KEY` cleared), headless Chrome (`1280x800` desktop & `375x812` mobile).
- **Verified Checks**: Landing page load, operator login dialog unlock (`POST /api/auth/session`), Model Selector dropdown, Web Search toggle `aria-pressed`, end-to-end research submit -> SSE streaming -> `Sources (1)` badge & drawer verification, reload & persisted sidebar history inspection, `.md` download validation, real `.pdf` export parsing via `pdfjs-dist`, `/privacy-policy` & `/about-us` navigation, mobile overflow check (`mobileHorizontalOverflow=false`), zero page errors (`pageErrorsCount=0`), zero CSP violations (`cspViolationsCount=0`), expected `1` unauthenticated pre-login console error (`consoleErrorsCount=1`).

## Live CLI & Diagnostic Runs

- `npm run diagnose`: `exitCode = 0` (`PASS_LIVE` for config, SQLite `19` tables/`userVersion=2`, Chrome binary; external services `ECONNREFUSED`).
- Synthetic SQLite Backup & Restore (`node scripts/backup.mjs` + `node scripts/restore.mjs`): `exitCode = 0`, `8192` bytes, `integrity_check=ok`, restored row verified (`PASS_LIVE`).
