# Phase 7 — Plugins, MCP & Connectors Implementation Report

## Executive Summary
Phase 7 implements a persistent, SSRF-hardened, credential-encrypted **Plugins, Remote MCP & External Connectors** platform unified into ResAgent's SQLite (`v9`), `ToolRegistry`/`ToolExecutor`, `AgentRunner`, `KnowledgeIngestion`, Research, and Chat surfaces.

- **Status**: `COMPLETE` (`READY_FOR_PHASE_8`)
- **Database Schema**: `LATEST_SCHEMA_VERSION = 9` (`phase7_plugins_mcp_connectors`)
- **OpenAPI Spec**: `0.8.0-phase7` (`109` compiled Next.js routes: `6` static + `103` dynamic API endpoints including `12` new Phase 7 endpoints)
- **Built-in Assets**: `6` curated declarative built-in plugins (`Crossref`, `OpenAlex`, `arXiv`, `Knowledge Corpus Bridge`, `Wikipedia`, `GitHub Repo Reader`), `18` implemented connector provider adapters + `9` explicitly `PLANNED` connectors, plus `4` shared connector tools (`connector_browse_resources`, `connector_read_resource`, `connector_import_to_knowledge`, `connector_external_write`) registered inside `ToolRegistry`.

## Core Modules

### 1. Contracts, Validation & Capabilities (`lib/core/`, `lib/engine/capabilities.ts`)
- [integrations.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/core/integrations.ts): Domain models for `PERSONAL` / `WORKSPACE` / `PROJECT` scopes, lifecycle states (`NOT_CONFIGURED`..`ARCHIVED`), declarative `PluginManifestContract`, `McpServerRecord`, `OAuthAuthorizationSessionRecord`, `ConnectorInstanceRecord`, `ExternalResourceRef`, `ConnectorSyncJobRecord`, `IntegrationActivityRecord`, and Phase 8 automation hooks.
- [capabilities.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/core/capabilities.ts) & [capabilities.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/capabilities.ts): Separates implemented adapters from runtime credentials (`plugins`, `custom_plugins`, `mcp_client`, `connectors`, `oauth_connectors`, `api_key_connectors`, `external_resource_browser`, `connector_knowledge_sync` `AVAILABLE`; per-provider connectors & `mcp_remote` report `NOT_CONFIGURED` until connected; `automations` remains `PLANNED`).

### 2. SQLite Migration v9, Credentials & OAuth (`lib/engine/run/migrations.ts`, `lib/engine/integrations/`)
- [migrations.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/run/migrations.ts): Transactional migration `v9` creating `installed_plugins`, `plugin_versions`, `mcp_servers`, `connector_instances`, `integration_credentials`, `oauth_authorization_sessions`, `integration_permission_grants`, `discovered_integration_tools`, `external_resource_refs`, `connector_sync_jobs`, `connector_sync_items`, and `integration_activity`.
- [credentials.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/integrations/credentials.ts): Fail-closed AES-256-GCM AAD-bound credential storage reusing server encryption key utilities (`RESEARCH_ENCRYPTION_KEY`).
- [http.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/integrations/http.ts): Sync base-URL SSRF checks + async DNS resolution checks, HTTPS enforcement in production, manual cross-origin redirect rejection, timeouts, and response size caps.
- [oauth.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/integrations/oauth.ts): Reusable OAuth 2.0 + S256 PKCE authorization code flow, cryptographic state hashing, actor binding, anti-replay consumption, concurrent refresh mutex, and best-effort revocation.

### 3. Plugins, Remote MCP & Connectors (`lib/engine/plugins/`, `lib/engine/mcp/`, `lib/engine/connectors/`)
- **Plugins**: [catalog.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/plugins/catalog.ts) & [repository.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/plugins/repository.ts) — `6` curated plugins, JSON/YAML manifest validator rejecting executable tags/scripts/arbitrary URLs, version history, credential-free `resagent-plugin-v1` export, custom declarative HTTP builder, and dynamic `ToolRegistry` registration.
- **MCP**: [client.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/mcp/client.ts) & [repository.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/mcp/repository.ts) — Streamable HTTP & legacy SSE JSON-RPC 2.0 client (local `stdio` subprocess execution explicitly disabled), capability negotiation, resource/prompt retrieval, namespaced dynamic tool registration with explicit permission grants, automatic schema-drift revocation, and cleanup on disconnect/delete.
- **Connectors & Sync**: [catalog.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/connectors/catalog.ts), [adapters.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/connectors/adapters.ts), [repository.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/connectors/repository.ts), [sync.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/connectors/sync.ts), plus [ingestion.ts](file:///c:/Users/Girish%20Lade/OneDrive/Desktop/research-assistant/lib/engine/knowledge/ingestion.ts) — Google Workspace (`6` services), Microsoft 365 (`7` services), Notion, GitHub, Slack, OpenAI API Resources (`/v1/files`, `/v1/vector_stores` — excluding consumer ChatGPT), and Custom HTTP connectors; incremental KB sync preserving content during provider failures and invalidating cached chunks/FTS5/embeddings on disconnect.

### 4. API & UI Integration
- **12 Authenticated API Routes**: `/api/plugins`, `/api/plugins/import`, `/api/plugins/[installedId]`, `/api/plugins/[installedId]/export`, `/api/mcp`, `/api/mcp/[serverId]`, `/api/mcp/[serverId]/resources`, `/api/connectors`, `/api/connectors/[connectorId]`, `/api/connectors/[connectorId]/resources`, `/api/connectors/oauth/initiate`, `/api/connectors/oauth/callback`.
- **Frontend & Chat/Research**: `hooks/use-integrations.ts`, `components/integrations/integration-context-bar.tsx`, `components/integrations/integrations-hub-drawer.tsx`, `components/chat/chat-header.tsx`, `hooks/use-chat-session.ts`, `app/page.tsx`, and `app/api/research/route.ts` with mandatory privacy acknowledgment before sending selected private external content to AI providers.

## Verification Summary (Isolated Temp Storage)
- `npm run typecheck`: `PASS`
- `npm run lint`: `PASS` (zero errors, zero warnings after cleanup prior to final Vitest/build; static UI checks passed cleanly)
- `npx vitest run` (9 suites): `57/57` tests passed (`tests/phase7-plugins-mcp-connectors.test.ts` 5/5 + all 8 regression suites)
- `npm run build`: `PASS` (`109` routes: `6` static + `103` dynamic API)
- Production DB Integrity (`data/resagent.db`): untouched (`size: 266240`, `mtime: 2026-11-29T18:14:08.795Z`, `user_version: 5`, `research_runs: 1`, `tablesCount: 31`)
- **Deferred Live Verification**: Live Google/Microsoft/Notion/GitHub/Slack OAuth accounts, live external remote MCP servers, and interactive browser E2E (`INT-001`).
