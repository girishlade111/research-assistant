# 06. SearXNG Live Verification

- **Live Execution Status**: `BLOCKED` (`http://127.0.0.1:8080` returned `ECONNREFUSED` because Docker/SearXNG container cannot run locally).
- **Config Inspection (`infrastructure/searxng/settings.yml`)**: Formats `html` and `json` enabled, `duckduckgo`, `wikipedia`, `arxiv`, `github`, `stackoverflow`, `mdn`, `wikidata` engines configured, `limiter: true`, `public_instance: false`.
- **Mocked Verification (`PASS_MOCKED`)**: `tests/search.test.ts` (7 tests) and `tests/chat-and-retrieval.test.ts` verified query encoding, schema normalization, invalid JSON/HTML rejection, timeout handling, and explicit `isDegradedSearch` reporting (`tests/search.test.ts` + `npm run test:e2e` local HTTP `/search` fixture).
- **Required to Unblock**: Install/start Docker Desktop and run `npm run infra:up` + `LIVE_TEST_AUTHORIZED=true npm run test:live`.
