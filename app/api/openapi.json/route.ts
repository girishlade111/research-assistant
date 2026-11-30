import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OPENAPI_SPEC = {
  openapi: "3.1.0",
  info: {
    title: "ResAgent HTTP API",
    version: "0.9.0-phase8",
    description:
      "Implemented ResAgent API surface covering operator auth, health, capabilities, workspaces, projects, knowledge bases, persistent AI memory, built-in/custom agents & versioning, skills & SKILL.md packages, typed tool execution & approvals, multi-agent workflows & templates, declarative plugins & custom HTTP integrations, remote MCP servers & dynamic tool discovery, OAuth/API-key external connectors & KB sync, persistent AI artifacts & studio, DOCX/PDF/XLSX/PPTX/CSV/SVG exports, deterministic dataset analysis & charts, persistent scheduled/event automations & notification center, BYOK AI providers, dynamic model catalog, prompts, attachments, usage tracking, branching conversations, and deep research.",
  },
  paths: {
    "/api/health": {
      get: { summary: "Liveness, readiness, and capability posture", responses: { "200": { description: "Healthy or degraded" }, "503": { description: "Unhealthy" } } },
    },
    "/api/auth/session": {
      get: { summary: "Verify current operator session", responses: { "200": { description: "Authenticated" }, "401": { description: "Unauthorized" } } },
      post: { summary: "Authenticate operator session with secret", responses: { "200": { description: "Session cookie issued" }, "401": { description: "Invalid credentials" } } },
      delete: { summary: "Clear operator session cookie", responses: { "200": { description: "Signed out" } } },
    },
    "/api/capabilities": {
      get: { summary: "Get typed platform capability registry", responses: { "200": { description: "Capability snapshot" } } },
    },
    "/api/settings": {
      get: { summary: "Get persisted operator preferences and safe provider metadata", responses: { "200": { description: "Settings envelope" } } },
      put: { summary: "Update persisted operator preferences and generation settings", responses: { "200": { description: "Updated settings envelope" }, "400": { description: "Validation error" } } },
    },
    "/api/providers": {
      get: { summary: "List configured providers (masked credentials only) and provider descriptors", responses: { "200": { description: "Provider list" } } },
      post: { summary: "Create or update encrypted BYOK provider configuration", responses: { "201": { description: "Saved provider config" } } },
    },
    "/api/providers/{id}": {
      patch: { summary: "Update provider settings, base URL, API key, or enabled state", responses: { "200": { description: "Updated provider" } } },
      delete: { summary: "Remove stored BYOK provider configuration", responses: { "200": { description: "Deleted" } } },
    },
    "/api/providers/{id}/test": {
      post: { summary: "Explicitly test configured provider connection and model discovery", responses: { "200": { description: "Test passed" }, "502": { description: "Test failed" } } },
    },
    "/api/models": {
      get: { summary: "Query unified dynamic model registry with filters", responses: { "200": { description: "Model catalog" } } },
    },
    "/api/models/refresh": {
      post: { summary: "Refresh cached model catalogs from configured providers", responses: { "200": { description: "Refreshed catalog" } } },
    },
    "/api/models/custom": {
      post: { summary: "Register a custom model ID under an owned provider", responses: { "201": { description: "Custom model created" } } },
    },
    "/api/prompts": {
      get: { summary: "List built-in and user prompt templates", responses: { "200": { description: "Prompt templates" } } },
      post: { summary: "Create custom prompt template", responses: { "201": { description: "Created prompt template" } } },
    },
    "/api/prompts/{id}": {
      patch: { summary: "Edit prompt template or toggle favorite", responses: { "200": { description: "Updated prompt template" } } },
      delete: { summary: "Delete owned custom prompt template", responses: { "200": { description: "Deleted" } } },
    },
    "/api/attachments": {
      get: { summary: "List persistent attachments and capability matrix", responses: { "200": { description: "Attachment list" } } },
      post: { summary: "Upload and process persistent multimodal attachment", responses: { "201": { description: "Attachment record" } } },
    },
    "/api/attachments/{id}": {
      get: { summary: "Fetch attachment metadata or raw bytes (?download=1)", responses: { "200": { description: "Attachment record or file" } } },
      post: { summary: "Retry attachment extraction", responses: { "200": { description: "Reprocessed attachment" } } },
      delete: { summary: "Delete attachment and unreferenced storage bytes", responses: { "200": { description: "Deleted" } } },
    },
    "/api/usage": {
      get: { summary: "Get token usage and known/unknown cost breakdown", responses: { "200": { description: "Usage summary" } } },
    },
    "/api/conversations": {
      get: { summary: "List owned conversations with search, archive filtering, and pagination", responses: { "200": { description: "Paginated conversations" } } },
      post: { summary: "Create a persistent conversation", responses: { "201": { description: "Created conversation" } } },
    },
    "/api/conversations/import": {
      post: { summary: "Idempotently import legacy client history entries", responses: { "200": { description: "Import summary" } } },
    },
    "/api/conversations/{id}": {
      get: { summary: "Retrieve conversation, ordered active-branch messages, and branch metadata", responses: { "200": { description: "Conversation detail" }, "404": { description: "Not found" } } },
      patch: { summary: "Update title, archive status, instructions, generation settings, or model", responses: { "200": { description: "Updated conversation" } } },
      delete: { summary: "Delete owned conversation", responses: { "200": { description: "Deleted" } } },
    },
    "/api/conversations/{id}/duplicate": {
      post: { summary: "Duplicate an owned conversation cleanly", responses: { "201": { description: "Duplicated conversation" } } },
    },
    "/api/conversations/{id}/export": {
      get: { summary: "Export owned conversation in Markdown or JSON format", responses: { "200": { description: "Downloaded conversation" } } },
    },
    "/api/conversations/{id}/branch": {
      get: { summary: "List conversation branches", responses: { "200": { description: "Branch list" } } },
      post: { summary: "Switch active conversation branch", responses: { "200": { description: "Active branch messages" } } },
    },
    "/api/conversations/{id}/messages": {
      get: { summary: "List conversation messages with sequence cursor", responses: { "200": { description: "Paginated messages" } } },
      post: { summary: "Append a message to an owned conversation", responses: { "201": { description: "Message persisted" } } },
    },
    "/api/conversations/{id}/messages/{messageId}": {
      patch: { summary: "Edit user message non-destructively into a new conversation branch", responses: { "200": { description: "Branch created and activated" } } },
    },
    "/api/research": {
      post: { summary: "Execute chat, planning, or deep research via typed SSE stream", responses: { "200": { description: "text/event-stream" }, "400": { description: "Invalid request" }, "503": { description: "No AI provider configured" } } },
    },
    "/api/research/presets": {
      get: { summary: "Get research presets, report formats, and citation style options", responses: { "200": { description: "Presets catalog" } } },
    },
    "/api/research/intake": {
      post: { summary: "Assess research intake clarity and generate structured plan draft", responses: { "200": { description: "Intake assessment and optional draft" } } },
    },
    "/api/research/plans": {
      get: { summary: "List owned research plan drafts", responses: { "200": { description: "Draft list" } } },
      post: { summary: "Create a structured research plan draft", responses: { "201": { description: "Created draft" } } },
    },
    "/api/research/plans/{planId}": {
      get: { summary: "Retrieve owned plan draft", responses: { "200": { description: "Plan draft" } } },
      patch: { summary: "Edit or revise research plan draft (or fork approved plan into v+1)", responses: { "200": { description: "Updated or revised draft" } } },
      delete: { summary: "Cancel unapproved research plan draft", responses: { "200": { description: "Cancelled draft" } } },
    },
    "/api/research/plans/{planId}/approve": {
      post: { summary: "Approve plan snapshot immutably and optionally enqueue execution", responses: { "200": { description: "Approved plan and optional run id" } } },
    },
    "/api/research/history": {
      get: { summary: "List research runs with search, status/bookmark filtering, and pagination", responses: { "200": { description: "Paginated research runs" } } },
    },
    "/api/research/{id}": {
      get: { summary: "Get research run metadata and budget", responses: { "200": { description: "Run record" } } },
      delete: { summary: "Delete owned research run and child records", responses: { "200": { description: "Deleted" } } },
    },
    "/api/research/{id}/stream": {
      get: { summary: "Reconnect to research SSE stream with Last-Event-ID replay", responses: { "200": { description: "text/event-stream" } } },
    },
    "/api/research/{id}/pause": {
      post: { summary: "Request cooperative pause at checkpoint", responses: { "200": { description: "Pause requested" } } },
    },
    "/api/research/{id}/cancel": {
      post: { summary: "Request cooperative cancellation of active research run", responses: { "200": { description: "Cancellation requested" } } },
    },
    "/api/research/{id}/resume": {
      post: { summary: "Resume paused or interrupted research run from checkpoint", responses: { "200": { description: "Resumed" } } },
    },
    "/api/research/{id}/retry": {
      post: { summary: "Reset failed tasks and retry research execution from checkpoint", responses: { "200": { description: "Retrying" } } },
    },
    "/api/research/{id}/workspace": {
      get: { summary: "Inspect complete research workspace (tasks, sources, evidence, claims, contradictions, versions)", responses: { "200": { description: "Workspace snapshot" } } },
      post: { summary: "Bookmark, annotate, archive, or exclude/include a source/claim/evidence", responses: { "200": { description: "Updated annotation and invalidation summary" } } },
    },
    "/api/research/{id}/sources/add": {
      post: { summary: "Validate and add manual source URL with SSRF protection", responses: { "201": { description: "Added source" } } },
    },
    "/api/research/{id}/versions": {
      get: { summary: "List report versions", responses: { "200": { description: "Report versions" } } },
      post: { summary: "Save user report edit, restore version, or regenerate section", responses: { "201": { description: "Created report version" } } },
    },
    "/api/research/{id}/followup": {
      post: { summary: "Run evidence-only follow-up Q&A or launch linked follow-up research", responses: { "200": { description: "Follow-up result" } } },
    },
    "/api/research/{id}/export": {
      get: { summary: "Export research bundle as markdown, html, json, csv_sources, csv_evidence, csv_claims, bibtex, or ris", responses: { "200": { description: "Exported artifact" } } },
    },
    "/api/research/{id}/report": {
      get: { summary: "Fetch finalized research report", responses: { "200": { description: "Report payload" } } },
    },
    "/api/research/{id}/sources": {
      get: { summary: "Fetch retrieved research sources", responses: { "200": { description: "Sources list" } } },
    },
    "/api/workspaces": {
      get: { summary: "List owned workspaces (ensures default personal workspace)", responses: { "200": { description: "Workspaces list" } } },
      post: { summary: "Create a new workspace", responses: { "201": { description: "Created workspace" } } },
    },
    "/api/workspaces/{workspaceId}": {
      get: { summary: "Get workspace details, project count, and activity", responses: { "200": { description: "Workspace detail" } } },
      patch: { summary: "Update, favorite, set default, archive, or restore workspace", responses: { "200": { description: "Updated workspace" } } },
      delete: { summary: "Safely delete workspace while detaching historical runs/conversations", responses: { "200": { description: "Deleted" } } },
    },
    "/api/projects": {
      get: { summary: "List owned projects filtered by workspace, status, tags, or search", responses: { "200": { description: "Projects list" } } },
      post: { summary: "Create project (optionally from built-in or custom template)", responses: { "201": { description: "Created project" } } },
    },
    "/api/projects/templates": {
      get: { summary: "List built-in and custom project templates", responses: { "200": { description: "Templates list" } } },
      post: { summary: "Create custom project template", responses: { "201": { description: "Created template" } } },
    },
    "/api/projects/import": {
      post: { summary: "Validate and safely import resagent-project-v1 JSON bundle", responses: { "201": { description: "Imported project" } } },
    },
    "/api/projects/{projectId}": {
      get: { summary: "Get project dashboard stats, instructions, settings inheritance, and activity", responses: { "200": { description: "Project detail" } } },
      patch: { summary: "Update project metadata, instructions, settings, archive status, or workspace", responses: { "200": { description: "Updated project" } } },
      delete: { summary: "Safely delete project without erasing unowned or active data", responses: { "200": { description: "Deleted" } } },
    },
    "/api/projects/{projectId}/duplicate": {
      post: { summary: "Selectively duplicate project structure, notes, and sources", responses: { "201": { description: "Duplicated project" } } },
    },
    "/api/projects/{projectId}/folders": {
      get: { summary: "List nested project folders", responses: { "200": { description: "Folders list" } } },
      post: { summary: "Create project folder", responses: { "201": { description: "Created folder" } } },
      patch: { summary: "Rename or move folder (with cycle detection)", responses: { "200": { description: "Updated folder" } } },
      delete: { summary: "Delete project folder", responses: { "200": { description: "Deleted" } } },
    },
    "/api/projects/{projectId}/files": {
      get: { summary: "List project-linked files", responses: { "200": { description: "Files list" } } },
      post: { summary: "Associate uploaded attachment with project", responses: { "201": { description: "Attached file ref" } } },
      patch: { summary: "Rename or move project file reference", responses: { "200": { description: "Updated file ref" } } },
      delete: { summary: "Remove project file reference safely", responses: { "200": { description: "Removed" } } },
    },
    "/api/projects/{projectId}/notes": {
      get: { summary: "List project Markdown notes", responses: { "200": { description: "Notes list" } } },
      post: { summary: "Create or duplicate project note", responses: { "201": { description: "Note record" } } },
      patch: { summary: "Update note content, folder, or pin/favorite state", responses: { "200": { description: "Updated note" } } },
      delete: { summary: "Delete project note", responses: { "200": { description: "Deleted" } } },
    },
    "/api/projects/{projectId}/sources": {
      get: { summary: "List project saved source library", responses: { "200": { description: "Saved sources" } } },
      post: { summary: "Save SSRF-validated source reference to project", responses: { "201": { description: "Saved source" } } },
      patch: { summary: "Annotate, tag, move, or bookmark saved source", responses: { "200": { description: "Updated source" } } },
      delete: { summary: "Remove saved source from project", responses: { "200": { description: "Deleted" } } },
    },
    "/api/projects/{projectId}/collections": {
      get: { summary: "List project collections or items in a collection", responses: { "200": { description: "Collections or items" } } },
      post: { summary: "Create collection or add project-scoped item", responses: { "201": { description: "Created collection or item" } } },
      delete: { summary: "Remove collection or collection item", responses: { "200": { description: "Deleted" } } },
    },
    "/api/projects/{projectId}/conversations": {
      get: { summary: "List project conversations", responses: { "200": { description: "Project conversations" } } },
      post: { summary: "Associate or detach conversation from project", responses: { "200": { description: "Updated association" } } },
    },
    "/api/projects/{projectId}/search": {
      get: { summary: "Search authorized project resources grouped by type", responses: { "200": { description: "Grouped search hits" } } },
    },
    "/api/projects/{projectId}/export": {
      get: { summary: "Export credential-free project bundle JSON", responses: { "200": { description: "Project export JSON" } } },
    },
    "/api/knowledge": {
      get: { summary: "List personal, workspace, and project knowledge bases and embedding models", responses: { "200": { description: "Knowledge bases list" } } },
      post: { summary: "Create knowledge base", responses: { "201": { description: "Created knowledge base" } } },
    },
    "/api/knowledge/{kbId}": {
      get: { summary: "Get knowledge base details, stats, documents, jobs, and activity", responses: { "200": { description: "Knowledge base snapshot" } } },
      patch: { summary: "Update, archive, restore, duplicate, or reindex knowledge base", responses: { "200": { description: "Updated knowledge base" } } },
      delete: { summary: "Safely delete knowledge base and derived indexes", responses: { "200": { description: "Deleted" } } },
    },
    "/api/knowledge/{kbId}/documents": {
      get: { summary: "List knowledge base documents and indexing statuses", responses: { "200": { description: "Documents list" } } },
      post: { summary: "Ingest upload, attachment, project file, note, saved source, report, evidence, pasted text, or SSRF-checked URL", responses: { "201": { description: "Ingested document" } } },
      patch: { summary: "Rename, archive, restore, re-index, or generate embeddings for document", responses: { "200": { description: "Updated document" } } },
      delete: { summary: "Remove document and derived chunks/embeddings cleanly", responses: { "200": { description: "Deleted" } } },
    },
    "/api/knowledge/{kbId}/documents/{docId}/chunks": {
      get: { summary: "Inspect canonical document preview, revisions, and chunks with offsets", responses: { "200": { description: "Document chunks" } } },
    },
    "/api/knowledge/search": {
      post: { summary: "Execute keyword, semantic, or RRF hybrid retrieval with transparency trace", responses: { "200": { description: "Search hits and retrieval trace" } } },
    },
    "/api/knowledge/analyze": {
      post: { summary: "Run grounded knowledge analysis operation across selected documents", responses: { "200": { description: "Analysis result with validated citations" } } },
    },
    "/api/memory": {
      get: { summary: "List, search, or export authorized persistent AI memory records", responses: { "200": { description: "Memory records and preferences" } } },
      post: { summary: "Create memory, submit suggestion, accept/reject review, or clear scope", responses: { "201": { description: "Created or updated memory" } } },
    },
    "/api/memory/{memoryId}": {
      get: { summary: "Get memory record", responses: { "200": { description: "Memory record" } } },
      patch: { summary: "Update memory content, category, pin, or retention", responses: { "200": { description: "Updated memory" } } },
      delete: { summary: "Delete memory record and invalidate derived embeddings", responses: { "200": { description: "Deleted" } } },
    },
    "/api/memory/preferences": {
      get: { summary: "Get actor memory controls & retention preferences", responses: { "200": { description: "Memory preferences" } } },
      put: { summary: "Update memory controls, project memory isolation, and retention", responses: { "200": { description: "Updated memory preferences" } } },
    },
    "/api/conversations/{id}/summary": {
      get: { summary: "Get branch-isolated conversation summary", responses: { "200": { description: "Conversation summary" } } },
      post: { summary: "Generate or update branch-isolated conversation summary", responses: { "200": { description: "Saved summary" } } },
      delete: { summary: "Delete conversation branch summary", responses: { "200": { description: "Deleted" } } },
    },
    "/api/agents": {
      get: { summary: "List built-in and custom agents filtered by scope, category, or search", responses: { "200": { description: "Agent list" } } },
      post: { summary: "Create custom agent with initial version snapshot", responses: { "201": { description: "Created agent" } } },
    },
    "/api/agents/import": {
      post: { summary: "Import credential-free resagent-agent-v1 bundle for review", responses: { "201": { description: "Imported agent" } } },
    },
    "/api/agents/{agentId}": {
      get: { summary: "Get agent details, usage stats, version history, executions, and example tasks", responses: { "200": { description: "Agent detail" } } },
      patch: { summary: "Update custom agent configuration (creates new version snapshot)", responses: { "200": { description: "Updated agent" } } },
      delete: { summary: "Delete custom agent safely", responses: { "200": { description: "Deleted" } } },
    },
    "/api/agents/{agentId}/duplicate": {
      post: { summary: "Clone built-in or custom agent into user-owned custom agent", responses: { "201": { description: "Duplicated agent" } } },
    },
    "/api/agents/{agentId}/versions": {
      get: { summary: "List agent configuration version snapshots", responses: { "200": { description: "Agent versions" } } },
      post: { summary: "Restore agent version with permission revalidation", responses: { "200": { description: "Restored agent" } } },
    },
    "/api/agents/{agentId}/export": {
      get: { summary: "Export credential-free resagent-agent-v1 configuration bundle", responses: { "200": { description: "Export bundle" } } },
    },
    "/api/agents/{agentId}/execute": {
      post: { summary: "Execute agent via shared AgentRunner or save playground example task", responses: { "200": { description: "Execution record, steps, events, approvals" } } },
    },
    "/api/skills": {
      get: { summary: "List built-in/custom skills or discover matching skills for query", responses: { "200": { description: "Skills list or suggestions" } } },
      post: { summary: "Create reusable custom skill", responses: { "201": { description: "Created skill" } } },
    },
    "/api/skills/import": {
      post: { summary: "Preview or safely import SKILL.md instruction package", responses: { "201": { description: "Parsed preview or imported skill" } } },
    },
    "/api/skills/execute": {
      post: { summary: "Validate typed parameters and run standalone skill", responses: { "200": { description: "Skill execution record" } } },
    },
    "/api/skills/{skillId}": {
      get: { summary: "Get skill definition, versions, and inert reference files", responses: { "200": { description: "Skill detail" } } },
      patch: { summary: "Update custom or imported skill", responses: { "200": { description: "Updated skill" } } },
      delete: { summary: "Delete custom or imported skill", responses: { "200": { description: "Deleted" } } },
    },
    "/api/skills/{skillId}/versions": {
      get: { summary: "List skill versions", responses: { "200": { description: "Skill versions" } } },
      post: { summary: "Restore previous skill version", responses: { "200": { description: "Restored skill" } } },
    },
    "/api/skills/{skillId}/export": {
      get: { summary: "Export skill as SKILL.md package", responses: { "200": { description: "SKILL.md export" } } },
    },
    "/api/tools": {
      get: { summary: "List registered tools, risk classifications, availability, and pending approvals", responses: { "200": { description: "Tools and pending approvals" } } },
    },
    "/api/tools/approvals/{approvalId}": {
      post: { summary: "Approve or deny argument-bound pending tool invocation", responses: { "200": { description: "Resolved approval and resumed execution" } } },
    },
    "/api/workflows": {
      get: { summary: "List built-in workflow templates and custom DAG workflows", responses: { "200": { description: "Workflow list" } } },
      post: { summary: "Validate DAG and create custom workflow", responses: { "201": { description: "Created workflow" } } },
    },
    "/api/workflows/import": {
      post: { summary: "Import versioned workflow bundle", responses: { "201": { description: "Imported workflow" } } },
    },
    "/api/workflows/{workflowId}": {
      get: { summary: "Get workflow definition, versions, executions, or export bundle", responses: { "200": { description: "Workflow detail" } } },
      patch: { summary: "Update custom workflow and validate DAG", responses: { "200": { description: "Updated workflow" } } },
      delete: { summary: "Delete custom workflow", responses: { "200": { description: "Deleted" } } },
    },
    "/api/workflows/{workflowId}/execute": {
      post: { summary: "Execute workflow DAG under shared budgets", responses: { "200": { description: "Workflow execution record" } } },
    },
    "/api/executions": {
      get: { summary: "List persisted agent, skill, and workflow executions", responses: { "200": { description: "Executions and pending approvals" } } },
    },
    "/api/executions/{executionId}": {
      get: { summary: "Inspect execution status, steps, events, tool invocations, and approvals", responses: { "200": { description: "Execution details" } } },
      post: { summary: "Cancel or pause active execution", responses: { "200": { description: "Updated execution" } } },
    },
    "/api/executions/{executionId}/stream": {
      get: { summary: "Stream execution lifecycle events via SSE with Last-Event-ID replay", responses: { "200": { description: "SSE event stream" } } },
    },
    "/api/plugins": {
      get: { summary: "List built-in plugin catalog and installed plugins", responses: { "200": { description: "Plugin catalog and installed list" } } },
      post: { summary: "Install catalog plugin or create custom declarative HTTP plugin", responses: { "201": { description: "Installed plugin" } } },
    },
    "/api/plugins/import": {
      post: { summary: "Validate and import declarative JSON/YAML plugin manifest", responses: { "201": { description: "Imported plugin" } } },
    },
    "/api/plugins/{installedId}": {
      get: { summary: "Get installed plugin detail and version history", responses: { "200": { description: "Plugin detail" } } },
      patch: { summary: "Configure, enable/disable, update, or test installed plugin", responses: { "200": { description: "Updated plugin" } } },
      delete: { summary: "Uninstall plugin and unregister its tools", responses: { "200": { description: "Deleted" } } },
    },
    "/api/plugins/{installedId}/export": {
      get: { summary: "Export credential-free resagent-plugin-v1 manifest bundle", responses: { "200": { description: "Plugin export bundle" } } },
    },
    "/api/mcp": {
      get: { summary: "List remote MCP servers and discovered tools", responses: { "200": { description: "MCP servers and tools" } } },
      post: { summary: "Configure or import remote Streamable HTTP / SSE MCP server", responses: { "201": { description: "Created MCP server" } } },
    },
    "/api/mcp/{serverId}": {
      get: { summary: "Get MCP server metadata, tools, resources, and prompts", responses: { "200": { description: "MCP server detail" } } },
      patch: { summary: "Update, connect, disconnect, refresh, or grant/revoke MCP tools", responses: { "200": { description: "Updated MCP server or tool" } } },
      delete: { summary: "Delete MCP server configuration and remove its tools", responses: { "200": { description: "Deleted" } } },
    },
    "/api/mcp/{serverId}/resources": {
      get: { summary: "List or read remote MCP resources and prompts through authorized session", responses: { "200": { description: "MCP resource or prompt data" } } },
    },
    "/api/connectors": {
      get: { summary: "List connector catalog, configured instances, and integration activity", responses: { "200": { description: "Connectors list" } } },
      post: { summary: "Create connector instance (API key, bearer, OAuth, or custom HTTP)", responses: { "201": { description: "Created connector" } } },
    },
    "/api/connectors/{connectorId}": {
      get: { summary: "Get connector details and sync job history", responses: { "200": { description: "Connector details" } } },
      patch: { summary: "Update, explicitly test connection, refresh token, or disconnect/revoke connector", responses: { "200": { description: "Updated connector" } } },
      delete: { summary: "Delete connector instance and secrets", responses: { "200": { description: "Deleted" } } },
    },
    "/api/connectors/{connectorId}/resources": {
      get: { summary: "Browse, search, or read external connector resources with pagination", responses: { "200": { description: "External resource list or content" } } },
      post: { summary: "Import selected external resources into Knowledge Base or run incremental sync", responses: { "200": { description: "Sync job result" } } },
    },
    "/api/connectors/oauth/initiate": {
      post: { summary: "Start actor-bound OAuth 2.0 + PKCE + state authorization flow", responses: { "200": { description: "Authorization URL and session" } } },
    },
    "/api/connectors/oauth/callback": {
      get: { summary: "Complete validated OAuth callback for authenticated actor", responses: { "200": { description: "Connected connector tokens" } } },
      post: { summary: "Exchange OAuth authorization code via authenticated JSON POST", responses: { "200": { description: "Connected connector tokens" } } },
    },
    "/api/artifacts": {
      get: { summary: "List artifacts and built-in/custom templates", responses: { "200": { description: "Artifacts and templates" } } },
      post: { summary: "Create blank, structured, or template-initialized artifact", responses: { "201": { description: "Created artifact" } } },
    },
    "/api/artifacts/generate": {
      post: { summary: "Generate grounded artifact from prompt, research run, knowledge base, or conversation", responses: { "201": { description: "Generated artifact" } } },
    },
    "/api/artifacts/{artifactId}": {
      get: { summary: "Get artifact, immutable version history, diff, and sandboxed HTML preview", responses: { "200": { description: "Artifact details" } } },
      patch: { summary: "Update artifact, apply inline AI edit, restore version, or duplicate", responses: { "200": { description: "Updated artifact" } } },
      delete: { summary: "Permanently delete artifact", responses: { "200": { description: "Deleted" } } },
    },
    "/api/artifacts/{artifactId}/export": {
      get: { summary: "Export artifact binary/text (DOCX, PDF, XLSX, PPTX, CSV, SVG, Markdown, HTML, JSON, TXT)", responses: { "200": { description: "Downloaded file" } } },
    },
    "/api/data/analyze": {
      post: { summary: "Execute deterministic CSV/JSON/spreadsheet profiling, transform, pivot, and Pearson correlation", responses: { "200": { description: "Deterministic analysis output" } } },
    },
    "/api/data/charts": {
      post: { summary: "Generate deterministic SVG chart and optionally persist CHART artifact", responses: { "201": { description: "Chart SVG and artifact" } } },
    },
    "/api/automations": {
      get: { summary: "List scheduled, manual, and event automations plus recent runs", responses: { "200": { description: "Automations list" } } },
      post: { summary: "Create automation or trigger bounded scheduler tick", responses: { "201": { description: "Created automation" } } },
    },
    "/api/automations/{automationId}": {
      get: { summary: "Get automation details and run history", responses: { "200": { description: "Automation details" } } },
      patch: { summary: "Update, enable, disable, pause, resume, or manually run automation", responses: { "200": { description: "Updated automation or run" } } },
      delete: { summary: "Delete automation", responses: { "200": { description: "Deleted" } } },
    },
    "/api/notifications": {
      get: { summary: "List in-app notifications, unread badge count, and delivery preferences", responses: { "200": { description: "Notifications and preferences" } } },
      post: { summary: "Mark notification read, mark all read, or dismiss", responses: { "200": { description: "Updated notifications" } } },
      put: { summary: "Update notification preferences", responses: { "200": { description: "Updated preferences" } } },
    },
  },
} as const;

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const res = NextResponse.json(OPENAPI_SPEC);
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
