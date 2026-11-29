# 09. AI Provider Live Verification

- **OpenRouter**:
  - **Configuration**: `OPENROUTER_API_KEY` set in `.env.local` (`PASS_LIVE`).
  - **Live Completion**: `NOT_TESTED` (avoided external/billable API calls without explicit user authorization).
  - **Mocked Tests (`PASS_MOCKED`)**: `tests/health-and-providers.test.ts` verifies 429 free-model rotation, quota/billing distinction, SSE embedded error parsing, and `allowPaidModelFallback=false` enforcement.
- **NVIDIA NIM**:
  - **Configuration**: `NVIDIA_API_KEY` is empty in `.env` and `.env.local` (`BLOCKED`). Integration is optional; Chat and Deep Research run on OpenRouter alone when authorized.
  - **Mocked Tests (`PASS_MOCKED`)**: `tests/health-and-providers.test.ts` verifies 401/404/400/stream error classification without retry loops.
- **Provider Error Taxonomy (`ProviderErrorCode`)**: All 15 error codes covered via mocked unit suites.
