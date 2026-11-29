# 05. AI Providers, Chat Workflow & Search/Crawl Status

## Provider Error Normalization & Model Escalation Guard (`BUG-015`)

- `lib/engine/errors.ts`: Added `ProviderErrorCode` enum covering `MISSING_CONFIGURATION`, `INVALID_API_KEY`, `INSUFFICIENT_CREDITS`, `RATE_LIMITED`, `QUOTA_EXCEEDED`, `MODEL_UNAVAILABLE`, `CONTEXT_LENGTH_EXCEEDED`, `MALFORMED_STREAM`, `STREAM_INTERRUPTED`, `TIMEOUT`, `DNS_FAILURE`, `CONNECTION_REFUSED`, `TLS_ERROR`, `HTTP_ERROR`, `UNKNOWN_PROVIDER_ERROR`.
- `lib/engine/providers/http-utils.ts`, `nvidia.ts`, `openrouter.ts`: Implemented safe redacted error snippet extraction (`readSafeErrorSnippet`), HTTP status + body classification (`classifyProviderHttpError`), `Retry-After` parsing (`parseRetryAfterMs`), embedded SSE `error` payload detection & `STREAM_INTERRUPTED` checks (`consumeProviderSSEStream`), and injectable `fetchFn` on `LLMRequestOptions` for deterministic unit testing.
- `lib/engine/providers/index.ts`: Ensured `resolveStageModelChain` never silently escalates to paid fallback models when `allowPaidFallback === false`.

## Normal Chat vs. Deep Research Separation

- `app/api/research/route.ts`: Fixed routing condition to `isDeepResearchRun = workflowMode === "research"`, so standard Chat + Web Search uses `runSingleAgent` (`lib/engine/agent.ts`) lightweight snippet retrieval instead of launching the 16-state crawler orchestrator or blocking when Crawl4AI is down.
- `app/page.tsx`: Added submission lock (`submittingRef`), client `idempotencyKey`, query restoration if a stream fails before receiving tokens, persistent error status instead of marking failed streams completed, and `/api/research/:id` metadata inspection when loading history items.

## Search & Crawl Error Handling

- `lib/engine/search/searxng.ts`: Distinguishes invalid JSON payloads from transport failures and surfaces degraded status explicitly.
- `lib/engine/fetch/crawl4ai.ts`: Honors `Retry-After` via abort-aware `sleepWithAbortSignal` and normalizes timeout failures.

## Live vs. Mocked Verification Status

- **Verified via Mocks (`PASS_MOCKED`)**: `tests/health-and-providers.test.ts` (5 tests), `tests/chat-and-retrieval.test.ts` (3 tests), `tests/search.test.ts` (7 tests), `tests/crawler.test.ts` (4 tests), and `npm run test:e2e` against local HTTP mock SearXNG + Crawl4AI fixture.
- **Not Verified Live (`BLOCKED` / `NOT_TESTED`)**: Live SearXNG (`:8080`), Crawl4AI (`:11235`), Squid (`:3128`) are `BLOCKED` by absent Docker Engine on host; live NVIDIA NIM (`NVIDIA_API_KEY` empty) and live OpenRouter API calls (`OPENROUTER_API_KEY` configured, paid calls not authorized) are `NOT_TESTED`.
