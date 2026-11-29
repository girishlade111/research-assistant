# ResAgent — Phase 2: Unified AI Core Report

- **Status**: `COMPLETE`
- **Development Mode**: `FAST_TRACK`
- **Base HEAD**: `fa8b10e0a61278ac0ddc81482fc64281297ce857` (zero commits/pushes made)
- **Existing User DB (`data/resagent.db`)**: Preserved untouched (`user_version = 2`, `1` run, `60` events)

## 1. Unified AI Core Modules Implemented
- **Unified Provider Gateway & Adapters (`lib/engine/providers/`)**:
  - `gateway.ts` & `index.ts`: Common `ProviderGateway` implementing `AIProviderAdapter` across 15 providers (`openrouter`, `nvidia`, `openai`, `anthropic`, `gemini`, `deepseek`, `groq`, `mistral`, `together`, `xai`, `cerebras`, `huggingface`, `ollama`, `lmstudio`, `custom_openai`).
  - `openai-compat.ts`: Shared OpenAI-compatible transport (normalized multimodal messages, streaming SSE, tool calls, usage, model discovery, retry/error classification).
  - `anthropic.ts`: Dedicated Anthropic Messages API adapter (`x-api-key`, `anthropic-version: 2023-06-01`, system blocks, image base64 mapping, streaming deltas, tool_use, model discovery).
  - `gemini.ts`: Dedicated Google Gemini Generative Language API adapter (`x-goog-api-key` header, `inlineData` images/audio, `functionDeclarations`, SSE streaming, model discovery).
  - `endpoints.ts`: SSRF/DNS validation (`validateOutboundUrl`) plus fail-closed `RESEARCH_ALLOWED_LOCAL_MODEL_HOSTS` allowlist for local/private hosts.
- **Secure BYOK & Provider Management (`lib/engine/security/secrets.ts`, `lib/engine/providers/repository.ts`)**:
  - AES-256-GCM credential encryption with random 12-byte nonces, HKDF key derivation from server `RESEARCH_ENCRYPTION_KEY`, versioned envelopes (`v1`), and AAD binding (`ownerScope:providerId`). Fails closed when encryption key is missing while keeping env-based keys functional.
- **Dynamic Model Registry & Intelligent Routing (`lib/engine/models/registry.ts`, `lib/engine/routing/router.ts`)**:
  - Seed catalog + TTL-cached discovery (`model_catalog_cache`) + custom model registration + search/filters (`provider`, `freeOnly`, `vision`, `tools`). Uses `UNKNOWN` when metadata is missing and never treats `:free` in an ID as free without `0/0` pricing verification.
  - Task- and capability-aware router supporting `manual`, `auto`, `fast`, `balanced`, `reasoning`, `free_only`, rejecting text-only manual selections for vision inputs and enforcing server-side paid fallback protection.
- **Advanced Conversations, Prompts, Multimodal, Context & Usage**:
  - Schema migration v4 (`phase2_unified_ai_core`): `provider_configs`, `model_catalog_cache`, `prompt_templates`, `conversation_attachments`, `ai_usage_records`, and additive branching/instruction columns on `conversations` and `conversation_messages`.
  - Non-destructive message editing & response regeneration branching (`editMessageAndBranch`, `prepareRegenerateBranch`, `switchBranch`, `listBranches`), `duplicateConversation`, `exportConversation` (Markdown/JSON).
  - Prompt library (`lib/engine/prompts/repository.ts`) with 12 built-in categories, custom template CRUD, `{{variable}}` substitution, and server-authoritative `assembleSystemInstructions`.
  - Multimodal attachments (`lib/core/attachments.ts`, `lib/engine/file-parser.ts`, `lib/engine/attachments/ooxml.ts`, `lib/engine/attachments/repository.ts`): native image preview + base64 payloads, disclosed `+OCR` fallback, bounded `.xlsx`/`.pptx` OOXML XML extraction, and explicit `PARTIAL`/`UNSUPPORTED` deferred envelopes for audio/video.
  - Updated `buildUnifiedChatContext` accounting for multimodal image tokens, reasoning budgets, and tool schema overhead; updated `SqliteUsageRepository` distinguishing actual, estimated, and unknown costs (`unknownCostCount`).
- **API Endpoints & UI Integration**:
  - Added `/api/providers{,/[id],/[id]/test}`, `/api/models{,/refresh,/custom}`, `/api/prompts{,/[id]}`, `/api/attachments{,/[id]}`, `/api/usage`, `/api/conversations/[id]/{duplicate,export,branch,messages/[messageId]}`; updated `/api/research` and `/api/openapi.json` (`0.3.0-phase2`).
  - Upgraded `ModelSelector`, `SettingsDialog` (5 tabs), `ProvidersPanel`, `PromptLibraryDialog`, `SearchInput` (image previews, `+OCR`, multimodal formats), `ChatMessageBubble` (edit & branch, retry, requested vs resolved model, cost display), `Sidebar` (duplicate, export, archive/restore tabs), `useAiPlatform`, `useConversations`, and `useChatSession`.

## 2. Lightweight Verification Results
- `npm run typecheck`: `PASS` (`tsc --noEmit` exit `0`)
- `npm run lint`: `PASS` (`eslint` exit `0`, 0 errors, 0 warnings)
- Focused Vitest (`phase2-unified-ai-core.test.ts`, `phase1-foundation.test.ts`, `db-migrations-and-budgets.test.ts`, `security-routes.test.ts`, `worker-and-sse.test.ts`): `PASS` (`5/5` files, `25/25` tests)
- `npm run build`: `PASS` (`next build` exit `0`, all 35 routes compiled in `12.1s` + `10.3s` TS)
- Isolated Temp-DB Smoke Check (`next start`, zero external AI/Docker calls): `PASS` (`authStatus: 200`, `homeStatus: 200`, `provHint: "...9876"`, `modelCount: 30`, `promptVars: ["topic"]`, `attState: "READY"`, `usageReqs: 0`, `openApiVer: "0.3.0-phase2"`, `userDb: { userVersion: 2, runs: 1 }`)
