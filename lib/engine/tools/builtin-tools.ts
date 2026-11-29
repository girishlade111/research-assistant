import type { CapabilityStatus, ToolDefinition } from "../../core/contracts";
import type { ToolMetadata } from "../../core/tools";
import { getEngineEnvConfig } from "../config";
import { SqliteAttachmentRepository } from "../attachments/repository";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { searchKnowledge } from "../knowledge/search";
import { runKnowledgeAnalysisOperation } from "../knowledge/rag";
import { SqliteMemoryRepository } from "../memory/repository";
import { SqliteProjectRepository } from "../projects/repository";
import {
  SqliteProjectFileRepository,
  SqliteProjectNoteRepository,
  SqliteProjectSourceRepository,
} from "../projects/resources";
import { searchAuthorizedScope } from "../projects/search";
import { searchAcademicCatalogs } from "../search/academic";
import { checkSearxngHealth, searchSearxng } from "../search/searxng";
import { generateResearchPlan } from "../research/planner";
import { inferResearchIntent } from "../research/intent";
import { getResearchRepository } from "../run/store";
import { SqliteSkillRepository } from "../skills/repository";
import { substituteSkillVariables } from "../skills/parser";
import { ToolRegistry } from "./registry";

// Safe recursive-descent arithmetic evaluator — NEVER uses eval or Function()
export function safeEvaluateMathExpression(expr: string): number {
  const tokens: Array<string> = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if ("+-*/()%".includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = "";
      while (i < expr.length && /[0-9.]/.test(expr[i])) {
        num += expr[i++];
      }
      if (!/^\d+(?:\.\d+)?$/.test(num)) {
        throw new Error(`Invalid numeric literal: ${num}`);
      }
      tokens.push(num);
      continue;
    }
    throw new Error(`Disallowed character in arithmetic expression: "${ch}"`);
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  function parseExpression(): number {
    let val = parseTerm();
    while (peek() === "+" || peek() === "-") {
      const op = consume();
      const right = parseTerm();
      val = op === "+" ? val + right : val - right;
    }
    return val;
  }

  function parseTerm(): number {
    let val = parseFactor();
    while (peek() === "*" || peek() === "/" || peek() === "%") {
      const op = consume();
      const right = parseFactor();
      if (op === "/") {
        if (right === 0) throw new Error("Division by zero");
        val /= right;
      } else if (op === "%") {
        if (right === 0) throw new Error("Modulo by zero");
        val %= right;
      } else {
        val *= right;
      }
    }
    return val;
  }

  function parseFactor(): number {
    const tok = peek();
    if (tok === "+") {
      consume();
      return parseFactor();
    }
    if (tok === "-") {
      consume();
      return -parseFactor();
    }
    if (tok === "(") {
      consume();
      const val = parseExpression();
      if (consume() !== ")") throw new Error("Mismatched parentheses");
      return val;
    }
    if (tok === undefined) throw new Error("Unexpected end of expression");
    consume();
    const num = Number(tok);
    if (!Number.isFinite(num)) throw new Error("Invalid number");
    return num;
  }

  const result = parseExpression();
  if (pos < tokens.length) {
    throw new Error(`Unexpected token "${tokens[pos]}"`);
  }
  return result;
}

let registeredFlag = false;

export function createBuiltinToolDefinitions(): ToolDefinition[] {
  const tools: ToolDefinition[] = [
    // ── UTILITY & DATA ANALYSIS ──────────────────────────────
    {
      id: "calculator",
      name: "Safe Calculator",
      description: "Evaluate safe numeric arithmetic expressions (+, -, *, /, %, parentheses).",
      category: "utility",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 3000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke"],
      inputSchema: {
        type: "object",
        properties: { expression: { type: "string", description: "Arithmetic expression" } },
        required: ["expression"],
      },
      async execute(raw) {
        const input = (raw ?? {}) as { expression?: string };
        const expr = String(input.expression ?? "").trim();
        if (!expr || expr.length > 200) throw new Error("Expression must be 1..200 chars");
        const value = safeEvaluateMathExpression(expr);
        return { expression: expr, value };
      },
    },
    {
      id: "date_time",
      name: "Date & Time Utility",
      description: "Return current UTC/ISO date-time and compute day deltas safely.",
      category: "utility",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 2000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke"],
      inputSchema: {
        type: "object",
        properties: {
          isoDate: { type: "string" },
          addDays: { type: "number" },
        },
      },
      async execute(raw) {
        const input = (raw ?? {}) as { isoDate?: string; addDays?: number };
        const base = input.isoDate ? new Date(input.isoDate) : new Date();
        if (Number.isNaN(base.getTime())) throw new Error("Invalid ISO date");
        const delta = typeof input.addDays === "number" ? input.addDays : 0;
        const target = new Date(base.getTime() + delta * 86_400_000);
        return {
          baseIso: base.toISOString(),
          targetIso: target.toISOString(),
          weekdayUtc: target.toUTCString().slice(0, 3),
        };
      },
    },
    {
      id: "unit_conversion",
      name: "Unit Converter",
      description: "Convert between metric/imperial mass, distance, byte sizes, and C/F/K temperatures.",
      category: "utility",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 2000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke"],
      inputSchema: {
        type: "object",
        properties: {
          value: { type: "number" },
          from: { type: "string" },
          to: { type: "string" },
        },
        required: ["value", "from", "to"],
      },
      async execute(raw) {
        const { value, from, to } = (raw ?? {}) as { value?: number; from?: string; to?: string };
        const v = Number(value);
        if (!Number.isFinite(v)) throw new Error("Numeric value required");
        const f = String(from ?? "").toLowerCase();
        const t = String(to ?? "").toLowerCase();
        const linear: Record<string, { group: string; factor: number }> = {
          m: { group: "len", factor: 1 },
          km: { group: "len", factor: 1000 },
          mi: { group: "len", factor: 1609.344 },
          ft: { group: "len", factor: 0.3048 },
          kg: { group: "mass", factor: 1 },
          g: { group: "mass", factor: 0.001 },
          lb: { group: "mass", factor: 0.45359237 },
          b: { group: "bytes", factor: 1 },
          kb: { group: "bytes", factor: 1024 },
          mb: { group: "bytes", factor: 1048576 },
          gb: { group: "bytes", factor: 1073741824 },
        };
        if (linear[f] && linear[t] && linear[f].group === linear[t].group) {
          return {
            input: v,
            from: f,
            to: t,
            value: Number(((v * linear[f].factor) / linear[t].factor).toFixed(6)),
          };
        }
        if ((f === "c" || f === "f" || f === "k") && (t === "c" || t === "f" || t === "k")) {
          const celsius = f === "c" ? v : f === "f" ? ((v - 32) * 5) / 9 : v - 273.15;
          const out = t === "c" ? celsius : t === "f" ? (celsius * 9) / 5 + 32 : celsius + 273.15;
          return { input: v, from: f, to: t, value: Number(out.toFixed(4)) };
        }
        throw new Error(`Unsupported conversion: ${f} -> ${t}`);
      },
    },
    {
      id: "text_statistics",
      name: "Text Statistics",
      description: "Compute word count, character count, line count, and reading time.",
      category: "data_analysis",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 3000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke"],
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
      },
      async execute(raw) {
        const text = String((raw as { text?: string })?.text ?? "").slice(0, 200_000);
        const words = text.trim() ? text.trim().split(/\s+/).length : 0;
        const lines = text ? text.split(/\r?\n/).length : 0;
        return {
          characters: text.length,
          words,
          lines,
          estimatedReadingMinutes: Math.max(1, Math.round(words / 220)),
        };
      },
    },
    {
      id: "bounded_json_analysis",
      name: "Bounded JSON Structure Analyzer",
      description: "Inspect JSON keys, array lengths, and top-level record shapes safely.",
      category: "data_analysis",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke"],
      inputSchema: {
        type: "object",
        properties: { jsonText: { type: "string" } },
        required: ["jsonText"],
      },
      async execute(raw) {
        const text = String((raw as { jsonText?: string })?.jsonText ?? "").slice(0, 120_000);
        const parsed = JSON.parse(text) as unknown;
        if (Array.isArray(parsed)) {
          const sampleKeys =
            parsed[0] && typeof parsed[0] === "object" ? Object.keys(parsed[0] as object).slice(0, 30) : [];
          return { rootType: "array", length: parsed.length, sampleKeys };
        }
        if (parsed && typeof parsed === "object") {
          const obj = parsed as Record<string, unknown>;
          return {
            rootType: "object",
            keyCount: Object.keys(obj).length,
            keys: Object.keys(obj).slice(0, 50),
          };
        }
        return { rootType: typeof parsed };
      },
    },
    {
      id: "bounded_csv_analysis",
      name: "Bounded CSV Analyzer",
      description: "Compute column headers, row count, and numeric column min/max/avg on CSV text.",
      category: "data_analysis",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke"],
      inputSchema: {
        type: "object",
        properties: { csvText: { type: "string" } },
        required: ["csvText"],
      },
      async execute(raw) {
        const text = String((raw as { csvText?: string })?.csvText ?? "").slice(0, 150_000);
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 2001);
        if (lines.length === 0) return { headers: [], rowCount: 0, numericStats: {} };
        const splitCsv = (line: string) => line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
        const headers = splitCsv(lines[0]);
        const rows = lines.slice(1).map(splitCsv);
        const numericStats: Record<string, { count: number; min: number; max: number; mean: number }> = {};
        for (let colIdx = 0; colIdx < headers.length; colIdx++) {
          const nums = rows
            .map((r) => Number(r[colIdx]))
            .filter((n, i) => rows[i]?.[colIdx] !== "" && Number.isFinite(n));
          if (nums.length > 0) {
            const sum = nums.reduce((a, b) => a + b, 0);
            numericStats[headers[colIdx]] = {
              count: nums.length,
              min: Math.min(...nums),
              max: Math.max(...nums),
              mean: Number((sum / nums.length).toFixed(4)),
            };
          }
        }
        return { headers, rowCount: rows.length, numericStats };
      },
    },

    // ── KNOWLEDGE TOOLS ──────────────────────────────────────
    {
      id: "knowledge_search",
      name: "Knowledge Base Search",
      description: "Search authorized Knowledge Bases using hybrid FTS5/vector/rerank retrieval.",
      category: "knowledge",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 8000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          kbIds: { type: "array", items: { type: "string" } },
          projectId: { type: "string" },
          topK: { type: "number" },
        },
        required: ["query"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as { query?: string; kbIds?: string[]; projectId?: string; topK?: number };
        const res = await searchKnowledge({
          actor: ctx.actor,
          query: String(input.query ?? ""),
          kbIds: input.kbIds,
          projectId: input.projectId ?? ctx.projectId,
          workspaceId: ctx.workspaceId,
          strategy: "auto",
          topK: Math.max(1, Math.min(12, Number(input.topK ?? 5))),
        });
        return {
          actualStrategy: res.trace.actualStrategy,
          hitCount: res.hits.length,
          hits: res.hits.map((h, i) => ({
            citationLabel: `K${i + 1}`,
            chunkId: h.chunk.id,
            documentId: h.document.id,
            kbId: h.chunk.kbId,
            title: h.document.title,
            score: Number(h.score.toFixed(4)),
            snippet: h.snippet,
          })),
        };
      },
    },
    {
      id: "knowledge_document_read",
      name: "Read KB Document",
      description: "Read authorized KB document metadata and initial canonical text.",
      category: "knowledge",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 5000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: { kbId: { type: "string" }, documentId: { type: "string" } },
        required: ["kbId", "documentId"],
      },
      async execute(raw, ctx) {
        const { kbId, documentId } = (raw ?? {}) as { kbId?: string; documentId?: string };
        const repo = new SqliteKnowledgeRepository();
        const doc = repo.getDocument(ctx.actor, String(kbId), String(documentId));
        if (!doc) throw new Error("Authorized document not found");
        const chunks = repo.listChunks(ctx.actor, String(kbId), String(documentId));
        return {
          document: { id: doc.id, title: doc.title, sourceType: doc.sourceType, revision: doc.activeRevision, chunkCount: doc.chunkCount },
          previewText: chunks.slice(0, 6).map((c) => c.originalText).join("\n\n").slice(0, 6000),
        };
      },
    },
    {
      id: "knowledge_chunk_read",
      name: "Read KB Document Chunks",
      description: "Read paginated chunks with offsets and page numbers for an authorized document.",
      category: "knowledge",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 5000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: { kbId: { type: "string" }, documentId: { type: "string" }, limit: { type: "number" } },
        required: ["kbId", "documentId"],
      },
      async execute(raw, ctx) {
        const { kbId, documentId, limit } = (raw ?? {}) as { kbId?: string; documentId?: string; limit?: number };
        const chunks = new SqliteKnowledgeRepository().listChunks(ctx.actor, String(kbId), String(documentId));
        return {
          totalChunks: chunks.length,
          chunks: chunks.slice(0, Math.min(20, limit ?? 8)).map((c) => ({
            id: c.id,
            chunkIndex: c.chunkIndex,
            pageNumber: c.pageNumber,
            sectionPath: c.sectionPath,
            offsetStart: c.offsetStart,
            offsetEnd: c.offsetEnd,
            text: c.originalText,
          })),
        };
      },
    },
    {
      id: "knowledge_document_summarize",
      name: "Summarize KB Documents",
      description: "Run grounded knowledge analysis summarization across selected KB documents.",
      category: "knowledge",
      riskClass: "EXTERNAL_READ",
      sideEffect: "none",
      externalTransmission: true,
      timeoutMs: 25_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "research:execute"],
      inputSchema: {
        type: "object",
        properties: { kbIds: { type: "array", items: { type: "string" } }, documentIds: { type: "array", items: { type: "string" } }, focusPrompt: { type: "string" } },
        required: ["kbIds"],
      },
      async execute(raw, ctx) {
        const { kbIds, documentIds, focusPrompt } = (raw ?? {}) as {
          kbIds?: string[];
          documentIds?: string[];
          focusPrompt?: string;
        };
        return runKnowledgeAnalysisOperation({
          actor: ctx.actor,
          operation: "summarize_document",
          kbIds: kbIds ?? [],
          documentIds,
          focusPrompt,
          apiKeys: ctx.apiKeys ?? {},
          signal: ctx.signal,
        });
      },
    },

    // ── PROJECT TOOLS ────────────────────────────────────────
    {
      id: "project_information",
      name: "Project Overview & Stats",
      description: "Read authorized project metadata, instructions summary, and resource counts.",
      category: "projects",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { projectId: { type: "string" } } },
      async execute(raw, ctx) {
        const projectId = String((raw as { projectId?: string })?.projectId ?? ctx.projectId ?? "");
        const repo = new SqliteProjectRepository();
        const project = repo.requireProject(ctx.actor, projectId);
        const stats = repo.getProjectStats(ctx.actor, project.id);
        return { project: { id: project.id, name: project.name, description: project.description, status: project.status, tags: project.tags }, stats };
      },
    },
    {
      id: "project_search",
      name: "Authorized Project Search",
      description: "Search across an owned project's notes, files, sources, chats, and research.",
      category: "projects",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 5000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" }, projectId: { type: "string" } },
        required: ["query"],
      },
      async execute(raw, ctx) {
        const { query, projectId } = (raw ?? {}) as { query?: string; projectId?: string };
        return searchAuthorizedScope(ctx.actor, {
          query: String(query ?? ""),
          projectId: projectId ?? ctx.projectId,
          workspaceId: ctx.workspaceId,
          limit: 12,
        });
      },
    },
    {
      id: "project_files_list",
      name: "List Project Files",
      description: "List attached file references inside an authorized project.",
      category: "projects",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { projectId: { type: "string" } } },
      async execute(raw, ctx) {
        const pid = String((raw as { projectId?: string })?.projectId ?? ctx.projectId ?? "");
        return new SqliteProjectFileRepository().listFiles(ctx.actor, pid);
      },
    },
    {
      id: "project_note_read",
      name: "Read Project Note",
      description: "Read a specific Markdown note inside an authorized project.",
      category: "projects",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: { projectId: { type: "string" }, noteId: { type: "string" } },
        required: ["noteId"],
      },
      async execute(raw, ctx) {
        const { projectId, noteId } = (raw ?? {}) as { projectId?: string; noteId?: string };
        const note = new SqliteProjectNoteRepository().getNote(
          ctx.actor,
          String(projectId ?? ctx.projectId ?? ""),
          String(noteId)
        );
        if (!note) throw new Error("Project note not found");
        return note;
      },
    },
    {
      id: "project_note_create",
      name: "Create Project Note",
      description: "Create a persistent Markdown note inside an authorized project (requires approval).",
      category: "projects",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: true,
      timeoutMs: 5000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: { projectId: { type: "string" }, title: { type: "string" }, contentMarkdown: { type: "string" } },
        required: ["title", "contentMarkdown"],
      },
      async execute(raw, ctx) {
        const { projectId, title, contentMarkdown } = (raw ?? {}) as {
          projectId?: string;
          title?: string;
          contentMarkdown?: string;
        };
        return new SqliteProjectNoteRepository().createNote(ctx.actor, String(projectId ?? ctx.projectId ?? ""), {
          title: String(title ?? "Agent Note"),
          contentMarkdown: String(contentMarkdown ?? ""),
        });
      },
    },
    {
      id: "project_note_update",
      name: "Update Project Note",
      description: "Update an existing Markdown note inside an authorized project (requires approval).",
      category: "projects",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: true,
      timeoutMs: 5000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: { projectId: { type: "string" }, noteId: { type: "string" }, contentMarkdown: { type: "string" } },
        required: ["noteId", "contentMarkdown"],
      },
      async execute(raw, ctx) {
        const { projectId, noteId, contentMarkdown } = (raw ?? {}) as {
          projectId?: string;
          noteId?: string;
          contentMarkdown?: string;
        };
        const updated = new SqliteProjectNoteRepository().updateNote(
          ctx.actor,
          String(projectId ?? ctx.projectId ?? ""),
          String(noteId),
          { contentMarkdown }
        );
        if (!updated) throw new Error("Project note not found");
        return updated;
      },
    },
    {
      id: "project_sources_list",
      name: "List Project Saved Sources",
      description: "List saved URLs and annotations inside an authorized project.",
      category: "projects",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { projectId: { type: "string" } } },
      async execute(raw, ctx) {
        const pid = String((raw as { projectId?: string })?.projectId ?? ctx.projectId ?? "");
        return new SqliteProjectSourceRepository().listSources(ctx.actor, pid);
      },
    },

    // ── MEMORY TOOLS ─────────────────────────────────────────
    {
      id: "memory_search",
      name: "Search Scoped AI Memory",
      description: "List permitted personal, project, or current-agent memory records.",
      category: "memory",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: { search: { type: "string" }, scope: { type: "string" }, limit: { type: "number" } },
      },
      async execute(raw, ctx) {
        const { search, scope, limit } = (raw ?? {}) as {
          search?: string;
          scope?: "personal" | "workspace" | "project" | "agent";
          limit?: number;
        };
        const repo = new SqliteMemoryRepository();
        const prefs = repo.getPreferences(ctx.actor);
        if (!prefs.memoryEnabled) {
          return { memoryEnabled: false, items: [] };
        }
        return {
          memoryEnabled: true,
          items: repo.listMemories(ctx.actor, {
            scope,
            projectId: scope === "project" ? ctx.projectId : undefined,
            agentId: scope === "agent" ? ctx.agentId : undefined,
            search,
            limit: Math.min(25, limit ?? 10),
          }),
        };
      },
    },
    {
      id: "memory_suggest",
      name: "Suggest Memory for User Review",
      description: "Create a pending AI-suggested memory entry without auto-confirming.",
      category: "memory",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 4000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: { content: { type: "string" }, category: { type: "string" } },
        required: ["content"],
      },
      async execute(raw, ctx) {
        const { content, category } = (raw ?? {}) as { content?: string; category?: string };
        return new SqliteMemoryRepository().createMemory(ctx.actor, {
          scope: ctx.agentId ? "agent" : ctx.projectId ? "project" : "personal",
          projectId: ctx.projectId,
          agentId: ctx.agentId,
          category: (category as "reusable_context") ?? "reusable_context",
          content: String(content ?? ""),
          origin: "AI_SUGGESTED",
        });
      },
    },
    {
      id: "memory_create",
      name: "Persist Confirmed Memory",
      description: "Persist an explicit memory record (requires approval unless user initiated).",
      category: "memory",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: true,
      timeoutMs: 4000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          content: { type: "string" },
          scope: { type: "string" },
          category: { type: "string" },
        },
        required: ["content"],
      },
      async execute(raw, ctx) {
        const { content, scope, category } = (raw ?? {}) as {
          content?: string;
          scope?: "personal" | "project" | "agent";
          category?: string;
        };
        return new SqliteMemoryRepository().createMemory(ctx.actor, {
          scope: scope ?? (ctx.projectId ? "project" : "personal"),
          projectId: scope === "project" ? ctx.projectId : undefined,
          agentId: scope === "agent" ? ctx.agentId : undefined,
          category: (category as "user_preference") ?? "user_preference",
          content: String(content ?? ""),
          origin: "USER_CONFIRMED",
        });
      },
    },

    // ── DOCUMENTS & ATTACHMENTS ──────────────────────────────
    {
      id: "attachment_metadata",
      name: "Read Attachment Metadata",
      description: "Inspect persisted attachment modality, size, state, and truncation info.",
      category: "documents",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 3000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { attachmentId: { type: "string" } }, required: ["attachmentId"] },
      async execute(raw, ctx) {
        const id = String((raw as { attachmentId?: string })?.attachmentId ?? "");
        const rec = new SqliteAttachmentRepository().getAttachment(ctx.actor, id);
        if (!rec) throw new Error("Attachment not found");
        return {
          id: rec.id,
          fileName: rec.fileName,
          mimeType: rec.mimeType,
          modality: rec.modality,
          processingState: rec.processingState,
          sizeBytes: rec.sizeBytes,
          truncated: rec.truncated,
        };
      },
    },
    {
      id: "attachment_text_read",
      name: "Read Attachment Extracted Text",
      description: "Read extracted text from an authorized persistent attachment.",
      category: "documents",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { attachmentId: { type: "string" } }, required: ["attachmentId"] },
      async execute(raw, ctx) {
        const id = String((raw as { attachmentId?: string })?.attachmentId ?? "");
        const rec = new SqliteAttachmentRepository().getAttachment(ctx.actor, id);
        if (!rec) throw new Error("Attachment not found");
        return {
          id: rec.id,
          fileName: rec.fileName,
          text: (rec.extractedText ?? "").slice(0, 12_000),
          truncated: Boolean(rec.truncated || (rec.extractedText?.length ?? 0) > 12_000),
        };
      },
    },
    {
      id: "document_compare",
      name: "Compare Two KB Documents",
      description: "Fetch side-by-side excerpts from two authorized KB documents for comparison.",
      category: "documents",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 5000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: { kbId: { type: "string" }, docIdA: { type: "string" }, docIdB: { type: "string" } },
        required: ["kbId", "docIdA", "docIdB"],
      },
      async execute(raw, ctx) {
        const { kbId, docIdA, docIdB } = (raw ?? {}) as { kbId?: string; docIdA?: string; docIdB?: string };
        const repo = new SqliteKnowledgeRepository();
        const a = repo.getDocument(ctx.actor, String(kbId), String(docIdA));
        const b = repo.getDocument(ctx.actor, String(kbId), String(docIdB));
        if (!a || !b) throw new Error("Both KB documents must belong to an authorized KB");
        const chunksA = repo.listChunks(ctx.actor, String(kbId), a.id).slice(0, 4);
        const chunksB = repo.listChunks(ctx.actor, String(kbId), b.id).slice(0, 4);
        return {
          documentA: { id: a.id, title: a.title, excerpt: chunksA.map((c) => c.originalText).join("\n").slice(0, 3500) },
          documentB: { id: b.id, title: b.title, excerpt: chunksB.map((c) => c.originalText).join("\n").slice(0, 3500) },
        };
      },
    },

    // ── SEARCH & RESEARCH ────────────────────────────────────
    {
      id: "academic_search",
      name: "Academic Literature Search",
      description: "Query arXiv, Crossref, and OpenAlex for scholarly papers and DOIs.",
      category: "search",
      riskClass: "EXTERNAL_READ",
      sideEffect: "none",
      externalTransmission: true,
      timeoutMs: 12_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "research:execute"],
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" }, maxResults: { type: "number" } },
        required: ["query"],
      },
      async execute(raw, ctx) {
        const { query, maxResults } = (raw ?? {}) as { query?: string; maxResults?: number };
        const res = await searchAcademicCatalogs(String(query ?? ""), Math.min(10, maxResults ?? 5), ctx.signal);
        return res;
      },
    },
    {
      id: "web_search",
      name: "SearXNG Web Search",
      description: "Execute meta-web search via self-hosted SearXNG when Docker service is reachable.",
      category: "search",
      riskClass: "EXTERNAL_READ",
      sideEffect: "none",
      externalTransmission: true,
      timeoutMs: 12_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "research:execute"],
      inputSchema: {
        type: "object",
        properties: { query: { type: "string" }, maxResults: { type: "number" } },
        required: ["query"],
      },
      isAvailable() {
        const env = getEngineEnvConfig();
        if (!env.enableWeb) {
          return { available: false, reason: "Web search disabled by configuration" };
        }
        return { available: true };
      },
      async execute(raw, ctx) {
        const health = await checkSearxngHealth();
        if (!health.healthy) {
          return {
            status: "UNAVAILABLE",
            reason: `SearXNG unavailable locally (${health.detail ?? "Docker deferred"})`,
            results: [],
          };
        }
        const { query, maxResults } = (raw ?? {}) as { query?: string; maxResults?: number };
        return searchSearxng({
          query: String(query ?? ""),
          mode: "pro",
          maxResults: Math.min(10, maxResults ?? 5),
        }, ctx.signal);
      },
    },
    {
      id: "research_plan_create",
      name: "Create Structured Research Plan",
      description: "Decompose a question into prioritized sub-questions and search queries.",
      category: "research",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 10_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "research:execute"],
      inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      async execute(raw, ctx) {
        const query = String((raw as { query?: string })?.query ?? "");
        const intent = await inferResearchIntent(query, "deep", ctx.apiKeys ?? {}, ctx.signal);
        return generateResearchPlan(query, intent, "auto", ctx.apiKeys ?? {}, undefined, ctx.signal);
      },
    },
    {
      id: "research_sources_list",
      name: "List Research Run Sources",
      description: "List discovered/verified sources belonging to an owned research run.",
      category: "research",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { researchId: { type: "string" } }, required: ["researchId"] },
      async execute(raw, ctx) {
        const rid = String((raw as { researchId?: string })?.researchId ?? ctx.researchId ?? "");
        const run = getResearchRepository().getRun(rid, ctx.actor.ownerScope);
        if (!run) throw new Error("Research run not found");
        return getResearchRepository().getSources(rid);
      },
    },
    {
      id: "research_evidence_search",
      name: "List Research Evidence Passages",
      description: "Retrieve extracted evidence quotes and provenance from an owned research run.",
      category: "research",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { researchId: { type: "string" } }, required: ["researchId"] },
      async execute(raw, ctx) {
        const rid = String((raw as { researchId?: string })?.researchId ?? ctx.researchId ?? "");
        const run = getResearchRepository().getRun(rid, ctx.actor.ownerScope);
        if (!run) throw new Error("Research run not found");
        return getResearchRepository().getEvidence(rid).slice(0, 25);
      },
    },
    {
      id: "research_claims_list",
      name: "List Research Verified Claims",
      description: "Inspect verified claims, confidence ratings, and contradictions for a run.",
      category: "research",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { researchId: { type: "string" } }, required: ["researchId"] },
      async execute(raw, ctx) {
        const rid = String((raw as { researchId?: string })?.researchId ?? ctx.researchId ?? "");
        const repo = getResearchRepository();
        const run = repo.getRun(rid, ctx.actor.ownerScope);
        if (!run) throw new Error("Research run not found");
        return {
          claims: repo.getClaims(rid),
          contradictions: repo.getContradictions(rid),
        };
      },
    },
    {
      id: "research_report_read",
      name: "Read Research Run Report",
      description: "Read the synthesized report overview/details for an owned research run.",
      category: "research",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 4000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { researchId: { type: "string" } }, required: ["researchId"] },
      async execute(raw, ctx) {
        const rid = String((raw as { researchId?: string })?.researchId ?? ctx.researchId ?? "");
        const run = getResearchRepository().getRun(rid, ctx.actor.ownerScope);
        if (!run) throw new Error("Research run not found");
        const report = getResearchRepository().getReport(rid);
        if (!report) return { status: run.state, report: null };
        return { status: run.state, overview: report.overview, keyInsights: report.keyInsights, details: report.details.slice(0, 6000) };
      },
    },
    {
      id: "research_run_start",
      name: "Prepare Deep Research Job",
      description: "Create a validated research intake & plan reference for deep research execution (requires approval).",
      category: "research",
      riskClass: "EXTERNAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: true,
      requiresApprovalByDefault: true,
      timeoutMs: 10_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "research:execute"],
      inputSchema: { type: "object", properties: { query: { type: "string" }, preset: { type: "string" } }, required: ["query"] },
      async execute(raw, ctx) {
        const { query, preset } = (raw ?? {}) as { query?: string; preset?: string };
        return {
          status: "READY_FOR_RESEARCH_ROUTE",
          query: String(query ?? ""),
          preset: preset ?? "standard",
          projectId: ctx.projectId,
          note: "Submit via /api/research with workflowMode=research to launch the background 16-state orchestrator.",
        };
      },
    },

    // ── AGENTS & SKILLS ──────────────────────────────────────
    {
      id: "skill_list",
      name: "List Available Skills",
      description: "Search lightweight metadata for authorized built-in and custom skills.",
      category: "skills",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 3000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: { type: "object", properties: { search: { type: "string" }, category: { type: "string" } } },
      async execute(raw, ctx) {
        const { search, category } = (raw ?? {}) as { search?: string; category?: string };
        return new SqliteSkillRepository()
          .listSkills(ctx.actor, { search, category, projectId: ctx.projectId })
          .slice(0, 30)
          .map((s) => ({ id: s.id, name: s.name, slug: s.slug, category: s.category, description: s.description }));
      },
    },
    {
      id: "skill_execute",
      name: "Resolve & Apply Skill Template",
      description: "Load an authorized skill version, validate inputs, and render structured prompt instructions.",
      category: "skills",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 5000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: { skillId: { type: "string" }, inputs: { type: "object" } },
        required: ["skillId"],
      },
      async execute(raw, ctx) {
        const { skillId, inputs } = (raw ?? {}) as { skillId?: string; inputs?: Record<string, unknown> };
        const repo = new SqliteSkillRepository();
        const skill = repo.requireSkill(ctx.actor, String(skillId ?? ""));
        const substituted = substituteSkillVariables(
          skill.instructionsMarkdown,
          skill.variables,
          inputs ?? {}
        );
        if (substituted.missingRequired.length > 0) {
          throw new Error(`Missing required skill inputs: ${substituted.missingRequired.join(", ")}`);
        }
        return {
          skillId: skill.id,
          name: skill.name,
          version: skill.activeVersion,
          resolvedInstructions: substituted.resolvedText,
          requestedTools: skill.requestedTools,
        };
      },
    },
    {
      id: "agent_delegate",
      name: "Delegate Subtask to Specialist Agent",
      description: "Run a bounded child agent execution sharing parent budgets and intersected permissions.",
      category: "agents",
      riskClass: "READ_ONLY",
      sideEffect: "delegation",
      externalTransmission: false,
      timeoutMs: 45_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "research:execute"],
      inputSchema: {
        type: "object",
        properties: { targetAgentId: { type: "string" }, task: { type: "string" } },
        required: ["targetAgentId", "task"],
      },
      async execute() {
        // Intercepted directly by AgentRunner delegation coordinator to pass live parent budget & stack!
        throw new Error("agent_delegate must execute inside an active AgentRunner delegation context");
      },
    },

    // ── EXPLICITLY UNAVAILABLE SANDBOX CONTRACT ──────────────
    {
      id: "code_execution_sandbox",
      name: "Code Execution Sandbox (Future)",
      description: "Isolated code/Python/shell sandbox contract; strictly unavailable in Phase 6.",
      category: "data_analysis",
      riskClass: "UNAVAILABLE",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 1000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke"],
      inputSchema: { type: "object", properties: { code: { type: "string" } } },
      isAvailable() {
        return {
          available: false,
          reason: "UNAVAILABLE: Code/shell sandbox execution is disabled in Phase 6.",
        };
      },
      async execute() {
        return {
          status: "UNAVAILABLE",
          reason: "Code/shell sandbox execution is not implemented in Phase 6.",
        };
      },
    },
  ];

  return tools;
}

export function ensureBuiltinToolsRegistered(registry: ToolRegistry): void {
  if (!registeredFlag) {
    for (const tool of createBuiltinToolDefinitions()) {
      registry.register(tool);
    }
    registeredFlag = true;
  } else {
    // Also ensure custom test registries get populated cleanly
    for (const tool of createBuiltinToolDefinitions()) {
      if (!registry.get(tool.id)) {
        registry.register(tool);
      }
    }
  }
}

export function toToolMetadata(
  tool: ToolDefinition,
  ctx?: Parameters<NonNullable<ToolDefinition["isAvailable"]>>[0]
): ToolMetadata {
  const avail = tool.isAvailable ? tool.isAvailable(ctx) : { available: true };
  const status: CapabilityStatus = avail.available
    ? "AVAILABLE"
    : tool.riskClass === "UNAVAILABLE"
      ? "UNAVAILABLE"
      : "UNAVAILABLE";
  return {
    id: tool.id,
    name: tool.name,
    description: tool.description,
    category: (tool.category ?? "utility") as ToolMetadata["category"],
    riskClass: avail.available ? (tool.riskClass ?? "READ_ONLY") : "UNAVAILABLE",
    requiredPermissions: [...tool.requiredPermissions],
    requiredResources: [...(tool.requiredResources ?? [])],
    externalTransmission: Boolean(tool.externalTransmission),
    sideEffect: tool.sideEffect ?? "none",
    timeoutMs: tool.timeoutMs ?? 10_000,
    supportsCancellation: tool.supportsCancellation ?? true,
    requiresApprovalByDefault: Boolean(tool.requiresApprovalByDefault),
    availability: status,
    ...(avail.reason ? { availabilityReason: avail.reason } : {}),
    inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
    sourceType: tool.pluginId ? "plugin" : "builtin",
    ...(tool.pluginId ? { pluginId: tool.pluginId } : {}),
  };
}
