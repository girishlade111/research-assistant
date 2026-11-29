# 23. Changed Files and Diff Summary (Phase 0.5)

Comparing Phase 0.5 baseline `f0e6ee52e22946036f6b91a1a1db111a37971e3b` to current HEAD `8aee15564d8f21e880015bfbd7d611b0c9f9e10c`: **36 files changed (`+2,168 / -149` lines)** including sanitized execution logs.

## Created Code, Scripts & Tests
- `.nvmrc` — Pins target Node.js LTS runtime (`24`).
- `lib/engine/fetch/pdf-worker-script.mjs` — Isolated `node:worker_threads` script executing `pdfjs-dist` with eval/font restrictions.
- `scripts/infra.mjs` — Repeatable `infra:check`, `infra:up`, `infra:down`, `infra:logs` runner with Docker/WSL/port diagnostics and bounded readiness polling.
- `scripts/live-integration.mjs` — Default-disabled (`LIVE_TEST_AUTHORIZED=true`), temp-DB live smoke harness.
- `tests/shutdown-and-isolation.test.ts` — 4 tests verifying graceful shutdown drain, idempotency fix (`NEW-002`), and worker-thread PDF extraction & termination timeout.
- `tests/diagnostics-and-planning.test.ts` — 3 tests verifying `--strict` failure mode, default-disabled `test:live`, and planning transition logic.

## Modified Application, Engine, Infra, CI & Test Files
- `package.json` — Added `"engines": { "node": ">=24 <27" }` and `infra:*` / `test:live` scripts.
- `.github/workflows/ci.yml` — Added mocked headless `npm run test:e2e` job after production build.
- `compose.yml` & `infrastructure/security/crawler-egress-policy/squid.conf` — Added loopback port `127.0.0.1:3128:3128` binding and loopback source ACL while keeping all egress deny rules (`NEW-001`).
- `next.config.ts` — Added `"pdfjs-dist"` to `serverExternalPackages`.
- `instrumentation.ts` — Registered idempotent `SIGTERM`/`SIGINT` graceful shutdown handlers.
- `lib/engine/config.ts` & `lib/engine/config-schema.ts` — Added `trustProxyHeaders` env flag and Node `>=24` runtime compatibility checks.
- `lib/engine/security/access.ts` — Prevented spoofed `X-Forwarded-For` / `X-Real-IP` lockout bypasses unless `trustProxyHeaders=true` (`NEW-003`).
- `lib/engine/logger.ts` — Expanded non-debug content key & nested redaction (`NEW-004`).
- `lib/engine/fetch/pdf-extractor.ts` — Routed remote PDF parsing through bounded `node:worker_threads` slots with heap caps and `worker.terminate()` timeouts (`BUG-026`).
- `lib/engine/file-parser.ts` — Replaced shared `Tesseract.recognize` with `createWorker` + `ocrTimeoutMs` + explicit `worker.terminate()` (`NEW-005`).
- `lib/engine/run/cancellation.ts`, `lib/engine/run/worker.ts`, `lib/engine/orchestrator.ts` — Implemented graceful shutdown pause/drain without false `CANCELLED`/`FAILED` transitions (`BUG-021`) and fixed `enqueueResearchJob` idempotency fall-through (`NEW-002`).
- `lib/engine/types.ts`, `app/page.tsx`, `app/globals.css` — Added `resumable` message support, **Resume research** button (`BUG-037`), `/api/health` capability readiness notice, external AI disclosure footer (`BUG-038`/`BUG-045`), `aria-live="polite"` / `role="alert"`, and `prefers-reduced-motion` (`BUG-030`).
- `scripts/diagnose.mjs` — Added `--strict`, `--capability=...`, dependency status taxonomy, and Node LTS alignment reporting.
- `tests/security-routes.test.ts` — Added XFF lockout spoof resistance and nested logger redaction tests.
