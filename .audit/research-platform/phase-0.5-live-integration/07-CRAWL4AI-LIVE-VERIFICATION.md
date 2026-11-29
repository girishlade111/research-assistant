# 07. Crawl4AI Live Verification

- **Live Execution Status**: `BLOCKED` (`http://127.0.0.1:11235` returned `ECONNREFUSED`; Docker unavailable).
- **Config & Adapter Inspection (`compose.yml`, `infrastructure/crawl4ai/configuration/config.yml`, `lib/engine/fetch/crawl4ai.ts`)**: `HTTP_PROXY`/`HTTPS_PROXY` pointed to `http://egress-proxy:3128` inside `research_internal` (`internal: true` Docker bridge). Adapter enforces `validateOutboundUrl`, `isAllowedByRobotsTxt`, per-domain rate limiting, `Retry-After` compliance, and `MAX_RESPONSE_BYTES = 10MB`.
- **Mocked Verification (`PASS_MOCKED`)**: `tests/crawler.test.ts` (4 tests), `tests/chat-and-retrieval.test.ts`, and `npm run test:e2e` (local HTTP `/crawl` fixture producing extracted markdown, metadata, and `Sources (1)` UI).
- **Required to Unblock**: Install/start Docker Desktop and run `npm run infra:up` to verify Chromium browser initialization inside `unclecode/crawl4ai:0.9.6`.
