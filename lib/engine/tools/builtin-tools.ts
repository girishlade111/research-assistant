import type { CapabilityStatus, ToolDefinition } from "../../core/contracts";
import type { ToolMetadata } from "../../core/tools";
import { getEngineEnvConfig, getBudgetLimitsForMode } from "../config";
import { SqliteAttachmentRepository } from "../attachments/repository";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { searchKnowledge } from "../knowledge/search";
import { runKnowledgeAnalysisOperation } from "../knowledge/rag";
import { SqliteMemoryRepository } from "../memory/repository";
import { SqliteProjectRepository } from "../projects/repository";
import { SqliteProjectResourceRepository } from "../projects/resources";
import { searchAuthorizedScope } from "../projects/search";
import { searchCrossrefWorks, searchOpenAlexWorks } from "../search/academic";
import { checkSearxngHealth, searchSearxng } from "../search/searxng";
import { buildDeterministicFallbackPlan } from "../research/planner";
import { deterministicIntent } from "../research/intent";
import { getResearchRepository } from "../run/store";
import { SqliteSkillRepository } from "../skills/repository";
import { substituteSkillVariables } from "../skills/parser";
import { SqliteConnectorRepository } from "../connectors/repository";
import { runConnectorSync } from "../connectors/sync";
import type {
  ArtifactType,
  ChartSpecModel,
  PresentationContentModel,
  SpreadsheetWorkbookModel,
} from "../../core/artifacts";
import { SqliteArtifactRepository } from "../artifacts/repository";
import {
  ArtifactGenerator,
  UNAVAILABLE_CODE_SANDBOX,
  generateDiagramFromText,
} from "../artifacts/generator";
import { exportArtifactBinary, type ArtifactExportFormat } from "../artifacts/exporters";
import {
  evaluateWorkbookFormulas,
  importCsvToWorkbook,
  summarizeSpreadsheetSheet,
} from "../artifacts/spreadsheet";
import {
  analyzeDatasetDeterministic,
  parseCsvOrJsonToDataset,
  renderChartSvg,
} from "../artifacts/data-analysis";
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
        const res = await searchKnowledge(
          ctx.actor,
          {
            query: String(input.query ?? ""),
            kbIds: input.kbIds,
            projectId: input.projectId ?? ctx.projectId,
            workspaceId: ctx.workspaceId,
            strategy: "auto",
            topK: Math.max(1, Math.min(12, Number(input.topK ?? 5))),
          }
        );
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
        const doc = repo.getDocument(ctx.actor, String(documentId));
        if (!doc || (kbId && doc.kbId !== kbId)) throw new Error("Authorized document not found");
        const chunks = repo.listDocumentChunks(ctx.actor, doc.id, doc.activeRevision);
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
        const { documentId, limit } = (raw ?? {}) as { kbId?: string; documentId?: string; limit?: number };
        const repo = new SqliteKnowledgeRepository();
        const doc = repo.getDocument(ctx.actor, String(documentId));
        if (!doc) throw new Error("Authorized document not found");
        const chunks = repo.listDocumentChunks(ctx.actor, doc.id, doc.activeRevision);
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
          operation: "summarize_doc",
          kbIds: kbIds ?? [],
          documentIds,
          focusPrompt,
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
        return new SqliteProjectResourceRepository().listProjectFiles(ctx.actor, pid);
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
        const note = new SqliteProjectResourceRepository()
          .listNotes(ctx.actor, String(projectId ?? ctx.projectId ?? ""))
          .find((n) => n.id === String(noteId));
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
        return new SqliteProjectResourceRepository().createNote(ctx.actor, String(projectId ?? ctx.projectId ?? ""), {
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
        const updated = new SqliteProjectResourceRepository().updateNote(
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
        return new SqliteProjectResourceRepository().listSavedSources(ctx.actor, pid);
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
        const a = repo.getDocument(ctx.actor, String(docIdA));
        const b = repo.getDocument(ctx.actor, String(docIdB));
        if (!a || !b || (kbId && (a.kbId !== kbId || b.kbId !== kbId))) {
          throw new Error("Both KB documents must belong to an authorized KB");
        }
        const chunksA = repo.listDocumentChunks(ctx.actor, a.id, a.activeRevision).slice(0, 4);
        const chunksB = repo.listDocumentChunks(ctx.actor, b.id, b.activeRevision).slice(0, 4);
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
        const q = String(query ?? "");
        const lim = Math.min(10, maxResults ?? 5);
        const [crossref, openalex] = await Promise.all([
          searchCrossrefWorks(q, Math.ceil(lim / 2), ctx.signal),
          searchOpenAlexWorks(q, Math.ceil(lim / 2), ctx.signal),
        ]);
        return { results: [...crossref, ...openalex].slice(0, lim) };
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
      async execute(raw) {
        const health = await checkSearxngHealth();
        if (!health.healthy) {
          return {
            status: "UNAVAILABLE",
            reason: `SearXNG unavailable locally (${health.error ?? "Docker deferred"})`,
            results: [],
          };
        }
        const { query, maxResults } = (raw ?? {}) as { query?: string; maxResults?: number };
        return searchSearxng({
          query: String(query ?? ""),
          maxResults: Math.min(10, maxResults ?? 5),
        });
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
      async execute(raw) {
        const query = String((raw as { query?: string })?.query ?? "");
        const intent = deterministicIntent({
          query,
          workflowMode: "research",
          mode: "deep",
          hasFiles: false,
          webSearchEnabled: true,
        });
        return buildDeterministicFallbackPlan(intent, getBudgetLimitsForMode("deep"));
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
        const run = getResearchRepository().getRun(rid);
        if (!run || run.sessionId !== ctx.actor.sessionId) throw new Error("Research run not found");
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
        const run = getResearchRepository().getRun(rid);
        if (!run || run.sessionId !== ctx.actor.sessionId) throw new Error("Research run not found");
        return getResearchRepository().getEvidenceList(rid).slice(0, 25);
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
        const run = repo.getRun(rid);
        if (!run || run.sessionId !== ctx.actor.sessionId) throw new Error("Research run not found");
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
        const run = getResearchRepository().getRun(rid);
        if (!run || run.sessionId !== ctx.actor.sessionId) throw new Error("Research run not found");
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

    // ── CONNECTOR TOOLS (PHASE 7) ────────────────────────────
    {
      id: "connector_browse_resources",
      name: "Browse or Search Connected External Resources",
      description: "List folders or search files/pages/messages across an authorized connected integration.",
      category: "connectors",
      riskClass: "EXTERNAL_READ",
      sideEffect: "none",
      externalTransmission: true,
      requiresApprovalByDefault: false,
      timeoutMs: 12_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          connectorInstanceId: { type: "string" },
          query: { type: "string" },
          folderId: { type: "string" },
          limit: { type: "number" },
        },
        required: ["connectorInstanceId"],
      },
      async execute(raw, ctx) {
        const { connectorInstanceId, query, folderId, limit } = (raw ?? {}) as {
          connectorInstanceId?: string;
          query?: string;
          folderId?: string;
          limit?: number;
        };
        return new SqliteConnectorRepository().browseResources(
          ctx.actor,
          String(connectorInstanceId ?? ctx.connectorInstanceId ?? ""),
          {
            query,
            folderId,
            limit,
            projectId: ctx.projectId,
            allowedConnectorIds: ctx.permittedConnectorIds,
            signal: ctx.signal,
          }
        );
      },
    },
    {
      id: "connector_read_resource",
      name: "Read Connected External Resource",
      description: "Retrieve bounded untrusted content and provenance metadata from an authorized connector resource.",
      category: "connectors",
      riskClass: "EXTERNAL_READ",
      sideEffect: "none",
      externalTransmission: true,
      requiresApprovalByDefault: false,
      timeoutMs: 15_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          connectorInstanceId: { type: "string" },
          externalResourceId: { type: "string" },
        },
        required: ["connectorInstanceId", "externalResourceId"],
      },
      async execute(raw, ctx) {
        const { connectorInstanceId, externalResourceId } = (raw ?? {}) as {
          connectorInstanceId?: string;
          externalResourceId?: string;
        };
        return new SqliteConnectorRepository().readResource(
          ctx.actor,
          String(connectorInstanceId ?? ctx.connectorInstanceId ?? ""),
          String(externalResourceId ?? ""),
          {
            projectId: ctx.projectId,
            allowedConnectorIds: ctx.permittedConnectorIds,
            signal: ctx.signal,
          }
        );
      },
    },
    {
      id: "connector_import_to_knowledge",
      name: "Import Connector Resources to Knowledge Base",
      description: "Sync selected external resources into an authorized Knowledge Base with revision tracking.",
      category: "connectors",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: true,
      requiresApprovalByDefault: false,
      timeoutMs: 25_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          connectorInstanceId: { type: "string" },
          kbId: { type: "string" },
          resourceIds: { type: "array" },
        },
        required: ["connectorInstanceId", "kbId", "resourceIds"],
      },
      async execute(raw, ctx) {
        const { connectorInstanceId, kbId, resourceIds } = (raw ?? {}) as {
          connectorInstanceId?: string;
          kbId?: string;
          resourceIds?: string[];
        };
        return runConnectorSync(ctx.actor, {
          connectorInstanceId: String(connectorInstanceId ?? ctx.connectorInstanceId ?? ""),
          kbId: String(kbId ?? ""),
          mode: "manual_selected",
          resourceIds: Array.isArray(resourceIds) ? resourceIds.map(String) : [],
          signal: ctx.signal,
        });
      },
    },
    {
      id: "connector_external_write",
      name: "Execute Approved External Connector Write Action",
      description: "Perform an external write (send_email, post_message, create_event, create_page, create_issue) only after explicit approval.",
      category: "connectors",
      riskClass: "EXTERNAL_WRITE",
      sideEffect: "external_state",
      externalTransmission: true,
      requiresApprovalByDefault: true,
      timeoutMs: 15_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          connectorInstanceId: { type: "string" },
          operation: { type: "string" },
          payload: { type: "object" },
        },
        required: ["connectorInstanceId", "operation", "payload"],
      },
      async execute(raw, ctx) {
        const { connectorInstanceId, operation, payload } = (raw ?? {}) as {
          connectorInstanceId?: string;
          operation?: string;
          payload?: Record<string, unknown>;
        };
        return new SqliteConnectorRepository().executeApprovedWriteOperation(
          ctx.actor,
          String(connectorInstanceId ?? ctx.connectorInstanceId ?? ""),
          {
            operation: String(operation ?? ""),
            payload: payload ?? {},
            projectId: ctx.projectId,
            signal: ctx.signal,
          }
        );
      },
    },

    // ── PHASE 8 ARTIFACTS, DOCUMENTS, DATA & VISUALIZATION TOOLS ──
    {
      id: "artifact_create",
      name: "Create Persistent Artifact",
      description: "Create a persistent workspace artifact (DOCUMENT, MARKDOWN, SPREADSHEET, PRESENTATION, CHART, CODE, HTML, DIAGRAM, etc.).",
      category: "artifacts",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 10_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          artifactType: { type: "string" },
          contentText: { type: "string" },
          structuredData: { type: "object" },
          projectId: { type: "string" },
          tags: { type: "array" },
        },
        required: ["name", "artifactType"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as {
          name?: string;
          artifactType?: ArtifactType;
          contentText?: string;
          structuredData?: unknown;
          projectId?: string;
          tags?: string[];
        };
        const repo = new SqliteArtifactRepository();
        return repo.createArtifact(ctx.actor, {
          name: String(input.name ?? "Untitled Artifact"),
          artifactType: (input.artifactType ?? "DOCUMENT") as ArtifactType,
          contentText: input.contentText,
          structuredData: input.structuredData,
          projectId: input.projectId ?? ctx.projectId,
          workspaceId: ctx.workspaceId,
          conversationId: ctx.conversationId,
          researchId: ctx.researchId,
          agentExecutionId: ctx.executionId,
          tags: Array.isArray(input.tags) ? input.tags.map(String) : undefined,
          creationMethod: "agent",
          authorKind: "ai",
        });
      },
    },
    {
      id: "artifact_read",
      name: "Read Artifact",
      description: "Read a persistent artifact and its version history.",
      category: "artifacts",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 8_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          artifactId: { type: "string" },
          includeVersions: { type: "boolean" },
        },
        required: ["artifactId"],
      },
      async execute(raw, ctx) {
        const { artifactId, includeVersions } = (raw ?? {}) as {
          artifactId?: string;
          includeVersions?: boolean;
        };
        const repo = new SqliteArtifactRepository();
        const artifact = repo.requireArtifact(ctx.actor, String(artifactId ?? ""), ctx.projectId);
        return {
          artifact,
          ...(includeVersions ? { versions: repo.listVersions(ctx.actor, artifact.id) } : {}),
        };
      },
    },
    {
      id: "artifact_update",
      name: "Update Artifact Version",
      description: "Update an existing artifact, creating a new immutable version and downgrading verification if edited.",
      category: "artifacts",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 10_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          artifactId: { type: "string" },
          name: { type: "string" },
          contentText: { type: "string" },
          structuredData: { type: "object" },
          changeSummary: { type: "string" },
        },
        required: ["artifactId"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as {
          artifactId?: string;
          name?: string;
          contentText?: string;
          structuredData?: unknown;
          changeSummary?: string;
        };
        const repo = new SqliteArtifactRepository();
        repo.requireArtifact(ctx.actor, String(input.artifactId ?? ""), ctx.projectId);
        return repo.updateArtifact(ctx.actor, String(input.artifactId ?? ""), {
          name: input.name,
          contentText: input.contentText,
          structuredData: input.structuredData,
          changeSummary: input.changeSummary ?? "Updated via agent tool",
          authorKind: "ai",
        });
      },
    },
    {
      id: "artifact_list",
      name: "List Workspace Artifacts",
      description: "Search and list artifacts within the authorized workspace or project.",
      category: "artifacts",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 8_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          projectId: { type: "string" },
          artifactType: { type: "string" },
          search: { type: "string" },
        },
      },
      async execute(raw, ctx) {
        const { projectId, artifactType, search } = (raw ?? {}) as {
          projectId?: string;
          artifactType?: ArtifactType;
          search?: string;
        };
        return new SqliteArtifactRepository().listArtifacts(ctx.actor, {
          projectId: projectId ?? ctx.projectId,
          artifactType,
          search,
        });
      },
    },
    {
      id: "artifact_export",
      name: "Export Artifact File",
      description: "Export an artifact into DOCX, PDF, XLSX, PPTX, CSV, Markdown, HTML, JSON, SVG, or TXT.",
      category: "artifacts",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 15_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          artifactId: { type: "string" },
          format: { type: "string" },
        },
        required: ["artifactId", "format"],
      },
      async execute(raw, ctx) {
        const { artifactId, format } = (raw ?? {}) as {
          artifactId?: string;
          format?: ArtifactExportFormat;
        };
        const repo = new SqliteArtifactRepository();
        const artifact = repo.requireArtifact(ctx.actor, String(artifactId ?? ""), ctx.projectId);
        const out = await exportArtifactBinary(artifact, (format ?? "markdown") as ArtifactExportFormat);
        return {
          filename: out.filename,
          mimeType: out.mimeType,
          extension: out.extension,
          byteLength: out.buffer.byteLength,
          warnings: out.warnings,
          previewText:
            out.extension === "md" ||
            out.extension === "csv" ||
            out.extension === "json" ||
            out.extension === "html" ||
            out.extension === "txt" ||
            out.extension === "svg"
              ? out.buffer.toString("utf8").slice(0, 4000)
              : undefined,
        };
      },
    },
    {
      id: "document_generate",
      name: "Generate Structured Document",
      description: "Generate a structured document artifact from a template and authorized research/knowledge context.",
      category: "documents",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 25_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          prompt: { type: "string" },
          templateId: { type: "string" },
          researchId: { type: "string" },
          knowledgeBaseIds: { type: "array" },
          mockMode: { type: "boolean" },
        },
        required: ["name", "prompt"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as {
          name?: string;
          prompt?: string;
          templateId?: string;
          researchId?: string;
          knowledgeBaseIds?: string[];
          mockMode?: boolean;
        };
        return new ArtifactGenerator().generate(ctx.actor, {
          name: String(input.name ?? "Generated Document"),
          artifactType: "DOCUMENT",
          prompt: String(input.prompt ?? ""),
          templateId: input.templateId,
          projectId: ctx.projectId,
          workspaceId: ctx.workspaceId,
          researchId: input.researchId ?? ctx.researchId,
          kbIds: Array.isArray(input.knowledgeBaseIds)
            ? input.knowledgeBaseIds.map(String)
            : undefined,
          apiKeys: ctx.apiKeys ?? {},
          mockMode: input.mockMode ?? true,
        });
      },
    },
    {
      id: "spreadsheet_create",
      name: "Create Spreadsheet Artifact",
      description: "Create a formula-aware spreadsheet workbook artifact from CSV text or structured workbook JSON.",
      category: "data_analysis",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 12_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          csvText: { type: "string" },
          workbook: { type: "object" },
        },
        required: ["name"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as {
          name?: string;
          csvText?: string;
          workbook?: SpreadsheetWorkbookModel;
        };
        const rawWb = input.csvText
          ? importCsvToWorkbook(input.csvText, String(input.name ?? "Spreadsheet"))
          : (input.workbook ?? {
              title: String(input.name ?? "Spreadsheet"),
              activeSheetId: "sheet_1",
              sheets: [
                {
                  id: "sheet_1",
                  name: "Sheet 1",
                  freezeHeader: true,
                  columns: [
                    { key: "label", label: "Label", width: 24 },
                    { key: "value", label: "Value", width: 16 },
                  ],
                  rows: [],
                },
              ],
            });
        const evaluated = evaluateWorkbookFormulas(rawWb);
        return new SqliteArtifactRepository().createArtifact(ctx.actor, {
          name: String(input.name ?? "Spreadsheet"),
          artifactType: "SPREADSHEET",
          structuredData: evaluated,
          projectId: ctx.projectId,
          workspaceId: ctx.workspaceId,
          verificationStatus: "DETERMINISTIC_COMPUTED",
          creationMethod: "agent",
          authorKind: "ai",
        });
      },
    },
    {
      id: "spreadsheet_analyze",
      name: "Evaluate & Summarize Spreadsheet",
      description: "Safely evaluate workbook formulas (non-eval bounded engine) and summarize sheet metrics.",
      category: "data_analysis",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 10_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          artifactId: { type: "string" },
        },
        required: ["artifactId"],
      },
      async execute(raw, ctx) {
        const { artifactId } = (raw ?? {}) as { artifactId?: string };
        const repo = new SqliteArtifactRepository();
        const art = repo.requireArtifact(ctx.actor, String(artifactId ?? ""), ctx.projectId);
        if (art.artifactType !== "SPREADSHEET" || !art.structuredData) {
          throw new Error("Target artifact is not a SPREADSHEET");
        }
        const evaluated = evaluateWorkbookFormulas(art.structuredData as SpreadsheetWorkbookModel);
        const sheet =
          evaluated.sheets.find((s) => s.id === evaluated.activeSheetId) ?? evaluated.sheets[0];
        return {
          evaluated,
          summary: sheet ? summarizeSpreadsheetSheet(sheet) : null,
        };
      },
    },
    {
      id: "presentation_create",
      name: "Create Presentation Deck",
      description: "Create a structured multi-slide presentation artifact with theme, bullets, and speaker notes.",
      category: "artifacts",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 12_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          presentation: { type: "object" },
          templateId: { type: "string" },
          prompt: { type: "string" },
        },
        required: ["name"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as {
          name?: string;
          presentation?: PresentationContentModel;
          templateId?: string;
          prompt?: string;
        };
        if (input.presentation) {
          return new SqliteArtifactRepository().createArtifact(ctx.actor, {
            name: String(input.name ?? input.presentation.title ?? "Presentation"),
            artifactType: "PRESENTATION",
            structuredData: input.presentation,
            projectId: ctx.projectId,
            workspaceId: ctx.workspaceId,
            creationMethod: "agent",
            authorKind: "ai",
          });
        }
        return new ArtifactGenerator().generate(ctx.actor, {
          name: String(input.name ?? "Presentation Deck"),
          artifactType: "PRESENTATION",
          templateId: input.templateId,
          prompt: String(input.prompt ?? input.name ?? ""),
          projectId: ctx.projectId,
          workspaceId: ctx.workspaceId,
          apiKeys: ctx.apiKeys ?? {},
          mockMode: true,
        });
      },
    },
    {
      id: "dataset_analyze",
      name: "Analyze CSV or JSON Dataset",
      description: "Deterministically profile columns, duplicates, missing counts, and exact descriptive statistics without code execution.",
      category: "data_analysis",
      riskClass: "READ_ONLY",
      sideEffect: "none",
      externalTransmission: false,
      timeoutMs: 10_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:read"],
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string" },
          csvText: { type: "string" },
          jsonRows: { type: "array" },
        },
      },
      async execute(raw) {
        const input = (raw ?? {}) as {
          title?: string;
          csvText?: string;
          jsonRows?: Array<Record<string, unknown>>;
        };
        const dataset = parseCsvOrJsonToDataset(input);
        const analysis = analyzeDatasetDeterministic(dataset);
        return { dataset, analysis };
      },
    },
    {
      id: "chart_generate",
      name: "Generate SVG Chart Artifact",
      description: "Render an accessible deterministic SVG chart and persist it as a CHART artifact.",
      category: "data_analysis",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 10_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          spec: { type: "object" },
        },
        required: ["spec"],
      },
      async execute(raw, ctx) {
        const { name, spec } = (raw ?? {}) as { name?: string; spec?: ChartSpecModel };
        if (!spec) throw new Error("spec is required");
        const svg = renderChartSvg(spec);
        const artifact = new SqliteArtifactRepository().createArtifact(ctx.actor, {
          name: name ?? spec.title,
          artifactType: "CHART",
          contentText: svg,
          structuredData: spec,
          projectId: ctx.projectId,
          workspaceId: ctx.workspaceId,
          verificationStatus: "DETERMINISTIC_COMPUTED",
          creationMethod: "agent",
          authorKind: "ai",
        });
        return { artifact, svg };
      },
    },
    {
      id: "diagram_generate",
      name: "Generate Mermaid Diagram Artifact",
      description: "Build a structured Mermaid diagram from text steps and persist it as a DIAGRAM artifact.",
      category: "artifacts",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 10_000,
      supportsCancellation: false,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string" },
          diagramType: { type: "string" },
          description: { type: "string" },
        },
        required: ["name", "description"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as {
          name?: string;
          diagramType?: "flowchart" | "process" | "architecture" | "workflow" | "decision_tree" | "relationship" | "mindmap";
          description?: string;
        };
        const model = generateDiagramFromText(
          String(input.name ?? "Diagram"),
          input.diagramType ?? "flowchart",
          String(input.description ?? "")
        );
        return new SqliteArtifactRepository().createArtifact(ctx.actor, {
          name: String(input.name ?? "Diagram"),
          artifactType: "DIAGRAM",
          contentText: model.mermaidSource,
          structuredData: model,
          projectId: ctx.projectId,
          workspaceId: ctx.workspaceId,
          verificationStatus: "DETERMINISTIC_COMPUTED",
          creationMethod: "agent",
          authorKind: "ai",
        });
      },
    },
    {
      id: "research_to_artifact",
      name: "Transform Research Run into Artifact",
      description: "Convert a completed authorized deep research run into a DOCUMENT, PRESENTATION, or RESEARCH_REPORT artifact with preserved provenance.",
      category: "research",
      riskClass: "LOCAL_WRITE",
      sideEffect: "local_state",
      externalTransmission: false,
      requiresApprovalByDefault: false,
      timeoutMs: 25_000,
      supportsCancellation: true,
      requiredPermissions: ["tools:invoke", "conversations:write"],
      inputSchema: {
        type: "object",
        properties: {
          researchId: { type: "string" },
          artifactType: { type: "string" },
          name: { type: "string" },
          templateId: { type: "string" },
          mockMode: { type: "boolean" },
        },
        required: ["researchId"],
      },
      async execute(raw, ctx) {
        const input = (raw ?? {}) as {
          researchId?: string;
          artifactType?: ArtifactType;
          name?: string;
          templateId?: string;
          mockMode?: boolean;
        };
        return new ArtifactGenerator().generate(ctx.actor, {
          name: String(input.name ?? "Research Brief"),
          artifactType: (input.artifactType ?? "RESEARCH_REPORT") as ArtifactType,
          prompt: `Synthesize research run ${input.researchId ?? ""}`,
          researchId: String(input.researchId ?? ctx.researchId ?? ""),
          templateId: input.templateId,
          projectId: ctx.projectId,
          workspaceId: ctx.workspaceId,
          apiKeys: ctx.apiKeys ?? {},
          mockMode: input.mockMode ?? true,
        });
      },
    },

    // ── EXPLICITLY UNAVAILABLE SANDBOX CONTRACT ──────────────
    {
      id: "code_execution_sandbox",
      name: "Code Execution Sandbox (Future)",
      description: "Isolated Python/shell sandbox execution boundary; strictly unavailable locally in Phase 8 (use dataset_analyze).",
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
          available: UNAVAILABLE_CODE_SANDBOX.available,
          reason: UNAVAILABLE_CODE_SANDBOX.reason,
        };
      },
      async execute(raw, ctx) {
        return UNAVAILABLE_CODE_SANDBOX.execute(
          {
            executionId: ctx.executionId ?? "tool_sandbox_probe",
            language: "python",
            code: String((raw as { code?: string })?.code ?? ""),
            authorizedInputFileIds: [],
            cpuLimitMillicores: 250,
            memoryLimitMb: 256,
            timeoutMs: 5000,
            maxOutputBytes: 4096,
            networkPolicy: "disabled",
            filesystemPolicy: "ephemeral_readonly_inputs",
          },
          ctx.signal
        );
      },
    },
  ];

  return tools;
}

export function ensureBuiltinToolsRegistered(registry: ToolRegistry): void {
  for (const tool of createBuiltinToolDefinitions()) {
    if (!registry.has(tool.id)) {
      registry.register(tool);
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
    sourceType: tool.id.startsWith("mcp.")
      ? "mcp"
      : tool.id.startsWith("connector_")
        ? "connector"
        : tool.pluginId
          ? "plugin"
          : "builtin",
    ...(tool.pluginId ? { pluginId: tool.pluginId } : {}),
  };
}
