# 01. Live AI Provider, Normal Chat & Planning Results

## 1. OpenRouter Catalog & Configuration Audit
- **Endpoint**: `https://openrouter.ai/api/v1/models` (live check returned `475` models, `13` strictly zero-priced with `pricing.prompt === "0"` and `pricing.completion === "0"`).
- **Paid Fallback Enforcement**: `RESEARCH_ALLOW_PAID_MODEL_FALLBACK=false` in `.env.local` and enforced in `lib/engine/config.ts` (`resolveStageModelChain`).
- **Registry Drift Discovered**: `meta-llama/llama-3.3-70b-instruct:free`, `nvidia/nemotron-3-super-120b-a12b:free`, `openai/gpt-oss-120b:free`, `qwen/qwen3-coder:free`, `z-ai/glm-4.5-air:free`, and `minimax/minimax-m2.5:free` were absent from OpenRouter's live directory. All replaced with verified strictly zero-priced models.

## 2. Minimal Live AI Smoke Tests (`PASS_LIVE`)
- **Primary Verified Completion (`scripts/live-integration.mjs --mode=provider`)**:
  - **Requested Model**: `baidu/ernie-5.5-flash-preview:free`
  - **Returned Model**: `baidu/ernie-5.5-flash-preview:free`
  - **HTTP Status**: `200`
  - **Total Latency**: `3642 ms`
  - **Usage**: `prompt_tokens: 33`, `completion_tokens: 119`, `total_tokens: 152`, `reasoning_tokens: 79`
  - **Provider Cost**: `$0` (`usage.cost: 0`)
  - **Excerpt**: `"HTTP caching stores copies of web resources so future requests can be served faster without contacting the origin server. It uses headers like Cache-Control, Expires, and ETag to control freshness and"`
- **Auto-Router Verification**:
  - **Requested Model**: `openrouter/free`
  - **Returned Model**: `recursive/flint-v1.0:free`
  - **HTTP Status**: `200`, **TTFB**: `3872 ms`, **Total Latency**: `4548 ms`
  - **Usage**: `prompt_tokens: 10`, `completion_tokens: 157`, `total_tokens: 167`, `reasoning_tokens: 141`
  - **Provider Cost**: `$0`
- **Transient Upstream Rate-Limit & Reasoning Findings**:
  - `google/gemma-4-31b-it:free` and `google/gemma-4-26b-a4b-it:free` returned HTTP `429` (`upstream_provider_shared_pool` on Google AI Studio).
  - Uncapped reasoning models (`nvidia/nemotron-3.5-lightning:free`, `nvidia/nemotron-3.5-super-vl:free`, `liquid/lfm-3-1.7b:free`) consumed `100%` of tight `192–256` token caps on internal reasoning, motivating `NEW-007`.

## 3. Live Normal Chat Verification in Real Browser (`PASS_LIVE`)
Executed against compiled production `next start` with isolated temp SQLite DB, `NVIDIA_API_KEY=""`, `RESEARCH_ENABLE_WEB=false`, and unreachable Docker ports (`59991`–`59993`):
- **Health without Docker**: `GET /api/health` returned `200`, `status: "degraded"`, `readiness: true`, `capabilities: { chat: true, corpus: true, search: false, deepResearch: false, fileProcessing: true }`.
- **Operator Auth**: Prompted on 401; unlocked session with `RESEARCH_ACCESS_SECRET`.
- **Model Selection & Search Toggle**: Selected `ERNIE 5.5 Flash (Free)`; toggled `Search` OFF (`aria-pressed="false"`).
- **Turn 1 Streamed Chat**: Prompted `"Reply in one concise sentence with the exact token ALPHA42: what is an HTTP ETag?"`. Rendered `"ALPHA42: An HTTP ETag is a validator token used for caching and conditional requests to identify a specific version of a resource."` with badge `ernie-5.5-flash-preview:free · 2.0s`.
- **Turn 2 Follow-up Context**: Correctly recalled `ALPHA42`.
- **Refresh & History Restore**: Reloaded page and restored thread from sidebar.
- **Stop Generation**: Triggered `Stop generating` mid-stream (`CLICKED_STOP`); composer recovered cleanly.
- **Error Presentation**: Oversized `4050`-char prompt surfaced `role="alert"` (`"Query too long"`).
- **Runtime Diagnostics**: `pageErrors: []`, `cspViolations: []`.

## 4. Live Research Planning Verification (`PASS_LIVE`)
- Switched mode selector from `Chat` to `Plan`.
- Turn 1 (`"Help me plan a research report on HTTP caching directives."`) produced structured plan (`Research Objective`, `Research Roadmap`, `Methodology`).
- Turn 2 (`"Focus specifically on Cache-Control and ETag revalidation."`) stayed in planning mode without calling Deep Research (`deepResearchRunsTriggered: 0` verified in SQLite `research_runs`).
