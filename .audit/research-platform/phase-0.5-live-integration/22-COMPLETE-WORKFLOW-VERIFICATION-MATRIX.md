# 22. Complete 60-Item Workflow Verification Matrix

| # | Workflow | Status | Environment / Evidence |
|---|---|---|---|
| 01 | Repository baseline | `PASS_LIVE` | Git HEAD `8aee155`, clean diff |
| 02 | Runtime version compatibility | `PASS_LIVE` | `.nvmrc` `24`, `engines` `>=24 <27`, Node `v26.4.0` verified |
| 03 | Local application startup | `PASS_MOCKED` | App instrumentation & diagnostics checked |
| 04 | Production application startup | `PASS_MOCKED` | `next start` under `npm run test:e2e` |
| 05 | SQLite initialization | `PASS_LIVE` | Temp DBs + `data/resagent.db` `user_version=2` (`19` tables) |
| 06 | SQLite migrations using fixtures | `PASS_LIVE` | `tests/db-migrations-and-budgets.test.ts` + live `v2` upgrade |
| 07 | Backup and restore | `PASS_LIVE` | `scripts/backup.mjs` + `restore.mjs` (`8192` bytes, `ok`) |
| 08 | Docker CLI | `BLOCKED` | `docker => NOT_FOUND` on Windows host |
| 09 | Docker daemon | `BLOCKED` | Docker Desktop absent |
| 10 | Docker Compose configuration | `PASS_STATIC` | Fixed `egress-proxy` loopback port in `compose.yml` (`docker compose config` blocked) |
| 11 | SearXNG startup | `BLOCKED` | Docker unavailable |
| 12 | Live SearXNG query | `BLOCKED` | Port `8080` `ECONNREFUSED` |
| 13 | Crawl4AI startup | `BLOCKED` | Docker unavailable |
| 14 | Live Crawl4AI extraction | `BLOCKED` | Port `11235` `ECONNREFUSED` |
| 15 | Squid startup | `BLOCKED` | Docker unavailable |
| 16 | Squid egress enforcement | `PASS_MOCKED` | `squid.conf` audited + `tests/security-hardening.test.ts` |
| 17 | Direct crawler egress prevention | `PASS_MOCKED` | `tests/security.test.ts`, `tests/security-hardening.test.ts` |
| 18 | Academic search | `PASS_MOCKED` | `tests/pdf-and-academic.test.ts` |
| 19 | OpenRouter configuration | `PASS_LIVE` | Key detected in `.env.local` (redacted) |
| 20 | OpenRouter live response | `NOT_TESTED` | External/paid approval not granted |
| 21 | NVIDIA configuration | `BLOCKED` | `NVIDIA_API_KEY` empty |
| 22 | NVIDIA live response | `NOT_TESTED` | Credentials unset |
| 23 | Normal chat | `PASS_MOCKED` | `tests/chat-and-retrieval.test.ts` |
| 24 | Model selection | `PASS_MOCKED` | `tests/health-and-providers.test.ts` + `test:e2e` |
| 25 | Provider error handling | `PASS_MOCKED` | `tests/health-and-providers.test.ts` (15 error codes) |
| 26 | Streaming | `PASS_MOCKED` | `tests/context-and-streaming.test.ts`, `tests/worker-and-sse.test.ts` |
| 27 | Web search mode | `PASS_MOCKED` | `tests/search.test.ts`, `tests/chat-and-retrieval.test.ts` |
| 28 | Research plan mode | `PASS_MOCKED` | `tests/diagnostics-and-planning.test.ts` |
| 29 | Genuine deep research | `BLOCKED` | Requires SearXNG/Crawl4AI/Squid + live LLM |
| 30 | Research source acquisition | `PASS_MOCKED` | `tests/worker-and-sse.test.ts`, `tests/crawler.test.ts` |
| 31 | Evidence extraction | `PASS_MOCKED` | `tests/verification-adversarial.test.ts` |
| 32 | Claim verification | `PASS_MOCKED` | `tests/verification-adversarial.test.ts` |
| 33 | Numerical verification | `PASS_MOCKED` | `tests/verification-adversarial.test.ts` |
| 34 | Citation validation | `PASS_MOCKED` | `tests/citations.test.ts`, `tests/verification-adversarial.test.ts` |
| 35 | Final report quality gate | `PASS_MOCKED` | `tests/verification-and-worker.test.ts` |
| 36 | Markdown export | `PASS_MOCKED` | Verified in `npm run test:e2e` |
| 37 | PDF export | `PASS_MOCKED` | Verified in `npm run test:e2e` via `pdfjs-dist` |
| 38 | Research cancellation | `PASS_MOCKED` | `tests/worker-and-sse.test.ts` |
| 39 | Research resume | `PASS_MOCKED` | `tests/startup-recovery.test.ts`, `tests/shutdown-and-isolation.test.ts` + UI wiring |
| 40 | Research recovery after restart | `PASS_MOCKED` | `tests/startup-recovery.test.ts` |
| 41 | SSE reconnection | `PASS_MOCKED` | `tests/context-and-streaming.test.ts` (`Last-Event-ID`) |
| 42 | File upload | `PASS_MOCKED` | `tests/file-safety.test.ts` |
| 43 | PDF parsing | `PASS_MOCKED` | `tests/shutdown-and-isolation.test.ts`, `tests/context-and-streaming.test.ts` |
| 44 | DOCX parsing | `NOT_TESTED` | No live `mammoth` fixture test executed |
| 45 | Image OCR | `PASS_STATIC` | Refactored `Tesseract.createWorker` cleanup + PNG/JPEG dim check in `file-safety.test.ts` |
| 46 | Context budgeting | `PASS_MOCKED` | `tests/context-and-streaming.test.ts` |
| 47 | Parser timeout | `PASS_MOCKED` | `tests/shutdown-and-isolation.test.ts` (`timeoutMs: 1` worker termination) |
| 48 | Parser cleanup | `PASS_STATIC` | `worker.terminate()` on PDF worker & Tesseract worker |
| 49 | Graceful shutdown | `PASS_MOCKED` | `tests/shutdown-and-isolation.test.ts` |
| 50 | Authentication | `PASS_MOCKED` | `tests/security-hardening.test.ts`, `tests/security-routes.test.ts`, `test:e2e` |
| 51 | API protection | `PASS_MOCKED` | `tests/security-routes.test.ts` (`proxy.ts` + per-route) |
| 52 | Rate limiting | `PASS_MOCKED` | `tests/security-routes.test.ts` (`rate_limits` + spoofed IP resistance) |
| 53 | Privacy disclosure | `PASS_STATIC` | Footer notice in `app/page.tsx` + log redaction tests |
| 54 | Browser E2E | `PASS_MOCKED` | `npm run test:e2e` (`exit 0`, mobile `375px` clean) |
| 55 | TypeScript checks | `PASS_STATIC` | `npm run typecheck` (`exit 0`) |
| 56 | ESLint | `PASS_STATIC` | `npm run lint` (`exit 0`) |
| 57 | Unit and integration tests | `PASS_MOCKED` | `npm test` (`21/21` files, `119/119` tests) |
| 58 | Production build | `PASS_STATIC` | `npm run build` (`exit 0`) |
| 59 | CI configuration | `PASS_STATIC` | `.github/workflows/ci.yml` updated (`test:e2e` added) |
| 60 | Repository and data preservation | `PASS_LIVE` | `data/resagent.db` untouched (`1` run, `60` events) |
