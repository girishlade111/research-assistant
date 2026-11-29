import { NextResponse } from "next/server";
import { runSingleAgent } from "@/lib/engine/agent";
import { buildConfigForPreset, type EditableResearchPlan, type ResearchRunConfig } from "@/lib/core/research";
import { getEngineEnvConfig } from "@/lib/engine/config";
import { clampConfigToServerPolicy } from "@/lib/engine/research/intake";
import { getResearchPlanRepository } from "@/lib/engine/research/plans-repository";
import { getConversationRepository } from "@/lib/engine/conversations/repository";
import { checkProvidersConfig } from "@/lib/engine/providers";
import { getProviderConfigRepository } from "@/lib/engine/providers/repository";
import { enqueueResearchJob } from "@/lib/engine/run/worker";
import { getResearchEventHub } from "@/lib/engine/run/events";
import { getResearchRepository } from "@/lib/engine/run/store";
import { getSettingsRepository } from "@/lib/engine/settings/repository";
import { getUsageRepository } from "@/lib/engine/usage/repository";
import { defaultToolRegistry } from "@/lib/engine/tools/registry";
import {
  authenticateRequest,
  attachSessionCookie,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import {
  errorJsonResponse,
  formatSSEEnvelope,
  getApiKeysFromEnv,
  ResearchPostRequestSchema,
  validateAttachments,
} from "@/lib/engine/api/validation";
import { ResearchError, classifyError, userFacingMessage } from "@/lib/engine/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", {
        statusCode: 403,
        retryable: false,
      });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "research_post");

    const rawBody = await req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== "object") {
      throw new ResearchError("Invalid JSON request body", "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const parsed = ResearchPostRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      const firstMsg = parsed.error.issues[0]?.message || "Invalid request payload";
      throw new ResearchError(firstMsg, "invalid_request", {
        statusCode: 400,
        retryable: false,
      });
    }

    const {
      query,
      mode,
      workflowMode,
      model,
      routingStrategy,
      systemInstruction: requestSystemInstruction,
      generationSettings: requestGenOverrides,
      webSearchEnabled,
      idempotencyKey,
      conversationId,
      userMessageId,
      assistantMessageId,
      regenerateFromMessageId,
      branchId: requestedBranchId,
      preset,
      planDraftId,
      configOverrides,
      files: rawFiles,
      conversationHistory,
    } = parsed.data;

    const files = validateAttachments(rawFiles);
    const actor = actorFromAccessContext(access);
    const providerRepo = getProviderConfigRepository();
    const envKeys = getApiKeysFromEnv();
    const byokKeys = providerRepo.resolveExecutionApiKeys(actor);
    const apiKeys = {
      nvidiaKey: byokKeys.nvidiaKey ?? envKeys.nvidiaKey,
      openrouterKey: byokKeys.openrouterKey ?? envKeys.openrouterKey,
      providerKeys: { ...envKeys.providerKeys, ...byokKeys.providerKeys },
      providerBaseUrls: { ...envKeys.providerBaseUrls, ...byokKeys.providerBaseUrls },
    };

    const settingsRepo = getSettingsRepository();
    const settingsEnvelope = settingsRepo.getSettings(actor);
    const globalSettings = settingsEnvelope.settings;

    const convRepo = conversationId ? getConversationRepository() : null;
    const ownedConv = conversationId && convRepo ? convRepo.getConversation(actor, conversationId) : null;
    if (conversationId && convRepo && !ownedConv) {
      throw new ResearchError("Conversation not found", "invalid_request", {
        statusCode: 404,
        retryable: false,
      });
    }

    const providerStatus = checkProvidersConfig(apiKeys);
    if (!providerStatus.anyConfigured) {
      return NextResponse.json(
        {
          success: false,
          error:
            "No AI providers are configured. Configure OpenRouter, NVIDIA NIM, or add a provider key in Settings.",
          code: "provider_auth",
          providerCode: "MISSING_CONFIGURATION",
        },
        { status: 503 }
      );
    }

    // Settings hierarchy: global defaults -> conversation settings -> per-request overrides
    const mergedGeneration = {
      ...globalSettings.generation,
      ...(ownedConv?.generationSettings ?? {}),
      ...(requestGenOverrides ?? {}),
    };
    const combinedInstruction = [
      globalSettings.generation.systemInstruction,
      ownedConv?.systemInstruction,
      requestSystemInstruction,
    ]
      .filter((s): s is string => Boolean(s && s.trim()))
      .join("\n\n");

    const isDeepResearchRun = workflowMode === "research";
    let persistedAssistantMsgId: string | undefined;
    let activeBranchId = requestedBranchId ?? ownedConv?.activeBranchId ?? "main";
    let parentMsgId: string | undefined;

    if (conversationId && convRepo) {
      if (regenerateFromMessageId) {
        const branchPrep = convRepo.prepareRegenerateBranch(
          actor,
          conversationId,
          regenerateFromMessageId
        );
        activeBranchId = branchPrep.branchId;
        parentMsgId = branchPrep.parentMessageId;
      } else {
        const userMsg = convRepo.appendMessage(actor, conversationId, {
          id: userMessageId,
          role: "user",
          content: query,
          status: "COMPLETED",
          branchId: activeBranchId,
          workflowMode,
          attachments: files.map((f) => ({
            attachmentId: f.attachmentId,
            fileName: f.fileName,
            fileType: f.fileType,
            modality: f.modality,
            processingState: f.processingState,
            sizeBytes: f.sizeBytes,
            truncated: f.truncated,
            pageCount: f.pageCount,
            processedPages: f.processedPages,
          })),
        });
        parentMsgId = userMsg.id;
      }

      const pendingAssistant = convRepo.appendMessage(actor, conversationId, {
        id: assistantMessageId,
        role: "assistant",
        content: "",
        status: "PENDING",
        parentMessageId: parentMsgId,
        branchId: activeBranchId,
        workflowMode,
        model,
      });
      persistedAssistantMsgId = pendingAssistant.id;
    }

    const encoder = new TextEncoder();
    const stream = new TransformStream();
    const writer = stream.writable.getWriter();
    let isClosed = false;

    const writeRaw = (chunk: string) => {
      if (isClosed) return;
      try {
        writer.write(encoder.encode(chunk));
      } catch {
        isClosed = true;
      }
    };

    const sendSSE = (eventName: string, data: unknown, seq?: number) => {
      const idLine = seq && seq > 0 ? `id: ${seq}\n` : "";
      writeRaw(`${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    const closeStream = async () => {
      if (isClosed) return;
      isClosed = true;
      try {
        await writer.close();
      } catch {
        // already closed
      }
    };

    const usageRepo = getUsageRepository();

    if (isDeepResearchRun) {
      const repo = getResearchRepository();
      const hub = getResearchEventHub();
      let approvedPlan: EditableResearchPlan | undefined;
      let approvedPlanVersion: number | undefined;
      let researchConfig: ResearchRunConfig | undefined;

      if (planDraftId) {
        const planRepo = getResearchPlanRepository();
        const draft = planRepo.getDraft(planDraftId, access.sessionId);
        if (!draft) {
          throw new ResearchError("Research plan draft not found", "invalid_request", {
            statusCode: 404,
            retryable: false,
          });
        }
        if (draft.status !== "APPROVED" && draft.status !== "EXECUTING") {
          throw new ResearchError(
            "Research plan must be explicitly approved before execution",
            "invalid_request",
            { statusCode: 409, retryable: false }
          );
        }
        approvedPlan = draft.approvedSnapshot ?? draft.plan;
        approvedPlanVersion = draft.version;
        researchConfig = approvedPlan.config;
      } else if (preset || configOverrides) {
        const effectivePreset =
          preset ??
          (globalSettings.research.defaultPreset as keyof typeof buildConfigForPreset extends never
            ? "standard"
            : NonNullable<typeof preset>) ??
          "standard";
        researchConfig = clampConfigToServerPolicy(
          buildConfigForPreset(effectivePreset, configOverrides),
          getEngineEnvConfig()
        );
      }

      const { run, reused, promise } = enqueueResearchJob({
        sessionId: access.sessionId,
        conversationId,
        idempotencyKey,
        query,
        workflowMode,
        mode: researchConfig?.searchMode ?? mode,
        preset: researchConfig?.preset ?? preset,
        planDraftId,
        approvedPlanVersion,
        approvedPlan,
        researchConfig,
        selectedModel: model,
        webSearchEnabled:
          researchConfig?.sourceMode === "documents" ? false : webSearchEnabled,
        files,
        apiKeys,
        repository: repo,
      });

      if (planDraftId) {
        try {
          getResearchPlanRepository().linkExecution(planDraftId, access.sessionId, run.id);
        } catch {
          // non-fatal
        }
      }

      if (conversationId && convRepo && persistedAssistantMsgId) {
        convRepo.updateMessage(actor, conversationId, persistedAssistantMsgId, {
          status: "STREAMING",
          researchId: run.id,
        });
        void promise
          .then((result) => {
            convRepo.updateMessage(actor, conversationId, persistedAssistantMsgId!, {
              content: result.overview,
              status: "COMPLETED",
              model: result.metadata.model,
              provider: result.metadata.provider,
              researchId: run.id,
              usage: {
                promptTokens: result.metadata.budgetUsage?.inputTokens,
                completionTokens: result.metadata.budgetUsage?.outputTokens,
                totalTokens: result.metadata.tokensUsed,
                durationMs: result.metadata.durationMs,
                estimatedCostUsd: result.metadata.budgetUsage?.estimatedCostUsd ?? null,
                requestedModel: model,
                actualModel: result.metadata.model,
                fallbackUsed: result.metadata.isFallback,
              },
              metadata: {
                steps: result.metadata.steps,
                fullResult: result,
              },
            });
            try {
              usageRepo.recordUsage(actor, {
                conversationId,
                messageId: persistedAssistantMsgId,
                researchId: run.id,
                providerId: result.metadata.provider,
                requestedModel: model,
                actualModel: result.metadata.model,
                taskCategory: "deep_research",
                inputTokens: result.metadata.budgetUsage?.inputTokens ?? null,
                outputTokens: result.metadata.budgetUsage?.outputTokens ?? null,
                reasoningTokens: null,
                cachedTokens: null,
                totalTokens: result.metadata.tokensUsed,
                actualCostUsd: null,
                estimatedCostUsd: result.metadata.budgetUsage?.estimatedCostUsd ?? null,
                durationMs: result.metadata.durationMs,
                status: "COMPLETED",
              });
            } catch {
              // ignore non-critical usage logging error
            }
          })
          .catch((err) => {
            const classified = classifyError(err);
            const finalStatus =
              classified.kind === "research_cancelled" ? "CANCELLED" : "FAILED";
            convRepo.updateMessage(actor, conversationId, persistedAssistantMsgId!, {
              status: finalStatus,
              researchId: run.id,
              errorMessage: userFacingMessage(classified),
            });
          });
      }

      const deliveredSeqs = new Set<number>();
      const heartbeat = setInterval(() => {
        writeRaw(`: heartbeat ${Date.now()}\n\n`);
      }, 15_000);

      let terminalSent = false;
      const unsubscribe = hub.subscribe(run.id, (envelope) => {
        if (envelope.seq > 0) {
          if (deliveredSeqs.has(envelope.seq)) return;
          deliveredSeqs.add(envelope.seq);
        }
        writeRaw(formatSSEEnvelope(envelope));
        if (envelope.type === "done") {
          terminalSent = true;
          clearInterval(heartbeat);
          unsubscribe();
          void closeStream();
        }
      });

      sendSSE("research_created", { researchId: run.id, mode, workflowMode, query, reused });

      const priorEvents = repo.listEventsAfter(run.id, 0);
      for (const evt of priorEvents) {
        if (deliveredSeqs.has(evt.seq)) continue;
        deliveredSeqs.add(evt.seq);
        writeRaw(formatSSEEnvelope(evt));
        if (evt.type === "done") terminalSent = true;
      }

      if (terminalSent) {
        clearInterval(heartbeat);
        unsubscribe();
        void closeStream();
      } else {
        req.signal.addEventListener(
          "abort",
          () => {
            clearInterval(heartbeat);
            unsubscribe();
            void closeStream();
          },
          { once: true }
        );
        void promise.catch(() => {});
      }
    } else {
      const heartbeat = setInterval(() => {
        writeRaw(`: heartbeat ${Date.now()}\n\n`);
      }, 15_000);

      (async () => {
        let streamedSoFar = "";
        let finalized = false;
        const startedAt = Date.now();
        if (conversationId && convRepo && persistedAssistantMsgId) {
          convRepo.updateMessage(actor, conversationId, persistedAssistantMsgId, {
            status: "STREAMING",
          });
        }
        try {
          const toolDeclarations = defaultToolRegistry.listDeclarations(actor);
          const result = await runSingleAgent({
            sessionId: access.sessionId,
            query,
            workflowMode,
            mode,
            selectedModel: model,
            routingStrategy: routingStrategy ?? mergedGeneration.routingStrategy,
            systemInstruction: combinedInstruction || undefined,
            generationSettings: mergedGeneration,
            tools: toolDeclarations.length > 0 ? toolDeclarations : undefined,
            webSearchEnabled,
            files,
            conversationHistory,
            apiKeys,
            signal: req.signal,
            onStatus: (message) => sendSSE("status", { message }),
            onStep: (step) => sendSSE("step", step),
            onToken: (text) => {
              if (text) streamedSoFar += text;
              sendSSE("token", { text });
            },
            onWorkflowMode: (evt) => sendSSE("workflow_mode", evt),
            onEvent: (type, payload) => {
              if (
                type === "research_created" ||
                type === "generation_started" ||
                type === "context_warning" ||
                type === "model_fallback" ||
                type === "tool_call" ||
                type === "tool_result" ||
                type === "usage" ||
                type === "reasoning_status"
              ) {
                sendSSE(type, payload);
              }
            },
          });
          finalized = true;

          if (conversationId && convRepo && persistedAssistantMsgId) {
            convRepo.updateMessage(actor, conversationId, persistedAssistantMsgId, {
              content: result.overview,
              status: "COMPLETED",
              model: result.metadata.model,
              provider: result.metadata.provider,
              researchId: result.metadata.researchId,
              usage: {
                promptTokens: result.metadata.inputTokens,
                completionTokens: result.metadata.outputTokens,
                reasoningTokens: result.metadata.reasoningTokens,
                cachedTokens: result.metadata.cachedTokens,
                totalTokens: result.metadata.tokensUsed,
                durationMs: result.metadata.durationMs,
                actualCostUsd: result.metadata.actualCostUsd ?? null,
                estimatedCostUsd: result.metadata.estimatedCostUsd ?? null,
                requestedModel: result.metadata.requestedModel ?? model,
                actualModel: result.metadata.model,
                fallbackUsed: result.metadata.isFallback,
              },
              metadata: {
                steps: result.metadata.steps,
                fullResult: result,
              },
            });
          }

          try {
            usageRepo.recordUsage(actor, {
              conversationId,
              messageId: persistedAssistantMsgId,
              researchId: result.metadata.researchId,
              providerId: result.metadata.provider,
              requestedModel: result.metadata.requestedModel ?? model,
              actualModel: result.metadata.model,
              taskCategory: files.some((f) => f.modality === "image")
                ? "image_analysis"
                : workflowMode === "planning"
                  ? "research_planning"
                  : "normal_chat",
              inputTokens: result.metadata.inputTokens ?? null,
              outputTokens: result.metadata.outputTokens ?? null,
              reasoningTokens: result.metadata.reasoningTokens ?? null,
              cachedTokens: result.metadata.cachedTokens ?? null,
              totalTokens: result.metadata.tokensUsed,
              actualCostUsd: result.metadata.actualCostUsd ?? null,
              estimatedCostUsd: result.metadata.estimatedCostUsd ?? null,
              durationMs: result.metadata.durationMs,
              status: "COMPLETED",
            });

            // Update recentModels preference safely
            const currentRecent = globalSettings.recentModels ?? [];
            const nextRecent = [
              result.metadata.model,
              ...currentRecent.filter((m) => m !== result.metadata.model),
            ].slice(0, 12);
            settingsRepo.updateSettings(actor, { recentModels: nextRecent });
          } catch {
            // Non-critical usage ledger write failure should not discard response
          }

          sendSSE("result", result);
        } catch (error: unknown) {
          const isAbort = req.signal.aborted;
          const classified = classifyError(error);
          if (conversationId && convRepo && persistedAssistantMsgId && !finalized) {
            convRepo.updateMessage(actor, conversationId, persistedAssistantMsgId, {
              content: streamedSoFar,
              status: isAbort || classified.kind === "research_cancelled" ? "CANCELLED" : "FAILED",
              errorMessage: isAbort ? undefined : userFacingMessage(classified),
            });
          }
          try {
            usageRepo.recordUsage(actor, {
              conversationId,
              messageId: persistedAssistantMsgId,
              providerId: classified.provider || "unknown",
              requestedModel: model,
              actualModel: model,
              taskCategory: workflowMode === "planning" ? "research_planning" : "normal_chat",
              inputTokens: null,
              outputTokens: null,
              reasoningTokens: null,
              cachedTokens: null,
              totalTokens: null,
              actualCostUsd: null,
              estimatedCostUsd: null,
              durationMs: Date.now() - startedAt,
              status: isAbort || classified.kind === "research_cancelled" ? "CANCELLED" : "FAILED",
            });
          } catch {
            // ignore
          }
          if (!req.signal.aborted) {
            sendSSE("error", {
              message: userFacingMessage(classified),
              detail: classified.message,
              code: classified.kind,
              providerCode: classified.providerCode,
              provider: classified.provider,
              retryable: classified.retryable,
            });
          }
        } finally {
          clearInterval(heartbeat);
          sendSSE("done", {});
          await closeStream();
        }
      })();
    }

    const response = new Response(stream.readable, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "X-Accel-Buffering": "no",
      },
    });
    attachSessionCookie(response, access);
    return response;
  } catch (error: unknown) {
    return errorJsonResponse(error, access);
  }
}
