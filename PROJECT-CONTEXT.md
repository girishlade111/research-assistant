# ResAgent — Project Architecture Context (Post Phase 3)

This file summarizes the actual implemented architecture of **ResAgent** in the current repository.

## Core Stack (`IMPLEMENTED`)
- **Frontend**: Next.js 16.2.4 (App Router, Turbopack), React 19.2.4, TypeScript 5.9.3, Tailwind CSS 4, Base UI, Framer Motion, React Markdown. Modular hooks (`use-app-settings`, `use-ai-platform`, `use-conversations`, `use-chat-session`, `use-research-workspace`, `use-cache`) and UI components (`chat/*`, `research/*`, `settings/settings-dialog`, `settings/providers-panel`, `prompts/prompt-library-dialog`, `search/*`, `layout/sidebar`).
- **Shared Core & Contracts (`lib/core/`)**: Browser-safe contracts (`contracts.ts`), Phase 3 research presets/plan/task/workspace types (`research.ts`), Zod schemas (`validation.ts`), attachment capability registry (`attachments.ts`), and centralized capability registry (`capabilities.ts`).
- **Unified AI Provider Gateway (`lib/engine/providers/`)**: 15 supported provider configurations via `ProviderGateway`, SSRF + local allowlist base URL validation, AES-256-GCM BYOK encryption, dynamic model catalog, capability/cost-aware router, prompt templates, tool registry guard, and token/cost usage ledger.
- **Advanced Deep Research (`lib/engine/research/`, `lib/engine/report/`, `lib/engine/orchestrator.ts`)**:
  - 9 presets (`quick`, `standard`, `deep`, `exhaustive`, `academic`, `technical`, `document`, `comparative`, `custom`) + server-clamped budget bounds.
  - Non-blocking research intake & clarification (`intake.ts`), editable versioned plan drafts with DAG acyclicity checks & immutable approval snapshots (`plans-repository.ts`), bounded parallel task waves (`task-graph.ts`).
  - Cooperative pause/resume (`PAUSED` state), failed task retry, domain include/exclude filtering, stage-specific model routing, source bookmarking & exclusion invalidation (`workspace-repository.ts`), SSRF-validated manual URL addition, report version history & section regeneration (`versions-repository.ts`, `formatter.ts`), evidence-grounded follow-up & linked continuation runs (`followup.ts`), and formula-safe exports (`exports.ts`: Markdown, escaped HTML, JSON, CSV sources/evidence/claims, BibTeX, RIS).
- **Persistence & Worker**: Node.js `node:sqlite` (`LATEST_SCHEMA_VERSION = 5`: adds `research_plan_drafts`, `research_tasks`, `research_annotations`, `research_report_versions`, and Phase 3 `research_runs` columns), WAL-safe backup/restore, background worker, startup recovery, SSE replay, and non-destructive conversation branching.
- **HTTP API Surface**: Auth, health, capabilities, settings, `/api/providers*`, `/api/models*`, `/api/prompts*`, `/api/attachments*`, `/api/usage`, `/api/conversations*`, `/api/research{,/presets,/intake,/plans*,/history,/[id]*}`, `/api/openapi.json` (`0.4.0-phase3`, 47 compiled Next.js routes).

## Feature Status Matrix
- **Live-Verified (`PASS_LIVE` prior / existing)**: OpenRouter zero-priced completions & SSE streaming, normal chat without Docker, multi-turn context, planning mode, arXiv/Crossref/OpenAlex academic search.
- **Implemented & Automated-Test-Verified (Mocked/Temp-DB)**: All Phase 1–3 APIs, SQLite schema v5 migrations, BYOK encryption, branching conversations, research intake & clarification, plan approval governance, DAG execution waves, approved-plan orchestration, source exclusion invalidation, report versioning, safe CSV/BibTeX/RIS exports, OpenAPI `0.4.0-phase3`.
- **Implemented, Live Verification Deferred (`LIVE_VERIFICATION_DEFERRED`)**: Docker Compose (`egress-proxy`, `searxng`, `crawl4ai`), live multi-provider API tests, full EC2 Deep Research, local audio transcription & video understanding pipelines.
- **Planned / Unsupported**: Projects & Workspaces (Phase 4), Knowledge Bases / RAG (Phase 5), Agents / Skills (Phase 6), Plugins / Connectors (Phase 7), Automations (Phase 8), Visual redesign & WCAG polish (Phase 9).
