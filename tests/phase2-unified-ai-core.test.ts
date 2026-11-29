import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it, afterEach } from "vitest";
import type { AuthenticatedActor, CatalogModelRecord } from "@/lib/core/contracts";
import { classifyAttachmentFormat } from "@/lib/core/attachments";
import { buildUnifiedChatContext } from "@/lib/engine/context-builder";
import { SqliteConversationRepository } from "@/lib/engine/conversations/repository";
import { SqliteResearchRepository } from "@/lib/engine/run/store";
import { LATEST_SCHEMA_VERSION } from "@/lib/engine/run/migrations";
import {
  decryptCredential,
  encryptCredential,
  maskApiKey,
} from "@/lib/engine/security/secrets";
import { validateProviderBaseUrl } from "@/lib/engine/providers/endpoints";
import { SqliteProviderConfigRepository } from "@/lib/engine/providers/repository";
import { anthropicComplete } from "@/lib/engine/providers/anthropic";
import { geminiComplete } from "@/lib/engine/providers/gemini";
import { openaiCompatComplete } from "@/lib/engine/providers/openai-compat";
import { ModelCatalogService } from "@/lib/engine/models/registry";
import { routeModelForTask } from "@/lib/engine/routing/router";
import {
  SqlitePromptRepository,
  assembleSystemInstructions,
  extractPromptVariables,
  substitutePromptVariables,
} from "@/lib/engine/prompts/repository";
import { SqliteAttachmentRepository } from "@/lib/engine/attachments/repository";
import { SqliteUsageRepository } from "@/lib/engine/usage/repository";
import { defaultToolRegistry } from "@/lib/engine/tools/registry";

const ACTOR_A: AuthenticatedActor = {
  actorId: "actor-a",
  kind: "operator",
  sessionId: "sess_alpha",
  ownerScope: "session:sess_alpha",
  authenticated: true,
  isLocalDevMode: false,
  permissions: [
    "conversations:read",
    "conversations:write",
    "research:execute",
    "settings:read",
    "settings:write",
    "capabilities:read",
    "tools:invoke",
  ],
};

const ACTOR_B: AuthenticatedActor = {
  ...ACTOR_A,
  actorId: "actor-b",
  sessionId: "sess_beta",
  ownerScope: "session:sess_beta",
};

const tempDirs: string[] = [];
const openRepos: SqliteResearchRepository[] = [];
function makeTempRepo(): { repo: SqliteResearchRepository; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-p2-"));
  tempDirs.push(dir);
  const dbPath = path.join(dir, "test.db");
  const repo = new SqliteResearchRepository(dbPath);
  openRepos.push(repo);
  return { repo, dir };
}

afterEach(() => {
  delete process.env.RESEARCH_ENCRYPTION_KEY;
  delete process.env.RESEARCH_ALLOWED_LOCAL_MODEL_HOSTS;
  while (openRepos.length > 0) {
    try {
      openRepos.pop()!.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore lingering lock on Windows
    }
  }
});

describe("Phase 2 — Unified AI Core", () => {
  it("normalizes requests across OpenAI-compat, Anthropic, and Gemini adapters", async () => {
    let seenOpenAiUrl = "";
    let seenOpenAiBody: Record<string, unknown> = {};
    const openaiRes = await openaiCompatComplete(
      "openai",
      "https://api.openai.com/v1",
      "sk-test-openai",
      {
        model: "gpt-4o-mini",
        maxTokens: 512,
        temperature: 0.2,
        messages: [
          { role: "system", content: "Be precise." },
          {
            role: "user",
            content: "Describe image",
            parts: [
              { type: "text", text: "Describe image" },
              { type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } },
            ],
          },
        ],
        fetchFn: (async (url, init) => {
          seenOpenAiUrl = String(url);
          seenOpenAiBody = JSON.parse(String(init?.body ?? "{}"));
          return new Response(
            JSON.stringify({
              model: "gpt-4o-mini-2024",
              choices: [{ message: { content: "OpenAI OK" } }],
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }) as typeof fetch,
      }
    );
    expect(seenOpenAiUrl).toBe("https://api.openai.com/v1/chat/completions");
    expect(Array.isArray(seenOpenAiBody.messages)).toBe(true);
    expect(openaiRes.content).toBe("OpenAI OK");
    expect(openaiRes.provider).toBe("openai");

    let anthropicBody: Record<string, unknown> = {};
    let anthropicHeaders: Record<string, string> = {};
    const anthropicRes = await anthropicComplete("sk-ant-test", {
      model: "claude-3-7-sonnet-latest",
      maxTokens: 512,
      temperature: 0.3,
      messages: [
        { role: "system", content: "System rule" },
        {
          role: "user",
          content: "Inspect",
          parts: [
            { type: "text", text: "Inspect" },
            { type: "image_url", image_url: { url: "data:image/png;base64,BBBB" } },
          ],
        },
      ],
      fetchFn: (async (_url, init) => {
        anthropicHeaders = (init?.headers ?? {}) as Record<string, string>;
        anthropicBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            model: "claude-3-7-sonnet-20250219",
            content: [{ type: "text", text: "Anthropic OK" }],
            usage: { input_tokens: 12, output_tokens: 5 },
          }),
          { status: 200 }
        );
      }) as typeof fetch,
    });
    expect(anthropicHeaders["x-api-key"]).toBe("sk-ant-test");
    expect(anthropicBody.system).toBe("System rule");
    expect(anthropicRes.content).toBe("Anthropic OK");
    expect(anthropicRes.usage.total_tokens).toBe(17);

    let geminiUrl = "";
    let geminiHeaders: Record<string, string> = {};
    let geminiBody: Record<string, unknown> = {};
    const geminiRes = await geminiComplete("AIzaTestKey123456", {
      model: "gemini-2.5-flash",
      maxTokens: 512,
      temperature: 0.2,
      messages: [
        { role: "system", content: "Gemini sys" },
        {
          role: "user",
          content: "Listen",
          parts: [
            { type: "text", text: "Listen" },
            { type: "audio", data: "QVVESU8=", mimeType: "audio/mp3" },
          ],
        },
      ],
      fetchFn: (async (url, init) => {
        geminiUrl = String(url);
        geminiHeaders = (init?.headers ?? {}) as Record<string, string>;
        geminiBody = JSON.parse(String(init?.body ?? "{}"));
        return new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "Gemini OK" }] } }],
            usageMetadata: { promptTokenCount: 15, candidatesTokenCount: 6, totalTokenCount: 21 },
          }),
          { status: 200 }
        );
      }) as typeof fetch,
    });
    expect(geminiUrl).toContain("/models/gemini-2.5-flash:generateContent");
    expect(geminiUrl).not.toContain("AIza"); // Never leak secret into URL
    expect(geminiHeaders["x-goog-api-key"]).toBe("AIzaTestKey123456");
    expect(geminiBody.systemInstruction).toBeTruthy();
    expect(geminiRes.content).toBe("Gemini OK");
  });

  it("enforces fail-closed BYOK encryption, unique nonces, secret masking, and custom endpoint SSRF rules", async () => {
    // Fail closed without encryption key
    expect(() =>
      encryptCredential("sk-secret-value-123456", { ownerScope: ACTOR_A.ownerScope, providerId: "openai" })
    ).toThrow(/RESEARCH_ENCRYPTION_KEY/i);

    process.env.RESEARCH_ENCRYPTION_KEY = "unit-test-encryption-key-32-chars!";
    const s1 = encryptCredential("sk-secret-value-123456", {
      ownerScope: ACTOR_A.ownerScope,
      providerId: "openai",
    });
    const s2 = encryptCredential("sk-secret-value-123456", {
      ownerScope: ACTOR_A.ownerScope,
      providerId: "openai",
    });
    expect(s1.envelopeJson).not.toBe(s2.envelopeJson); // Unique nonce per encryption
    expect(s1.keyHint).toBe("...3456");
    expect(maskApiKey("sk-secret-value-123456")).toBe("...3456");

    const plain = decryptCredential(s1.envelopeJson, {
      ownerScope: ACTOR_A.ownerScope,
      providerId: "openai",
    });
    expect(plain).toBe("sk-secret-value-123456");

    // Cross-actor AAD tamper must fail
    expect(() =>
      decryptCredential(s1.envelopeJson, {
        ownerScope: ACTOR_B.ownerScope,
        providerId: "openai",
      })
    ).toThrow();

    // Non-allowlisted localhost/private Ollama URL must fail closed
    await expect(validateProviderBaseUrl("ollama", "http://127.0.0.1:11434/v1")).rejects.toThrow();

    // Explicitly allowlisted local endpoint succeeds
    process.env.RESEARCH_ALLOWED_LOCAL_MODEL_HOSTS = "http://127.0.0.1:11434";
    await expect(validateProviderBaseUrl("ollama", "http://127.0.0.1:11434/v1")).resolves.toBe(
      "http://127.0.0.1:11434/v1"
    );

    const { repo } = makeTempRepo();
    expect(repo.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    const provRepo = new SqliteProviderConfigRepository(repo.getDatabaseHandle());
    const saved = await provRepo.upsertProviderConfig(ACTOR_A, {
      providerId: "openai",
      apiKey: "sk-proj-abc123xyz99",
      enabled: true,
    });
    expect(saved.hasStoredKey).toBe(true);
    expect(saved.keyHint).toBe("...yz99");
    expect(JSON.stringify(saved)).not.toContain("sk-proj-abc123xyz99");
    // Actor B cannot see Actor A's stored key
    const bView = provRepo.listProviders(ACTOR_B).find((p) => p.providerId === "openai");
    expect(bView?.hasStoredKey).toBe(false);
  });

  it("enforces free-only routing, never trusts ':free' alone, and validates modality compatibility", async () => {
    const fakeCatalog: CatalogModelRecord[] = [
      {
        id: "vendor/spoofed:free",
        provider: "openrouter",
        displayName: "Spoofed Model",
        category: "fast",
        contextWindow: 32000,
        maxOutputTokens: 4096,
        inputModalities: ["text"],
        outputModalities: ["text"],
        streaming: "SUPPORTED",
        reasoning: "UNSUPPORTED",
        toolCalling: "UNSUPPORTED",
        structuredOutput: "UNSUPPORTED",
        vision: "UNSUPPORTED",
        audio: "UNSUPPORTED",
        video: "UNSUPPORTED",
        embeddings: "UNSUPPORTED",
        pricing: { inputPer1MUsd: 1.5, outputPer1MUsd: 2.0, tier: "paid", currency: "USD" },
        isFreeVerified: false, // Even though ID has :free, pricing is paid!
        availability: "available",
        metadataSource: "provider_api",
        lastUpdatedAt: new Date().toISOString(),
      },
      {
        id: "google/gemma-vision:free",
        provider: "openrouter",
        displayName: "Gemma Vision Free",
        category: "balanced",
        contextWindow: 128000,
        maxOutputTokens: 8192,
        inputModalities: ["text", "image"],
        outputModalities: ["text"],
        streaming: "SUPPORTED",
        reasoning: "UNSUPPORTED",
        toolCalling: "UNSUPPORTED",
        structuredOutput: "SUPPORTED",
        vision: "SUPPORTED",
        audio: "UNSUPPORTED",
        video: "UNSUPPORTED",
        embeddings: "UNSUPPORTED",
        pricing: { inputPer1MUsd: 0, outputPer1MUsd: 0, tier: "free", currency: "USD" },
        isFreeVerified: true,
        availability: "available",
        metadataSource: "provider_api",
        lastUpdatedAt: new Date().toISOString(),
      },
    ];

    const freeOnly = routeModelForTask({
      requestedModel: "vendor/spoofed:free",
      strategy: "free_only",
      taskCategory: "normal_chat",
      catalog: fakeCatalog,
    });
    // Refuses paid spoofed model and falls back cleanly to verified free model
    expect(freeOnly.selectedModel?.id).toBe("google/gemma-vision:free");

    // Manual selection of text-only model with image requirement must fail transparently
    const incompatibleManual = routeModelForTask({
      requestedModel: "vendor/spoofed:free",
      strategy: "manual",
      taskCategory: "image_analysis",
      requiresVision: true,
      allowPaidModelFallback: true,
      catalog: fakeCatalog,
    });
    expect(incompatibleManual.selectedModel).toBeNull();
    expect(incompatibleManual.blockedReasons[0]).toContain("vision");
  });

  it("supports non-destructive conversation branching, message editing, duplication, and ownership isolation", () => {
    const { repo } = makeTempRepo();
    const convRepo = new SqliteConversationRepository(repo.getDatabaseHandle());

    const conv = convRepo.createConversation(ACTOR_A, { title: "Branching Test" });
    const u1 = convRepo.appendMessage(ACTOR_A, conv.id, { role: "user", content: "Original question" });
    const a1 = convRepo.appendMessage(ACTOR_A, conv.id, {
      role: "assistant",
      content: "Original answer",
      parentMessageId: u1.id,
    });

    // Cross-actor read/write rejected
    expect(() => convRepo.getConversation(ACTOR_B, conv.id)).toThrow();
    expect(() =>
      convRepo.editMessageAndBranch(ACTOR_B, conv.id, u1.id, "Hijack")
    ).toThrow();

    // Edit user message creates new active branch without deleting original messages
    const edited = convRepo.editMessageAndBranch(ACTOR_A, conv.id, u1.id, "Edited question");
    expect(edited.activeMessages).toHaveLength(1);
    expect(edited.activeMessages[0].content).toBe("Edited question");

    const allIncludingInactive = convRepo.listMessages(ACTOR_A, conv.id, {
      includeAllBranches: true,
    });
    expect(allIncludingInactive.items.some((m) => m.id === a1.id)).toBe(true);

    const switchedBack = convRepo.switchBranch(ACTOR_A, conv.id, "main");
    expect(switchedBack.some((m) => m.content === "Original answer")).toBe(true);

    const dup = convRepo.duplicateConversation(ACTOR_A, conv.id);
    expect(dup.id).not.toBe(conv.id);
    expect(dup.title).toContain("Copy of");
    expect(convRepo.listMessages(ACTOR_A, dup.id).items.length).toBeGreaterThanOrEqual(2);
  });

  it("persists prompt templates, substitutes variables, stores multimodal attachments, and tracks usage without fabricating unknown cost", () => {
    const { repo, dir } = makeTempRepo();
    const promptRepo = new SqlitePromptRepository(repo.getDatabaseHandle());
    const created = promptRepo.createPrompt(ACTOR_A, {
      title: "Custom Audit",
      category: "Source verification",
      templateText: "Audit {{target}} against {{standard}}",
      isFavorite: true,
    });
    expect(created.variables).toEqual(["target", "standard"]);
    expect(extractPromptVariables(created.templateText)).toEqual(["target", "standard"]);
    expect(substitutePromptVariables(created.templateText, { target: "API", standard: "OWASP" })).toBe(
      "Audit API against OWASP"
    );

    const layered = assembleSystemInstructions({
      coreSystemPrompt: "CORE",
      globalInstruction: "GLOBAL",
      conversationInstruction: "CONV",
      responseLanguage: "English",
    });
    expect(layered.indexOf("CORE")).toBeLessThan(layered.indexOf("GLOBAL"));
    expect(layered.indexOf("GLOBAL")).toBeLessThan(layered.indexOf("CONV"));

    // Attachment classification & storage
    const videoCap = classifyAttachmentFormat("clip.mp4", "video/mp4");
    expect(videoCap.uploadSupported).toBe(true);
    expect(videoCap.videoAnalysisSupported).toBe(false);
    expect(videoCap.requiresExternalProcessing).toBe(true);

    const attRepo = new SqliteAttachmentRepository(
      repo.getDatabaseHandle(),
      path.join(dir, "uploads")
    );
    const txtAtt = attRepo.storeAttachment(ACTOR_A, {
      fileName: "notes.md",
      mimeType: "text/markdown",
      bytes: Buffer.from("# Heading\nHello ResAgent", "utf8"),
    });
    expect(txtAtt.processingState).toBe("READY");
    expect(txtAtt.extractedText).toContain("Hello ResAgent");

    // Verify unknown cost stays null -> counted in unknownCostCount, not 0
    const usageRepo = new SqliteUsageRepository(repo.getDatabaseHandle());
    usageRepo.recordUsage(ACTOR_A, {
      providerId: "nvidia",
      requestedModel: "deepseek-ai/deepseek-v3.2",
      actualModel: "deepseek-ai/deepseek-v3.2",
      taskCategory: "normal_chat",
      inputTokens: 100,
      outputTokens: 50,
      reasoningTokens: null,
      cachedTokens: null,
      totalTokens: 150,
      actualCostUsd: null,
      estimatedCostUsd: null,
      durationMs: 420,
      status: "COMPLETED",
    });
    const summary = usageRepo.getSummary(ACTOR_A);
    expect(summary.totalTokens).toBe(150);
    expect(summary.unknownCostCount).toBe(1);
    expect(summary.knownActualCostUsd).toBe(0);

    // Context budget includes multimodal image token estimates cleanly
    const ctx = buildUnifiedChatContext({
      searchResults: [],
      files: [
        {
          fileName: "shot.png",
          fileType: "image/png",
          modality: "image",
          width: 1024,
          height: 1024,
          inlineDataUrl: "data:image/png;base64,AAAA",
          content: "",
        },
      ],
      query: "What is shown?",
      reasoningBudgetTokens: 512,
      tools: [{ name: "safe_tool", description: "desc", inputSchema: { type: "object" } }],
    });
    expect(ctx.multimodalParts).toHaveLength(1);
    expect((ctx.budgetReport.multimodalTokens ?? 0) > 0).toBe(true);
    expect(ctx.budgetReport.reasoningBudgetTokens).toBe(512);
    expect((ctx.budgetReport.toolSchemaTokens ?? 0) > 0).toBe(true);

    // Unregistered tool calls fail closed
    return expect(
      defaultToolRegistry.executeAuthorizedToolCall(
        { id: "1", name: "rm_rf", arguments: {} },
        {
          actor: ACTOR_A,
          signal: new AbortController().signal,
          permissions: ACTOR_A.permissions,
        }
      )
    ).rejects.toThrow(/not registered/i);
  });

  it("persists ModelCatalogService custom model cleanly without network calls", async () => {
    const { repo } = makeTempRepo();
    const catalogSvc = new ModelCatalogService(repo.getDatabaseHandle());
    const custom = await catalogSvc.registerCustomModel(ACTOR_A, {
      providerId: "ollama",
      modelId: "qwen2.5:14b",
      displayName: "Local Qwen 14B",
      supportsVision: false,
      supportsTools: true,
    });
    expect(custom.isCustom).toBe(true);
    expect(custom.vision).toBe("UNSUPPORTED");
    const listed = catalogSvc.listCatalog(ACTOR_A, { provider: "ollama" });
    expect(listed.models.some((m) => m.id === "qwen2.5:14b")).toBe(true);
    // Keep TS import used
    expect(zlib.constants.Z_NO_COMPRESSION).toBe(0);
  });
});
