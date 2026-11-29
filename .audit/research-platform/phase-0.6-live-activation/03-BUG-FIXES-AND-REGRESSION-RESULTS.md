# 03. Confirmed Bug Fixes & Regression Results

## 1. Confirmed Bugs Discovered & Fixed in Phase 0.6
1. **`NEW-006` (HIGH — `PASS_LIVE`)**: Stale OpenRouter free model registry (`6` of `7` hardcoded `:free` IDs removed upstream), `shouldRotateFreeModel` excluding `openrouter/free`, `consumeProviderSSEStream` dropping resolved `parsed.model` and `usage.cost`, and `readSafeErrorSnippet` dropping `error.metadata.raw`.
   - **Files**: `lib/engine/config.ts`, `lib/engine/providers/openrouter.ts`, `lib/engine/providers/http-utils.ts`, `scripts/browser-e2e.mjs`, `scripts/live-integration.mjs`, `tests/context-and-streaming.test.ts`, `tests/health-and-providers.test.ts`.
2. **`NEW-007` (HIGH — `PASS_LIVE`)**: OpenRouter reasoning models consumed 100% of tight `max_tokens` budgets on internal thinking and returned `content: null`, silently passing as empty text. Added `reasoning.max_tokens` cap for tight/JSON/non-reasoning-tier calls and empty-content rejection (`INVALID_PROVIDER_RESPONSE`).
   - **Files**: `lib/engine/providers/openrouter.ts`, `lib/engine/providers/http-utils.ts`, `tests/health-and-providers.test.ts`.
3. **`NEW-008` (MEDIUM — `PASS_LIVE`)**: Planning follow-up refinements (e.g. `"Focus specifically on Cache-Control and ETag revalidation."`) missed `stayPatterns` in `heuristicTransition`, forcing unnecessary LLM transition classification. Expanded `stayPatterns` in `lib/engine/planning-workflow.ts` with regression test in `tests/chat-and-retrieval.test.ts`.
4. **`NEW-009` (MEDIUM — `PASS_MOCKED`)**: `parseCSV` in `lib/engine/file-parser.ts` passed `File` directly to `Papa.parse`, throwing `ReferenceError: FileReaderSync is not defined` outside browser DOM. Fixed via `await file.text()` and added CSV/JSON/MD fixture tests in `tests/file-safety.test.ts`.
5. **`NEW-010` (MEDIUM — `PASS_MOCKED`)**: `tests/security.test.ts` omitted `setResearchRepositoryForTest(":memory:")`, leaking test rate-limit buckets into `data/resagent.db`; `vitest.config.ts` default `forks` pool hit `ERR_IPC_CHANNEL_CLOSED` on Node `v26.4.0` teardown. Fixed via `:memory:` repo isolation and `pool: "threads"`.
6. **`BUG-035` (LOW — `PASS_MOCKED`)**: Added safe cursor pagination (`listRunsBySessionPage`, `?cursor=...&limit=...`, `nextCursor`, 400 validation on malformed cursors) in `lib/engine/run/store.ts`, `app/api/research/history/route.ts`, and `tests/security-routes.test.ts`.

## 2. Final Regression Gate Results
- `npm run typecheck`: `PASS_STATIC` (exit `0`)
- `npm run lint`: `PASS_STATIC` (exit `0`)
- `npm test`: `PASS_MOCKED` (`21/21` test files, `122/122` tests, exit `0`)
- `npm run build`: `PASS_STATIC` (exit `0`)
- `npm run diagnose`: `PASS_LIVE` (exit `0`, `data/resagent.db` `user_version=2`, `1` run, `60` events preserved)
- `npm run diagnose -- --strict --capability=chat`: `PASS_LIVE` (exit `0`)
- `npm run test:e2e`: `PASS_MOCKED` (exit `0`, `pageErrorsCount: 0`, `cspViolationsCount: 0`, `mobileHorizontalOverflow: false`)
- `node scripts/live-integration.mjs` (default opt-in guard): `PASS_LIVE` (exit `2`, blocked without `LIVE_TEST_AUTHORIZED=true`)
- `LIVE_TEST_AUTHORIZED=true node scripts/live-integration.mjs --mode=provider`: `PASS_LIVE` (exit `0`)
- `LIVE_TEST_AUTHORIZED=true node scripts/live-integration.mjs --mode=search`: `PASS_LIVE` (exit `0`)
- `LIVE_TEST_AUTHORIZED=true node scripts/live-integration.mjs --mode=infra`: `BLOCKED` (exit `1`, SearXNG & Crawl4AI `ECONNREFUSED`)
- Live Browser Chat & Planning Verification: `PASS_LIVE` (exit `0`)
