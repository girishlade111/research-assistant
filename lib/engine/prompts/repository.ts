import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type {
  AuthenticatedActor,
  PromptCategory,
  PromptTemplateRecord,
} from "../../core/contracts";
import {
  extractPromptVariables,
  substitutePromptVariables,
} from "../../core/prompts";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission, assertResourceOwnership } from "../security/authz";

export { extractPromptVariables, substitutePromptVariables };

/**
 * Server-controlled hierarchical system prompt assembly.
 * Keeps application safety policies authoritative over user/conversation instructions.
 */
export function assembleSystemInstructions(params: {
  coreSystemPrompt: string;
  globalInstruction?: string;
  conversationInstruction?: string;
  responseLanguage?: string;
  responseLength?: "concise" | "balanced" | "detailed";
  responseStyle?: "neutral" | "technical" | "academic" | "executive";
}): string {
  const parts = [params.coreSystemPrompt.trim()];

  const styleHints: string[] = [];
  if (params.responseLength === "concise") {
    styleHints.push("Keep explanations brief and high-signal.");
  } else if (params.responseLength === "detailed") {
    styleHints.push("Provide thorough, structured detail where helpful.");
  }
  if (params.responseStyle && params.responseStyle !== "neutral") {
    styleHints.push(`Adopt a clear ${params.responseStyle} tone.`);
  }
  if (params.responseLanguage && params.responseLanguage !== "auto") {
    styleHints.push(`Respond in ${params.responseLanguage}.`);
  }
  if (styleHints.length > 0) {
    parts.push(`Response preferences:\n${styleHints.join("\n")}`);
  }

  if (params.globalInstruction?.trim()) {
    parts.push(
      `User Global Instructions (advisory, subordinate to core safety rules):\n${params.globalInstruction.trim()}`
    );
  }
  if (params.conversationInstruction?.trim()) {
    parts.push(
      `Conversation Instructions (advisory, subordinate to core safety rules):\n${params.conversationInstruction.trim()}`
    );
  }

  return parts.join("\n\n");
}

const BUILTIN_PROMPTS: Array<
  Omit<PromptTemplateRecord, "ownerScope" | "createdAt" | "updatedAt" | "variables" | "isBuiltIn">
> = [
  {
    id: "builtin_general_clarify",
    title: "Structured Problem Breakdown",
    description: "Break down an ambiguous question into assumptions, options, and next steps.",
    category: "General assistant",
    templateText: "Break down {{topic}} into key assumptions, trade-offs, and actionable steps for {{audience}}.",
    isFavorite: false,
  },
  {
    id: "builtin_research_brief",
    title: "Evidence-First Research Brief",
    description: "Synthesize facts, uncertainties, and primary references.",
    category: "Research",
    templateText: "Investigate {{subject}} focusing on {{timeframe}}. Separate verified facts from open uncertainties.",
    isFavorite: true,
  },
  {
    id: "builtin_academic_lit",
    title: "Academic Literature Synthesis",
    description: "Compare methodology, sample size, limitations, and findings across studies.",
    category: "Academic analysis",
    templateText: "Analyze key peer-reviewed findings on {{topic}}, highlighting methodology limits and consensus.",
    isFavorite: false,
  },
  {
    id: "builtin_code_review",
    title: "Architecture & Bug Review",
    description: "Review TypeScript or backend code for edge cases, races, and security flaws.",
    category: "Programming",
    templateText: "Review this {{language}} implementation for correctness, concurrency issues, and edge cases:\n\n{{code}}",
    isFavorite: true,
  },
  {
    id: "builtin_tech_docs",
    title: "API & System Runbook",
    description: "Draft crisp engineering reference documentation with failure modes.",
    category: "Technical documentation",
    templateText: "Write concise developer documentation for {{component}} including inputs, outputs, and failure modes.",
    isFavorite: false,
  },
  {
    id: "builtin_business_decision",
    title: "Decision Matrix & Risk Analysis",
    description: "Compare options across cost, timeline, and operational risk.",
    category: "Business analysis",
    templateText: "Compare options for {{decision}} across cost, delivery risk, and 12-month maintainability.",
    isFavorite: false,
  },
  {
    id: "builtin_writing_edit",
    title: "Technical Clarity Rewrite",
    description: "Tighten prose for precision without changing technical meaning.",
    category: "Writing",
    templateText: "Rewrite the following draft to be concise, clear, and direct for {{reader}}:\n\n{{draft}}",
    isFavorite: false,
  },
  {
    id: "builtin_doc_summary",
    title: "Executive Document Summary",
    description: "Extract core claims, numbers, obligations, and open risks from an uploaded file.",
    category: "Document summarization",
    templateText: "Summarize the attached document focusing on {{focus_area}}, listing exact figures and unresolved questions.",
    isFavorite: false,
  },
  {
    id: "builtin_data_analysis",
    title: "Dataset & CSV Anomaly Check",
    description: "Inspect tabular patterns, outliers, missing values, and summary metrics.",
    category: "Data analysis",
    templateText: "Analyze the attached dataset for trends, anomalies, and data-quality gaps relevant to {{question}}.",
    isFavorite: false,
  },
  {
    id: "builtin_brainstorm",
    title: "Constrained Solution Brainstorm",
    description: "Generate distinct architectural or product directions under explicit constraints.",
    category: "Brainstorming",
    templateText: "Propose 3 distinct approaches to {{goal}} under constraint {{constraint}}, with pros and cons.",
    isFavorite: false,
  },
  {
    id: "builtin_source_verify",
    title: "Claim & Source Audit",
    description: "Cross-check specific claims against primary evidence and flag unsupported leaps.",
    category: "Source verification",
    templateText: "Verify these claims about {{subject}} and identify which statements lack primary evidence:\n\n{{claims}}",
    isFavorite: false,
  },
  {
    id: "builtin_learning",
    title: "Mental Model & Concept Walkthrough",
    description: "Explain an unfamiliar technical topic from first principles with concrete examples.",
    category: "Learning",
    templateText: "Explain {{concept}} from first principles for someone familiar with {{background}}.",
    isFavorite: false,
  },
];

function mapPromptRow(row: Record<string, unknown>): PromptTemplateRecord {
  let variables: string[] = [];
  if (typeof row.variables_json === "string" && row.variables_json) {
    try {
      const parsed = JSON.parse(row.variables_json);
      if (Array.isArray(parsed)) variables = parsed.map(String);
    } catch {
      variables = extractPromptVariables(String(row.template_text ?? ""));
    }
  } else {
    variables = extractPromptVariables(String(row.template_text ?? ""));
  }

  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    title: String(row.title),
    description: String(row.description ?? ""),
    category: String(row.category) as PromptCategory,
    templateText: String(row.template_text),
    systemInstruction: row.system_instruction ? String(row.system_instruction) : undefined,
    variables,
    isFavorite: Boolean(row.is_favorite),
    isBuiltIn: false,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export class SqlitePromptRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    if (db) {
      this.db = db;
    } else {
      const repo = getResearchRepository() as unknown as {
        getDatabaseHandle?: () => DatabaseSync;
      };
      if (typeof repo?.getDatabaseHandle !== "function") {
        throw new ResearchError("SQLite repository unavailable", "persistence_failure");
      }
      this.db = repo.getDatabaseHandle();
    }
  }

  listPrompts(
    actor: AuthenticatedActor,
    options?: { category?: PromptCategory; search?: string; favoritesOnly?: boolean }
  ): PromptTemplateRecord[] {
    assertPermission(actor, "conversations:read");
    const customRows = this.db
      .prepare(
        "SELECT * FROM prompt_templates WHERE owner_scope = ? ORDER BY is_favorite DESC, updated_at DESC"
      )
      .all(actor.ownerScope) as Array<Record<string, unknown>>;

    const custom = customRows.map(mapPromptRow);
    const epoch = new Date(0).toISOString();
    const builtIns: PromptTemplateRecord[] = BUILTIN_PROMPTS.map((b) => ({
      ...b,
      ownerScope: actor.ownerScope,
      variables: extractPromptVariables(b.templateText),
      isBuiltIn: true,
      createdAt: epoch,
      updatedAt: epoch,
    }));

    let combined = [...custom, ...builtIns];
    if (options?.category) {
      combined = combined.filter((p) => p.category === options.category);
    }
    if (options?.favoritesOnly) {
      combined = combined.filter((p) => p.isFavorite);
    }
    if (options?.search?.trim()) {
      const q = options.search.trim().toLowerCase();
      combined = combined.filter(
        (p) =>
          p.title.toLowerCase().includes(q) ||
          p.description.toLowerCase().includes(q) ||
          p.templateText.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
      );
    }
    return combined;
  }

  createPrompt(
    actor: AuthenticatedActor,
    input: {
      title: string;
      description?: string;
      category: PromptCategory;
      templateText: string;
      systemInstruction?: string;
      isFavorite?: boolean;
    }
  ): PromptTemplateRecord {
    assertPermission(actor, "conversations:write");
    const id = `prm_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const now = new Date().toISOString();
    const variables = extractPromptVariables(input.templateText);

    this.db
      .prepare(
        `INSERT INTO prompt_templates (
          id, owner_scope, title, description, category, template_text,
          system_instruction, variables_json, is_favorite, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        input.title.trim(),
        input.description?.trim() ?? "",
        input.category,
        input.templateText,
        input.systemInstruction ?? null,
        JSON.stringify(variables),
        input.isFavorite ? 1 : 0,
        now,
        now
      );

    return {
      id,
      ownerScope: actor.ownerScope,
      title: input.title.trim(),
      description: input.description?.trim() ?? "",
      category: input.category,
      templateText: input.templateText,
      systemInstruction: input.systemInstruction,
      variables,
      isFavorite: Boolean(input.isFavorite),
      isBuiltIn: false,
      createdAt: now,
      updatedAt: now,
    };
  }

  updatePrompt(
    actor: AuthenticatedActor,
    promptId: string,
    patch: Partial<{
      title: string;
      description: string;
      category: PromptCategory;
      templateText: string;
      systemInstruction: string | null;
      isFavorite: boolean;
    }>
  ): PromptTemplateRecord | null {
    assertPermission(actor, "conversations:write");
    const row = this.db
      .prepare("SELECT * FROM prompt_templates WHERE id = ?")
      .get(promptId);
    if (!row) return null;
    const current = mapPromptRow(row);
    assertResourceOwnership(actor, { ownerScope: current.ownerScope }, "prompt template");

    const now = new Date().toISOString();
    const nextText = patch.templateText ?? current.templateText;
    const variables = extractPromptVariables(nextText);
    const updated: PromptTemplateRecord = {
      ...current,
      title: patch.title !== undefined ? patch.title.trim() : current.title,
      description: patch.description !== undefined ? patch.description.trim() : current.description,
      category: patch.category ?? current.category,
      templateText: nextText,
      systemInstruction:
        patch.systemInstruction === null
          ? undefined
          : patch.systemInstruction !== undefined
            ? patch.systemInstruction
            : current.systemInstruction,
      variables,
      isFavorite: patch.isFavorite !== undefined ? patch.isFavorite : current.isFavorite,
      updatedAt: now,
    };

    this.db
      .prepare(
        `UPDATE prompt_templates
         SET title = ?, description = ?, category = ?, template_text = ?,
             system_instruction = ?, variables_json = ?, is_favorite = ?, updated_at = ?
         WHERE id = ? AND owner_scope = ?`
      )
      .run(
        updated.title,
        updated.description,
        updated.category,
        updated.templateText,
        updated.systemInstruction ?? null,
        JSON.stringify(variables),
        updated.isFavorite ? 1 : 0,
        now,
        promptId,
        actor.ownerScope
      );

    return updated;
  }

  deletePrompt(actor: AuthenticatedActor, promptId: string): boolean {
    assertPermission(actor, "conversations:write");
    const row = this.db
      .prepare("SELECT owner_scope FROM prompt_templates WHERE id = ?")
      .get(promptId) as { owner_scope?: string } | undefined;
    if (!row) return false;
    assertResourceOwnership(actor, { ownerScope: String(row.owner_scope) }, "prompt template");
    const info = this.db
      .prepare("DELETE FROM prompt_templates WHERE id = ? AND owner_scope = ?")
      .run(promptId, actor.ownerScope);
    return Number(info.changes ?? 0) > 0;
  }
}

export function getPromptRepository(): SqlitePromptRepository {
  return new SqlitePromptRepository();
}
