# 11. Web Search Verification

- **Actual Behavior in Chat Mode**: When `webSearchEnabled=true` and `mode !== "corpus"`, `runSingleAgent` (`lib/engine/agent.ts`) executes `executeDeepSearch` (`maxResults=5`) to retrieve **search snippets + academic metadata only** (never launches Crawl4AI full-page browser crawling). When SearXNG is unreachable, `chatLimitations` logs unavailability and falls back cleanly without breaking chat.
- **Mocked Verification (`PASS_MOCKED`)**: `tests/search.test.ts` (7 tests) + `tests/chat-and-retrieval.test.ts` + `npm run test:e2e`.
- **Live Verification**: `BLOCKED` (SearXNG unreachable on port `8080`).
