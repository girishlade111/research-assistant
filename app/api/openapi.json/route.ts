import { NextResponse } from "next/server";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { attachSessionCookie, authenticateRequest } from "@/lib/engine/security/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const OPENAPI_SPEC = {
  openapi: "3.1.0",
  info: {
    title: "ResAgent HTTP API",
    version: "0.6.0-phase5",
    description:
      "Implemented ResAgent API surface covering operator auth, health, capabilities, workspaces, projects, knowledge bases, document ingestion/chunking/search/RAG analysis, persistent AI memory & conversation branch summaries, BYOK AI providers, dynamic model catalog, prompts, attachments, usage tracking, branching conversations, and deep research.",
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
