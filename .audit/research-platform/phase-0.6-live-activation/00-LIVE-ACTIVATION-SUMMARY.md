# 00. Phase 0.6 Live Activation Summary

- **Overall Status**: `TRACK_A_COMPLETE_TRACK_B_BLOCKED`
- **Repository / Branch**: `research-agent` (`master`)
- **Starting HEAD**: `2d6df72d522400186b1a5099a83a8b223ad704cb`
- **Ending HEAD**: `2d6df72d522400186b1a5099a83a8b223ad704cb` (no commits or pushes executed)
- **Track A (Live AI Provider & Normal Chat)**: `COMPLETE` (`PASS_LIVE`)
- **Track B (Docker, SearXNG, Crawl4AI, Squid & Live Deep Research)**: `BLOCKED` (Docker Desktop installation and Windows/WSL feature changes declined by user in Consolidated Approval Gate)

## Key Verified Outcomes
1. **Live OpenRouter Catalog Audit & Registry Repair (`NEW-006`)**: Queried `https://openrouter.ai/api/v1/models` (`475` total models, `13` strictly zero-priced). Discovered `6` of `7` hardcoded `:free` model IDs in `lib/engine/config.ts` and `lib/engine/providers/openrouter.ts` were missing/decommissioned upstream. Replaced them with active strictly zero-priced models (`openrouter/free`, `baidu/ernie-5.5-flash-preview:free`, `google/gemma-4-31b-it:free`, `google/gemma-4-26b-a4b-it:free`, `nvidia/nemotron-3.5-super-vl:free`, `nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3-ultra-550b-a55b:free`, `recursive/flint-v1.0:free`).
2. **Reasoning Budget & Empty-Content Guard (`NEW-007`)**: Live testing showed reasoning models (`nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3.5-super-vl:free`, `liquid/lfm-3-1.7b:free`) consuming 100% of tight `max_tokens` budgets in `reasoning` with `content: null`. Added `reasoning.max_tokens` caps on tight/JSON/non-reasoning-tier calls, rejected empty `content` as `INVALID_PROVIDER_RESPONSE` so rotation triggers, and updated SSE parsing to capture resolved `parsed.model` and `usage.cost`.
3. **Live Provider Smoke Test (`PASS_LIVE`)**:
   - `baidu/ernie-5.5-flash-preview:free`: HTTP `200`, `152` tokens (`33` prompt / `119` completion / `79` reasoning), `3642ms` total latency, `$0.00` cost.
   - `openrouter/free` -> `recursive/flint-v1.0:free`: HTTP `200`, `167` tokens (`10` prompt / `157` completion / `141` reasoning), `3872ms` TTFT / `4548ms` total latency, `$0.00` cost.
4. **Live Browser Normal Chat & Planning (`PASS_LIVE`)**: Ran real `next start` against an isolated temp SQLite DB with Docker ports deliberately unreachable (`59991`–`59993`) and `NVIDIA_API_KEY=""`. Verified operator authentication, model selection (`ERNIE 5.5 Flash (Free)`), Search OFF, streamed response (`ALPHA42`, `2.0s`), multi-turn context retention, refresh + sidebar history restore, mid-stream stop + composer recovery, 2-turn planning refinement (`deepResearchRunsTriggered: 0`), and `400` validation alert rendering (`pageErrors: []`, `cspViolations: []`).
5. **Academic Search Smoke Tests (`PASS_LIVE`)**: `scripts/live-integration.mjs --mode=search` verified live `200 OK` responses from `arXiv` (2 entries), `Crossref` (2 works), and `OpenAlex` (2 works).
6. **Independent Phase 1 Fixes & Regression Gates**: Fixed `planning-workflow.ts` refinement patterns (`NEW-008`), `parseCSV` `FileReaderSync` crash (`NEW-009`), `tests/security.test.ts` DB isolation + `vitest.config.ts` `threads` pool (`NEW-010`), and added cursor pagination on `GET /api/research/history` (`BUG-035`). All regression gates pass (`typecheck`, `lint`, `21/21` test files / `122/122` tests, `next build`, `diagnose`, `diagnose --strict --capability=chat`, `test:e2e`).
