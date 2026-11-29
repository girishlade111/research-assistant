# 10. Normal Chat Verification

- **Execution Path**: `SearchInput` -> `POST /api/research` (`workflowMode="chat"`) -> `runSingleAgent` (`lib/engine/agent.ts`) -> optional lightweight web snippets (`executeDeepSearch`) -> `buildUnifiedChatContext` -> `generateAIResponse` -> SSE (`token`, `result`, `done`) -> `app/page.tsx`.
- **Verification Status**: `PASS_MOCKED` (`tests/chat-and-retrieval.test.ts` verifies chat skips Crawl4AI / 16-state orchestrator, honors selected model, preserves query on error, and does not mark failed streams completed).
- **Live Status**: `NOT_TESTED` (requires authorized live OpenRouter / NVIDIA call).
- **UI Operational Notice Added**: `app/page.tsx` surfaces amber notice when web search is offline while confirming normal chat remains operational.
