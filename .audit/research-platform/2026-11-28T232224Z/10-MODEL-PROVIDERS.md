# 10 — Model Providers

## Topology

Two OpenAI-compatible providers, one client shape.

| Provider | Base URL | Role | Auth |
| --- | --- | --- | --- |
| NVIDIA NIM | `https://integrate.api.nvidia.com/v1` | primary, higher quality | `NVIDIA_API_KEY` |
| OpenRouter | `https://openrouter.ai/api/v1` | fallback, free tier | `OPENROUTER_API_KEY` |

`VERIFIED_STATIC` (`config.ts:12-13`, `providers/nvidia.ts`, `providers/openrouter.ts`).

## Registered models

### NVIDIA (`provider: "nvidia"`)

| ID | Class |
| --- | --- |
| `moonshotai/kimi-k2-thinking` | reasoning |
| `deepseek-ai/deepseek-v3.2` | general |
| `mistralai/mistral-large-3-675b-instruct-2512` | general |
| `qwen/qwen3-coder-480b-a35b-instruct` | coding |
| `abacusai/dracarys-llama-3.1-70b-instruct` | fast |
| `nvidia/nemotron-3-super-120b-a12b` | reasoning |
| `z-ai/glm4.7` | general |
| `minimaxai/minimax-m2.7` | fast |

### OpenRouter free tier (`provider: "openrouter"`)

| ID | Class |
| --- | --- |
| `nvidia/nemotron-3-super-120b-a12b:free` | reasoning |
| `meta-llama/llama-3.3-70b-instruct:free` | general |
| `openai/gpt-oss-120b:free` | general |
| `qwen/qwen3-coder:free` | coding |
| `google/gemma-4-31b-it:free` | fast |
| `z-ai/glm-4.5-air:free` | fast |
| `minimax/minimax-m2.5:free` | fast |

`VERIFIED_STATIC` — `Select-String 'id: "'` on `config.ts`. These are the only model IDs the code can resolve. Any model named in docs but absent here is inert (see 41).

## Stage-based routing

`resolveStageModelChain(stage, selectedModelId, intent, apiKeys, allowPaidFallback)`:

1. If the user selected a model and it is usable, prefer it.
2. **Lightweight stages** (`intent`, `query_generation`, `extraction`, `reflection`, `verification`): prefer a free fast model — `llama-3.3-70b-instruct:free` → `glm-4.5-air:free` when OpenRouter is configured, else `minimax-m2.7` → `glm4.7`.
3. **Planning**: `llama-3.3-70b-instruct:free` (OpenRouter) or `nemotron-3-super-120b-a12b` (NVIDIA).
4. Otherwise, build the base chain from the user model + intent, then append stage preference and dedupe.
5. Filter to providers with a configured key.
6. Append paid models only when `allowPaidFallback` is true.

`VERIFIED_STATIC`.

This is a **cost-aware router**: cheap models do cheap work. It is not a quality-aware router — there is no measured accuracy per stage.

## Fallback behavior

| Condition | Behavior |
| --- | --- |
| 429 / 402 on OpenRouter | rotate to the next free model in the chain |
| 5xx / timeout | retry same model (`RETRY_CONFIG`: 2 retries, 600 ms base, 4 s cap) |
| All free models exhausted | paid fallback only if enabled, else stage fails |
| No keys configured | API returns 503 before run creation |

`VERIFIED_STATIC`.

## Client implementation

`providers/index.ts` (225) is the façade: `callModel`, `checkProvidersConfig`, model resolution. `nvidia.ts` (278) and `openrouter.ts` (332) implement transport, streaming, JSON-mode handling, error mapping.

Notable details:

- OpenAI-compatible `chat/completions` payload for both providers.
- `supports_json_mode` per model; when false, the client falls back to prompt-enforced JSON plus extraction.
- Token accounting uses `usage` from the response when present; otherwise estimates with `charsPerTokenConservative = 3.5`.
- Timeouts bounded by `RESEARCH_LLM_TIMEOUT_MS`.

`VERIFIED_STATIC`.

## Cost model

Registry carries `cost_per_1m_input`, `cost_per_1m_output`, `tier`, `cost_priority`. Free tier is `0/0`. `budget/tracker.ts` multiplies tokens by these rates to produce `maxEstimatedCostUsd` enforcement. `VERIFIED_STATIC`.

## Weaknesses

1. **Free-tier dependency** — see BUG-015. Rotation mitigates but does not remove upstream rate limits.
2. **No provider-level circuit breaker.** A dead provider is retried per call rather than short-circuited for the run.
3. **No measured model quality.** Stage routing is heuristic. `benchmark/harness.ts` could produce this data but is not run in CI.
4. **No prompt caching.** Long system prompts are re-sent per call; a cache-aware provider path would cut input tokens materially.
5. **Model IDs are hardcoded.** A provider deprecation requires a code change and redeploy. No remote config.
6. **`contextWindow: 32768` is a global constant** (`TOKEN_LIMITS`) even though several registered models support far more. Conservative, but leaves capacity unused.

## Security notes

- API keys are read from env at call time (`getApiKeysFromEnv`), never persisted, never logged.
- Provider errors are mapped through `errors.ts`; raw upstream bodies are not echoed to the client.
- Prompt-injection defense (`security/prompt-defense.ts`) wraps untrusted crawled content before it reaches the model.

`VERIFIED_STATIC`.
