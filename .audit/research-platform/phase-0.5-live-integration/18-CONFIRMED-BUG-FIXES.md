# 18. Confirmed Bug Fixes in Phase 0.5

See `bug-resolution-register.json` for all `45` original findings (`27` resolved, `7` partial, `10` open, `1` withdrawn) + `5` Phase 0.5 fixes (`NEW-001`..`NEW-005`, all resolved):

1. **`NEW-001` (HIGH, Resolved)**: `compose.yml` `egress-proxy` lacked loopback port `127.0.0.1:3128:3128` binding and `squid.conf` loopback client ACL for host Next.js dev/prod & `diagnose.mjs`.
2. **`NEW-002` (MEDIUM, Resolved)**: `lib/engine/run/worker.ts` `enqueueResearchJob` idempotency fall-through risked `SQLITE_CONSTRAINT_UNIQUE` crashes on non-cached DB runs.
3. **`NEW-003` (HIGH, Resolved)**: `lib/engine/security/access.ts` `getClientIp` trusted spoofable `X-Forwarded-For`/`X-Real-IP` headers by default; gated behind `RESEARCH_TRUST_PROXY_HEADERS=true`.
4. **`NEW-004` (LOW, Resolved)**: `lib/engine/logger.ts` `CONTENT_KEYS` expanded (`query`, `quote`, `passage`, `markdown`, `evidence`, `snippet`) and nested objects redacted below `debug`.
5. **`NEW-005` (LOW, Resolved)**: `lib/engine/file-parser.ts` switched image OCR to `Tesseract.createWorker` + `ocrTimeoutMs` + explicit `worker.terminate()`.
6. **`BUG-021` (MEDIUM, Resolved)**: Implemented idempotent `SIGTERM`/`SIGINT` graceful shutdown draining & checkpoint preservation (`worker.ts`, `orchestrator.ts`, `cancellation.ts`, `instrumentation.ts`).
7. **`BUG-008` (MEDIUM, Resolved)**: Wired headless Playwright `npm run test:e2e` into `.github/workflows/ci.yml`.
8. **`BUG-037` (MEDIUM, Resolved)**: Added **Resume research** UI action on interrupted non-terminal runs (`app/page.tsx`).
9. **`BUG-038` (MEDIUM, Resolved) & `BUG-045` (LOW, Partial)**: Disclosed external AI provider transmission and sensitive-data warning in UI footer.
10. **`BUG-011` (Partial), `BUG-026` (Partial), `BUG-030` (Partial)**: Aligned `.nvmrc`/`engines`/Node version diagnostics, isolated remote server PDF parsing in `worker_threads`, and added `aria-live`, `role="status"`, `role="alert"`, and `prefers-reduced-motion` support.
