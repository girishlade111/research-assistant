# ResAgent — Cumulative Deferred Backlog

| ID | Description | Severity | Module | Target Phase | Blocks Progress? |
|---|---|---|---|---|---|
| INFRA-001 | Docker Compose startup, live SearXNG, live Crawl4AI, live Squid egress (`NEW-001`), and unmocked Deep Research | HIGH | `compose.yml`, `infrastructure/`, `lib/engine/fetch/`, `lib/engine/search/` | AWS EC2 Deployment | No |
| BUG-002 | Per-request CSP nonces replacing `script-src 'unsafe-inline'` across static prerendered pages (`unsafe-eval` already removed in prod) | HIGH | `next.config.ts`, `proxy.ts`, `app/layout.tsx` | Phase 9 / 10 | No |
| BUG-010 | Full SSR history hydration & residual UI refinement | LOW | `app/page.tsx`, `hooks/use-conversations.ts` | Phase 9 | No |
| BUG-011 | Full Node.js 24 LTS host verification (local host runs Node `v26.4.0`) | MEDIUM | Runtime / `Dockerfile` | Phase 10 / AWS EC2 | No |
| BUG-012 | Upgrade `@types/node` from `^20` to `^24` cleanly | LOW | `package.json`, `package-lock.json` | Phase 10 | No |
| BUG-013 | Move `shadcn` CLI from `dependencies` to `devDependencies` with lockfile sync | LOW | `package.json`, `package-lock.json` | Phase 9 / 10 | No |
| BUG-004 | Distributed cross-worker cancellation & pause pub/sub | MEDIUM | `lib/engine/run/cancellation.ts` | Phase 10 | No |
| BUG-016 | Shared multi-worker search cache | LOW | `lib/engine/search/cache.ts` | Phase 10 | No |
| BUG-017 | Prometheus / OpenTelemetry metrics & dashboards | MEDIUM | `lib/engine/logger.ts` | Phase 10 | No |
| BUG-019 | Separate background worker process/container | MEDIUM | `lib/engine/run/worker.ts` | Phase 10 / AWS EC2 | No |
| BUG-026 | Worker-thread/container sandbox for DOCX `mammoth` and client uploads | MEDIUM | `lib/engine/file-parser.ts` | Phase 10 | No |
| BUG-030 | Full WCAG 2.2 AA audit + browser OCR (`NEW-005`) runtime verification | MEDIUM | `components/`, `lib/engine/file-parser.ts` | Phase 9 / Final QA | No |
| BUG-033 | Vitest coverage instrumentation & CI thresholds | LOW | `vitest.config.ts`, `.github/workflows/ci.yml` | Phase 10 | No |
| BUG-034 | Full schema-generated OpenAPI 3.1 + contract fuzzing (lightweight OpenAPI updated to `0.9.0-phase8`) | LOW | `app/api/openapi.json/route.ts` | Phase 10 | No |
| BUG-040 | Digest-pinned Docker base images & Trivy/SBOM scan | LOW | `Dockerfile`, `.github/workflows/ci.yml` | Phase 10 | No |
| BUG-044 | Wire `lib/engine/benchmark/harness.ts` into CI | LOW | `.github/workflows/ci.yml` | Phase 10 | No |
| BUG-045 | Automated regex/NER PII warning on attachment upload (memory secret/high-risk PII filter implemented in Phase 5; attachment parser NER deferred) | LOW | `lib/engine/file-parser.ts` | Phase 9 | No |
| MEDIA-001 | Local audio transcription (Whisper/FFmpeg) & video frame/audio understanding pipeline | MEDIUM | `lib/engine/attachments/`, `lib/core/attachments.ts` | AWS EC2 / Later Phase | No |
| PROV-001 | Live unmocked verification across newly added providers | MEDIUM | `lib/engine/providers/` | User-triggered live verification | No |
| UI-002 | In-chat prompt variable quick-edit drawer & live SSE token/context HUD refinement | LOW | `components/chat/`, `components/search/` | Phase 9 | No |
| RES-001 | Direct interactive task-level wave orchestration inside `runDeepResearchOrchestrator` for multi-branch follow-up DAG tasks (currently plan seeding + stage tracking runs alongside search/crawl loop; `runTaskDagWaves` helper verified independently) | LOW | `lib/engine/orchestrator.ts`, `lib/engine/research/task-graph.ts` | Phase 10 | No |
| RES-002 | RESOLVED IN PHASE 8: Genuine server-side binary DOCX (`docx`) & PDF (`jspdf` + `jspdf-autotable`) exporters implemented cleanly | LOW | `lib/engine/artifacts/exporters.ts` | Resolved (Phase 8) | No |
| PROJ-001 | Interactive Playwright E2E coverage & drag-and-drop folder reordering UI for Phase 4 Workspaces & Projects | LOW | `components/projects/`, `tests/` | Phase 9 / 10 | No |
| KNOW-001 | Live unmocked verification of remote Embedding Providers, live Deep Research + KB corpus runs, optional external reranker adapters, and interactive Playwright E2E for Knowledge Drawer & Memory Manager | LOW | `lib/engine/knowledge/`, `lib/engine/orchestrator.ts`, `components/knowledge/`, `components/memory/` | Live Verification / Phase 9 | No |
| AGT-001 | Live unmocked multi-provider LLM tool-calling agent/workflow runs, live external search/crawl tool calls inside `AgentRunner`, and interactive Playwright E2E for `AgentsStudioDrawer` & `AgentContextBar` | LOW | `lib/engine/agents/`, `lib/engine/workflows/`, `lib/engine/tools/`, `components/agents/` | Live Verification / Phase 9 | No |
| INT-001 | Live unmocked OAuth connections (Google Workspace, Microsoft 365, Notion, GitHub, Slack), live remote MCP servers, 9 planned future connectors (Dropbox, Box, Confluence, Jira, Linear, Airtable, Obsidian, RSS, Webhooks), and interactive Playwright E2E for `IntegrationsHubDrawer` | LOW | `lib/engine/connectors/`, `lib/engine/mcp/`, `lib/engine/plugins/`, `components/integrations/` | Live Verification / Phase 9 | No |
| PROD-001 | Isolated cloud code execution sandbox runner (EC2/container Python & shell), live outbound email/Slack/Teams automation notifications via live connectors, and interactive Playwright browser E2E for `ArtifactStudioDrawer`, `AutomationsDrawer`, & notification popover | LOW | `lib/engine/artifacts/generator.ts`, `lib/engine/automations/`, `components/artifacts/`, `components/automations/` | Live Verification / Phase 9 / Phase 10 | No |
