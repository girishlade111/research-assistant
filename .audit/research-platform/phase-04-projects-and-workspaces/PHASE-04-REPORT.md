# ResAgent Phase 4 — Projects and Workspaces Implementation Report

## 1. Summary
Phase 4 implemented persistent Workspaces, Projects, Project Resources, Settings Inheritance, Project-Aware AI Context Injection, Search, Activity History, and Safe Export/Import inside ResAgent on top of the Phase 1–3 SQLite (`node:sqlite`), ProviderGateway, and SSE orchestrator architecture:

1. **Shared Contracts, Templates & Zod Validation (`lib/core/projects.ts`, `lib/core/contracts.ts`, `lib/core/validation.ts`, `lib/core/capabilities.ts`)**
   - Added browser-safe types for Workspaces (`WORKSPACE_TYPES`), Projects (`PROJECT_STATUSES`, `ProjectSettings`, `ProjectSettingsPatch`, `ProjectStats`), Folders, File References, Markdown Notes, Saved Sources, Collections & Collection Items, Activity Records, Search Hits, and `resagent-project-v1` Export Bundles.
   - Added 12 built-in domain templates (`BUILTIN_PROJECT_TEMPLATES`) plus custom user-saved templates (`project_templates`).
   - Implemented deterministic settings inheritance resolver `resolveEffectiveProjectSettings` (Precedence: request -> conversation/preset -> project -> workspace -> global preferences -> built-in defaults).
   - Updated `buildCapabilityRegistry` so `workspaces` and `projects` report `AVAILABLE` (when SQLite DB + recovery are ready), while `knowledge_bases`, `agents`, `skills`, `plugins`, `connectors`, and `automations` remain `PLANNED`.
   - Added future extension contracts (`KnowledgeBaseIngestionContract`, `ProjectMemoryProvider`, `ProjectAgentPolicyContract`).

2. **Database Schema Migration v6 (`lib/engine/run/migrations.ts`, `lib/engine/run/store.ts`, `lib/engine/conversations/repository.ts`, `lib/engine/research/plans-repository.ts`)**
   - Upgraded `LATEST_SCHEMA_VERSION` from `5` to `6` (`phase4_projects_and_workspaces`).
   - Added tables: `workspaces`, `projects`, `project_folders`, `project_files`, `project_notes`, `project_sources`, `project_collections`, `project_collection_items`, `project_activities`, and `project_templates`.
   - Added additive nullable scoping columns `workspace_id` and `project_id` with indexes on `conversations`, `research_runs`, and `research_plan_drafts`.
   - Preserved standalone chats and research runs (`workspace_id = NULL`, `project_id = NULL`) without breaking existing rows.

3. **Backend Repositories, Context Engine, Search, Activity & Export/Import (`lib/engine/workspaces/`, `lib/engine/projects/`)**
   - `lib/engine/workspaces/repository.ts`: Workspace CRUD, automatic default workspace provisioning (`ensureDefaultWorkspace`), archive/restore, blocking deletion of default or actively executing workspaces, and safe deletion detaching standalone runs/conversations.
   - `lib/engine/projects/repository.ts`: Project CRUD, template instantiation (default folders & starter notes), pinning/favoriting/archiving, selective duplication, workspace movement, real SQLite stats (`getProjectStats`), safe deletion detaching conversations/runs without destroying shared attachments, and transactional conversation association.
   - `lib/engine/projects/resources.ts`: Nested Folders with ancestor walk DFS cycle prevention, Persistent Project File References reusing Phase 2 shared attachments (`SqliteAttachmentRepository`) without destroying underlying files on unlink, Markdown Notes with search/pinning/duplication, SSRF-validated Saved Sources (`validateOutboundUrl`) preserving `unverified_manual` status, and strict project-scoped Collections & Items rejecting cross-project references.
   - `lib/engine/projects/context.ts`: `resolveProjectAiContext` validates explicit `selectedAttachmentIds`, `selectedNoteIds`, `selectedSourceIds`, and `selectedResearchIds` against the owned project, keeps workspace/project instructions privileged, wraps/neutralizes retrieved files/notes/sources/runs with `<untrusted_source_content>` boundaries, enforces context token budgets, and returns explicit included/omitted resource metadata.
   - `lib/engine/projects/search.ts`, `activity.ts`, `export.ts`: Authorized grouped search across conversations, messages, research runs, reports, files, notes, sources, and collections; secret-free activity auditing integrated with `ApplicationEventBus`; credential-free `resagent-project-v1` export and topological-folder + ID-remapped bundle import.

4. **HTTP API Surface, Pipeline Propagation & Modular Frontend UI**
   - Added authenticated Same-Origin API endpoints: `/api/workspaces`, `/api/workspaces/[workspaceId]`, `/api/projects`, `/api/projects/templates`, `/api/projects/import`, `/api/projects/[projectId]`, `/api/projects/[projectId]/duplicate`, `/api/projects/[projectId]/folders`, `/api/projects/[projectId]/files`, `/api/projects/[projectId]/notes`, `/api/projects/[projectId]/sources`, `/api/projects/[projectId]/collections`, `/api/projects/[projectId]/conversations`, `/api/projects/[projectId]/search`, `/api/projects/[projectId]/export`.
   - Updated `/api/openapi.json` to `0.5.0-phase4`.
   - Updated `/api/conversations`, `/api/conversations/[id]`, `/api/research`, `/api/research/history`, `/api/research/intake`, `/api/research/plans/[planId]/approve`, `lib/engine/orchestrator.ts`, and `lib/engine/run/worker.ts` for project context injection and `workspaceId`/`projectId` scoping.
   - Added `hooks/use-projects.ts`, `components/projects/workspace-project-sidebar.tsx`, `components/projects/project-dialogs.tsx`, `components/projects/project-context-bar.tsx`, and `components/projects/project-dashboard-drawer.tsx`, and wired them into `components/layout/sidebar.tsx`, `hooks/use-conversations.ts`, `hooks/use-chat-session.ts`, `hooks/use-research-workspace.ts`, and `app/page.tsx`.

## 2. Verification Summary (Isolated Temp DB)
All checks were executed with `RESEARCH_DATABASE_PATH` and `RESEARCH_UPLOADS_DIR` pointed to isolated temporary directories; `data/resagent.db` remained bit-for-bit untouched (`size: 266240`, `mtime: 2026-11-29T18:14:08.795Z`, `user_version: 5`, `runs: 1`).
- `npm run typecheck`: PASSED (`tsc --noEmit`, 0 errors).
- `npm run lint`: PASSED (`eslint`, 0 errors, 0 warnings).
- Focused Vitest across 6 suites (`40/40` tests passed):
  - `tests/phase4-projects-and-workspaces.test.ts` (14/14)
  - `tests/phase3-advanced-deep-research.test.ts` (5/5)
  - `tests/phase2-unified-ai-core.test.ts` (6/6)
  - `tests/phase1-foundation.test.ts` (3/3)
  - `tests/db-migrations-and-budgets.test.ts` (6/6)
  - `tests/security-routes.test.ts` (6/6)
- `npm run build`: PASSED (`next build` compiled 65 application routes cleanly).
- Live browser interactive E2E and paid external AI runs remain deferred (`LIVE_VERIFICATION_DEFERRED`).
