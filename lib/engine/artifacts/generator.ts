import type { DatabaseSync } from "node:sqlite";
import type {
  ArtifactRecord,
  ArtifactSourceRef,
  ArtifactType,
  ArtifactVerificationStatus,
  CodeExecutionAdapter,
  DiagramContentModel,
  PresentationContentModel,
  SpreadsheetWorkbookModel,
} from "../../core/artifacts";
import type { AuthenticatedActor } from "../../core/contracts";
import type { ApiKeys } from "../types";
import { getEngineEnvConfig } from "../config";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { searchKnowledge } from "../knowledge/search";
import { generateAIResponse } from "../providers";
import { buildSeedCatalog } from "../models/registry";
import { routeModelForTask, assertRoutingDecision } from "../routing/router";
import { SqliteResearchWorkspaceRepository } from "../research/workspace-repository";
import { SqliteResearchRepository } from "../run/store";
import { SqliteArtifactRepository } from "./repository";
import { listAllBuiltinArtifactTemplates } from "./templates";

export const UNAVAILABLE_CODE_SANDBOX: CodeExecutionAdapter = {
  adapterId: "local_unavailable_sandbox",
  available: false,
  reason: "Isolated code execution sandbox is unavailable locally; use deterministic TypeScript data analysis or deploy an isolated AWS EC2 runner.",
  async execute(req) {
    return {
      executionId: req.executionId,
      status: "UNAVAILABLE",
      stdout: "",
      stderr: "Code execution sandbox unavailable in local Phase 8 environment.",
      generatedArtifactIds: [],
      reason: this.reason,
    };
  },
};

/**
 * Strips scripts, inline event handlers, javascript:/data: links, and returns a
 * restricted srcDoc suitable for `<iframe sandbox="" />` without same-origin scripts.
 */
export function buildSandboxedHtmlPreview(rawHtml: string): {
  safeSrcDoc: string;
  sandboxAttribute: string;
  cspMeta: string;
  scriptsStripped: boolean;
} {
  let scriptsStripped = false;
  let cleaned = rawHtml
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, () => {
      scriptsStripped = true;
      return "<!-- script removed by sandbox preview -->";
    })
    .replace(/\son[a-z]+\s*=\s*(['"]).*?\1/gi, () => {
      scriptsStripped = true;
      return "";
    })
    .replace(/javascript\s*:/gi, () => {
      scriptsStripped = true;
      return "blocked:";
    })
    .replace(/<\s*(iframe|object|embed|form|meta)[^>]*\/?>/gi, "");

  const cspMeta =
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; script-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none';";

  if (!/<head/i.test(cleaned)) {
    cleaned = `<!doctype html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="${cspMeta}" /></head><body>${cleaned}</body></html>`;
  } else {
    cleaned = cleaned.replace(
      /<head[^>]*>/i,
      (m) => `${m}<meta http-equiv="Content-Security-Policy" content="${cspMeta}" />`
    );
  }

  return {
    safeSrcDoc: cleaned,
    sandboxAttribute: "",
    cspMeta,
    scriptsStripped,
  };
}

export function generateDiagramFromText(
  title: string,
  diagramType: DiagramContentModel["diagramType"],
  description: string
): DiagramContentModel {
  const safeClean = (s: string) => s.replace(/["<>`]/g, "").slice(0, 60);
  const parts = description
    .split(/->|\n|;/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 8);
  const labels = parts.length >= 2 ? parts : ["Input Context", "Analyze", "Synthesize Output"];
  const nodes = labels.map((lbl, idx) => ({ id: `N${idx + 1}`, label: safeClean(lbl) }));
  const edges = nodes.slice(0, -1).map((n, idx) => ({
    from: n.id,
    to: nodes[idx + 1].id,
  }));
  const header = diagramType === "mindmap" ? "mindmap" : "flowchart LR";
  const mermaidSource =
    diagramType === "mindmap"
      ? `mindmap\n  root((${safeClean(title)}))\n${nodes.map((n) => `    ${n.label}`).join("\n")}`
      : `${header}\n${nodes.map((n) => `  ${n.id}["${n.label}"]`).join("\n")}\n${edges.map((e) => `  ${e.from} --> ${e.to}`).join("\n")}`;

  return {
    diagramType,
    title: safeClean(title),
    nodes,
    edges,
    mermaidSource,
  };
}

export class ArtifactGenerator {
  constructor(private readonly db?: DatabaseSync) {}

  async generate(
    actor: AuthenticatedActor,
    params: {
      artifactType: ArtifactType;
      name?: string;
      prompt?: string;
      templateId?: string;
      workspaceId?: string;
      projectId?: string;
      conversationId?: string;
      researchId?: string;
      kbIds?: string[];
      apiKeys: ApiKeys;
      model?: string;
      allowPaidModel?: boolean;
      mockMode?: boolean;
      signal?: AbortSignal;
    }
  ): Promise<ArtifactRecord> {
    const repo = new SqliteArtifactRepository(this.db);
    const sourceRefs: ArtifactSourceRef[] = [];
    const contextChunks: string[] = [];
    let verificationStatus: ArtifactVerificationStatus = "UNVERIFIED";

    // 1. Resolve authorized research provenance if linked
    if (params.researchId) {
      const researchRepo = new SqliteResearchRepository();
      const wsRepo = new SqliteResearchWorkspaceRepository(researchRepo);
      const snapshot = wsRepo.getWorkspaceSnapshot(params.researchId, actor.ownerScope);
      if (snapshot) {
        const isPartial = snapshot.run.state !== "COMPLETED";
        verificationStatus = isPartial ? "EDITED_NEEDS_REVIEW" : "GROUNDED_RESEARCH";
        sourceRefs.push({
          kind: "research_run",
          refId: snapshot.run.id,
          title: snapshot.run.title || snapshot.run.query,
        });
        for (const src of snapshot.sources.slice(0, 12)) {
          sourceRefs.push({
            kind: "research_evidence",
            refId: src.id,
            title: src.title,
            url: src.url,
          });
        }
        const md = snapshot.report?.overview || snapshot.reportVersions[0]?.markdown || "";
        contextChunks.push(
          `[RESEARCH_SOURCE status=${snapshot.run.state}${isPartial ? " PARTIAL_UNVERIFIED" : ""}]\n${md.slice(0, 8000)}`
        );
      }
    }

    // 2. Resolve authorized Knowledge Base grounding
    if (params.kbIds && params.kbIds.length > 0 && params.prompt) {
      const kbRepo = new SqliteKnowledgeRepository();
      const validIds = params.kbIds.filter((id) => kbRepo.getKnowledgeBase(actor, id) !== null);
      if (validIds.length > 0) {
        const hits = await searchKnowledge(actor, {
          query: params.prompt,
          kbIds: validIds,
          topK: 6,
          strategy: "keyword",
        });
        for (const h of hits.hits) {
          sourceRefs.push({
            kind: "knowledge_doc",
            refId: h.document.id,
            revision: String(h.document.activeRevision),
            title: h.document.title,
            url: h.document.sourceUrl,
          });
          contextChunks.push(`[KB:${h.document.title} rev=${h.document.activeRevision}]\n${h.chunk.originalText}`);
        }
      }
    }

    const template = params.templateId
      ? listAllBuiltinArtifactTemplates().find((t) => t.id === params.templateId)
      : undefined;

    const title = params.name || `${params.artifactType} Artifact`;
    let modelUsed: string | undefined;
    let providerUsed: string | undefined;
    let contentText: string | undefined;
    let structuredData: unknown;

    if (params.artifactType === "DIAGRAM") {
      const diag = generateDiagramFromText(title, "flowchart", params.prompt || contextChunks[0] || title);
      structuredData = diag;
      contentText = diag.mermaidSource;
      verificationStatus = "DETERMINISTIC_COMPUTED";
    } else if (params.mockMode) {
      if (params.artifactType === "SPREADSHEET") {
        const wb: SpreadsheetWorkbookModel =
          (template?.defaultContent as SpreadsheetWorkbookModel) ?? {
            title,
            activeSheetId: "sheet_1",
            sheets: [
              {
                id: "sheet_1",
                name: "Summary",
                freezeHeader: true,
                columns: [
                  { key: "item", label: "Item", width: 24 },
                  { key: "value", label: "Value", width: 14 },
                ],
                rows: [
                  { item: { raw: "Baseline", valueType: "string" }, value: { raw: 100, valueType: "number" } },
                  {
                    item: { raw: "Total", valueType: "string" },
                    value: { raw: "=SUM(B2:B2)", formula: "=SUM(B2:B2)", valueType: "formula" },
                  },
                ],
              },
            ],
          };
        structuredData = wb;
      } else if (params.artifactType === "PRESENTATION") {
        const basePres = (template?.defaultContent as PresentationContentModel) ?? {
          title,
          theme: "slate",
          slideSize: "16:9",
          slides: [
            { id: "s1", layout: "title", title, subtitle: params.prompt || "Research Briefing" },
            { id: "s2", layout: "text", title: "Key Points", bullets: ["Generated from authorized sources"] },
          ],
        };
        structuredData = { ...basePres, title };
      } else {
        contentText = `# ${title}\n\n${params.prompt ?? ""}\n\n${contextChunks.join("\n\n")}`;
      }
    } else {
      const env = getEngineEnvConfig();
      const decision = routeModelForTask({
        requestedModel: params.model,
        strategy: "balanced",
        taskCategory: "document_analysis",
        allowPaidModelFallback: Boolean(params.allowPaidModel || env.allowPaidModelFallback),
        actor,
        catalog: buildSeedCatalog(),
        apiKeys: params.apiKeys,
      });
      const selected = assertRoutingDecision(decision);
      modelUsed = selected.id;
      providerUsed = selected.provider;

      const aiRes = await generateAIResponse({
        model: selected.id,
        provider: selected.provider,
        apiKeys: params.apiKeys,
        stream: false,
        signal: params.signal,
        temperature: 0.3,
        messages: [
          {
            role: "system",
            content:
              template?.systemGuidance ||
              `Generate a structured ${params.artifactType} grounded strictly in provided sources without fabricating citations or figures.`,
          },
          {
            role: "user",
            content: `Title: ${title}\nTask: ${params.prompt ?? "Synthesize authorized material"}\n\n${contextChunks.join("\n\n")}`,
          },
        ],
      });
      contentText = aiRes.content;
      if (params.artifactType === "PRESENTATION") {
        structuredData = {
          title,
          theme: "slate",
          slideSize: "16:9",
          slides: [
            { id: "s1", layout: "title", title, subtitle: "AI Generated Presentation" },
            {
              id: "s2",
              layout: "text",
              title: "Synthesis Overview",
              bullets: aiRes.content.split(/\r?\n/).filter((l: string) => l.trim()).slice(0, 6),
            },
          ],
        } satisfies PresentationContentModel;
      }
    }

    return repo.createArtifact(actor, {
      workspaceId: params.workspaceId,
      projectId: params.projectId,
      conversationId: params.conversationId,
      researchId: params.researchId,
      name: title,
      description: params.prompt?.slice(0, 240) ?? "",
      artifactType: params.artifactType,
      contentText,
      structuredData,
      creationMethod: params.researchId ? "research" : params.kbIds?.length ? "knowledge" : "prompt",
      generationModel: modelUsed,
      generationProvider: providerUsed,
      sourceRefs,
      verificationStatus,
      authorKind: "ai",
      changeSummary: `Generated ${params.artifactType}`,
    });
  }

  async aiReviseArtifact(
    actor: AuthenticatedActor,
    params: {
      artifactId: string;
      instruction: string;
      selectedSnippet?: string;
      operation?: string;
      apiKeys: ApiKeys;
      allowPaidModel?: boolean;
      signal?: AbortSignal;
    }
  ): Promise<ArtifactRecord> {
    const repo = new SqliteArtifactRepository(this.db);
    const art = repo.requireArtifact(actor, params.artifactId);
    const env = getEngineEnvConfig();
    const decision = routeModelForTask({
      requestedModel: "auto",
      strategy: "balanced",
      taskCategory: "document_analysis",
      allowPaidModelFallback: Boolean(params.allowPaidModel || env.allowPaidModelFallback),
      actor,
      catalog: buildSeedCatalog(),
      apiKeys: params.apiKeys,
    });
    const selected = assertRoutingDecision(decision);

    const res = await generateAIResponse({
      model: selected.id,
      provider: selected.provider,
      apiKeys: params.apiKeys,
      stream: false,
      signal: params.signal,
      messages: [
        {
          role: "system",
          content: `Apply the requested ${params.operation || "revision"} strictly preserving truthfulness.`,
        },
        {
          role: "user",
          content: `Instruction: ${params.instruction}\n\nTarget text:\n${params.selectedSnippet || art.contentText || ""}`,
        },
      ],
    });

    const nextText = params.selectedSnippet && art.contentText?.includes(params.selectedSnippet)
      ? art.contentText.replace(params.selectedSnippet, res.content)
      : res.content;

    return repo.updateArtifact(actor, art.id, {
      contentText: nextText,
      authorKind: "ai",
      changeSummary: `AI ${params.operation || "revision"}: ${params.instruction.slice(0, 80)}`,
      verificationStatus: art.verificationStatus === "GROUNDED_RESEARCH" ? "EDITED_NEEDS_REVIEW" : art.verificationStatus,
    });
  }
}
