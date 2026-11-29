# ResAgent Phase 3 — Advanced Deep Research Implementation Report

## 1. Summary
Phase 3 implemented the Advanced Deep Research lifecycle on top of ResAgent's SQLite (`node:sqlite`) persistence layer, ProviderGateway, and SSE worker architecture:

1. **Shared Contracts, Presets & Zod Validation (`lib/core/research.ts`, `lib/core/contracts.ts`, `lib/core/validation.ts`, `lib/core/capabilities.ts`)**
   - Added 9 research presets (`quick`, `standard`, `deep`, `exhaustive`, `academic`, `technical`, `document`, `comparative`, `custom`), 12 report formats, and 5 citation styles (`numbered`, `apa`, `mla`, `chicago`, `ieee`).
   - Added server-bounded config sanitization (`buildConfigForPreset`) and Zod schemas for research intake, plan editing, plan approval, annotations, manual source additions, report versioning, and follow-up requests.
   - Added future extension interfaces (`SearchSourceAdapter`, `ResearchContextProvider`, `ResearchTaskExecutor`).

2. **Database Schema Migration v5 (`lib/engine/run/migrations.ts`, `lib/engine/run/store.ts`)**
   - Upgraded `LATEST_SCHEMA_VERSION` from `4` to `5` (`phase3_advanced_deep_research`).
   - Added `research_plan_drafts`, `research_tasks`, `research_annotations`, and `research_report_versions`.
   - Added additive columns on `research_runs`: `title`, `preset`, `plan_draft_id`, `approved_plan_version`, `parent_research_id`, `config_snapshot_json`, `termination_reason`, `bookmarked`, `archived`, `pause_requested`.
   - Extended `ResearchRepository` / `SqliteResearchRepository` with `requestPause`, `isPauseRequested`, filtered/cursor-paginated `listRunsBySessionPage`, `getClaims`, `getVerificationResults`, `getContradictions`, and `deleteRun`. Excluded `'PAUSED'` from `listStaleRuns`.

3. **Intake, Interactive Plan Governance & Executable Task DAG (`lib/engine/research/intake.ts`, `lib/engine/research/plans-repository.ts`, `lib/engine/research/task-graph.ts`)**
   - Implemented deterministic intake assessment and optional non-blocking clarifying questions (`assessResearchIntake`) plus plan draft generation (`buildPlanDraftFromIntake`) clamped via `clampConfigToServerPolicy`.
   - Implemented `SqliteResearchPlanRepository` supporting CRUD, DAG cycle validation (`validatePlanTaskGraph`), versioned edits, immutable `approvedSnapshot` capture on `approveDraft`, and non-destructive `reviseAsNewDraft` (`v+1`).
   - Implemented `SqliteResearchTaskRepository` and bounded parallel execution waves (`runTaskDagWaves`).

4. **Orchestrator, Worker & Unified Search Filters (`lib/engine/orchestrator.ts`, `lib/engine/run/worker.ts`, `lib/engine/search-router.ts`)**
   - Added `PAUSED` FSM transitions, cooperative pause handling (`pauseResearchJob`), task retry support, stage-specific model resolution via `stageModels`, approved-plan ingestion, task syncing (`task_updated`), and domain include/exclude filtering across search providers and fallbacks.

5. **Workspace Inspector, Versioning, Citations, Follow-ups & Safe Exports (`lib/engine/research/workspace-repository.ts`, `lib/engine/report/formatter.ts`, `lib/engine/report/versions-repository.ts`, `lib/engine/report/exports.ts`, `lib/engine/research/followup.ts`)**
   - Built unified workspace snapshot (`getWorkspaceSnapshot`), source include/exclude controls that mark dependent claims and report versions `needsReview = true`, and SSRF-validated manual URL addition (`validateOutboundUrl`).
   - Built verified-metadata-only citation formatters (`formatCitation`, `buildFormattedBibliography`), lightweight report versioning (`SqliteReportVersionRepository`), single-section regeneration (`regenerateReportSection`), evidence-only vs new linked follow-up execution, and formula-injection-safe exports (`markdown`, HTML-escaped `html`, `json`, `csv_sources`, `csv_evidence`, `csv_claims`, `bibtex`, `ris`).

6. **API Routes, OpenAPI & Modular Frontend UI**
   - Added authenticated API routes: `/api/research/presets`, `/api/research/intake`, `/api/research/plans`, `/api/research/plans/[planId]`, `/api/research/plans/[planId]/approve`, `/api/research/[id]/pause`, `/api/research/[id]/retry`, `/api/research/[id]/workspace`, `/api/research/[id]/sources/add`, `/api/research/[id]/versions`, `/api/research/[id]/followup`, `/api/research/[id]/export`, plus `DELETE` on `/api/research/[id]` and filters on `/api/research/history`.
   - Updated `/api/openapi.json` to `0.4.0-phase3`.
   - Built `hooks/use-research-workspace.ts`, `components/research/research-preset-bar.tsx`, `components/research/research-plan-editor.tsx`, and `components/research/research-workspace-drawer.tsx`, and wired them into `app/page.tsx`, `hooks/use-chat-session.ts`, `components/chat/chat-message-bubble.tsx`, and `components/settings/settings-dialog.tsx`.

## 2. Verification Summary
- `npm run typecheck`: PASSED (`tsc --noEmit`, exit code 0).
- `npm run lint`: PASSED (`eslint`, exit code 0, zero warnings/errors).
- Focused Vitest (`npx vitest run tests/phase3-advanced-deep-research.test.ts tests/phase2-unified-ai-core.test.ts tests/phase1-foundation.test.ts tests/db-migrations-and-budgets.test.ts tests/verification-and-worker.test.ts tests/security-routes.test.ts`): 6 test files passed, 33/33 tests passed (0 failed, 0 skipped).
- `npm run build`: PASSED (`next build` compiled 47 routes cleanly).
- Live SearXNG, Crawl4AI, Squid egress proxy, and unmocked browser E2E remain `LIVE_VERIFICATION_DEFERRED` pending AWS EC2 Docker deployment.
