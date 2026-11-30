import type { AgentApprovalPolicy, AgentRecord } from "../../core/agents";
import type {
  AuthenticatedActor,
  ProjectAgentPolicyContract,
  ToolDefinition,
  ToolExecutionContext,
} from "../../core/contracts";
import type { ToolApprovalRecord, ToolInvocationRecord } from "../../core/tools";
import { ResearchError } from "../errors";
import { sha256Hex } from "../knowledge/chunker";
import { SqliteExecutionRepository } from "../agents/executions";
import { toToolMetadata } from "./builtin-tools";
import { defaultToolRegistry, ToolRegistry } from "./registry";
import { assertPermission } from "../security/authz";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalJson).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(",")}}`;
}

export function hashToolArgs(args: Record<string, unknown>): string {
  return sha256Hex(canonicalJson(args));
}

export function redactSensitiveToolOutput(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    if (typeof value === "string") {
      return value
        .replace(/sk-[a-zA-Z0-9]{16,}/g, "[REDACTED_KEY]")
        .replace(/nvapi-[a-zA-Z0-9_-]{16,}/g, "[REDACTED_KEY]")
        .replace(/AIza[0-9A-Za-z\-_]{24,}/g, "[REDACTED_KEY]");
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map(redactSensitiveToolOutput);
  }
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (/api[-_]?key|secret|token|password|encryption|cookie|authorization/i.test(k)) {
      clean[k] = "[REDACTED]";
    } else {
      clean[k] = redactSensitiveToolOutput(v);
    }
  }
  return clean;
}

export function validateToolArgumentsAgainstSchema(
  schema: Record<string, unknown> | undefined,
  args: Record<string, unknown>
): void {
  if (!schema) return;
  const props = (schema.properties ?? {}) as Record<string, { type?: string }>;
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];

  for (const reqField of required) {
    if (args[reqField] === undefined || args[reqField] === null || args[reqField] === "") {
      throw new ResearchError(`Tool argument "${reqField}" is required`, "invalid_request", {
        statusCode: 400,
      });
    }
  }

  for (const [key, val] of Object.entries(args)) {
    if (val === undefined) continue;
    const spec = props[key];
    if (!spec?.type) continue;
    if (spec.type === "string" && typeof val !== "string") {
      throw new ResearchError(`Tool argument "${key}" must be string`, "invalid_request", { statusCode: 400 });
    }
    if (spec.type === "number" && (typeof val !== "number" || !Number.isFinite(val))) {
      throw new ResearchError(`Tool argument "${key}" must be finite number`, "invalid_request", { statusCode: 400 });
    }
    if (spec.type === "boolean" && typeof val !== "boolean") {
      throw new ResearchError(`Tool argument "${key}" must be boolean`, "invalid_request", { statusCode: 400 });
    }
    if (spec.type === "array" && !Array.isArray(val)) {
      throw new ResearchError(`Tool argument "${key}" must be array`, "invalid_request", { statusCode: 400 });
    }
  }
}

export function resolveEffectivePermittedToolIds(params: {
  actor: AuthenticatedActor;
  agent: AgentRecord;
  projectPolicy?: ProjectAgentPolicyContract;
  parentAllowedToolIds?: ReadonlySet<string>;
  explicitMcpToolIds?: ReadonlyArray<string>;
  projectId?: string;
  registry?: ToolRegistry;
}): Set<string> {
  const registry = params.registry ?? defaultToolRegistry;
  const available = registry
    .listAll(params.actor, {
      projectId: params.projectId,
      permittedConnectorIds: params.projectPolicy?.allowedConnectorIds,
      permittedMcpServerIds: params.projectPolicy?.allowedMcpServerIds,
    })
    .filter((t) => t.availability === "AVAILABLE" && t.riskClass !== "UNAVAILABLE");
  const availableIds = new Set(available.map((t) => t.id));

  let permitted = new Set(
    params.agent.enabledTools.filter((id) => availableIds.has(id))
  );

  // Allow explicitly user-selected authorized MCP tools at top-level only (never union during delegation)
  if (!params.parentAllowedToolIds && params.explicitMcpToolIds?.length) {
    for (const id of params.explicitMcpToolIds) {
      if (id.startsWith("mcp.") && availableIds.has(id)) {
        permitted.add(id);
      }
    }
  }

  // Intersect with project policy if configured (never union permissions upward)
  if (params.projectPolicy?.allowedToolNames) {
    const projectSet = new Set(params.projectPolicy.allowedToolNames);
    permitted = new Set([...permitted].filter((id) => projectSet.has(id)));
  }

  // Intersect with parent execution's effective permissions on delegation
  if (params.parentAllowedToolIds) {
    permitted = new Set([...permitted].filter((id) => params.parentAllowedToolIds!.has(id)));
  }

  return permitted;
}

export interface ToolExecutionOutcome {
  status: "COMPLETED" | "WAITING_FOR_APPROVAL" | "DENIED" | "UNAVAILABLE" | "FAILED" | "CANCELLED" | "TIMED_OUT";
  invocation: ToolInvocationRecord;
  pendingApproval?: ToolApprovalRecord;
  output?: unknown;
  errorMessage?: string;
}

export class ToolExecutor {
  constructor(
    private readonly registry: ToolRegistry = defaultToolRegistry,
    private readonly execRepo: SqliteExecutionRepository = new SqliteExecutionRepository()
  ) {}

  async executeToolCall(params: {
    actor: AuthenticatedActor;
    executionId: string;
    toolId: string;
    argumentsJson: Record<string, unknown>;
    permittedToolIds: ReadonlySet<string>;
    approvalPolicy: AgentApprovalPolicy;
    projectPolicy?: ProjectAgentPolicyContract;
    ctx: ToolExecutionContext;
    approvalId?: string;
    idempotencyKey?: string;
    consumeToolBudget?: () => boolean;
  }): Promise<ToolExecutionOutcome> {
    const { actor, executionId, toolId, argumentsJson, ctx } = params;
    assertPermission(actor, "tools:invoke");

    // 1. Validate registered tool
    const tool: ToolDefinition | undefined = this.registry.get(toolId);
    if (!tool) {
      throw new ResearchError(`Unregistered tool rejected: ${toolId}`, "unauthorized", { statusCode: 403 });
    }

    // 2. Check actor permissions & effective intersected tool grants
    for (const perm of tool.requiredPermissions) {
      assertPermission(actor, perm);
    }
    if (!params.permittedToolIds.has(toolId)) {
      throw new ResearchError(
        `Tool "${toolId}" is not permitted for this agent, project scope, or delegation level`,
        "unauthorized",
        { statusCode: 403 }
      );
    }

    const argsHash = hashToolArgs(argumentsJson);

    // 3. Check idempotency key to prevent duplicate side effects on retries
    if (params.idempotencyKey) {
      const existing = this.execRepo.findToolInvocationByIdempotency(actor, params.idempotencyKey);
      if (existing && existing.status === "COMPLETED") {
        return {
          status: "COMPLETED",
          invocation: existing,
          output: existing.resultJson,
        };
      }
    }

    // 4. Validate tool argument schema cleanly before side effects or approval
    validateToolArgumentsAgainstSchema(tool.inputSchema, argumentsJson);

    const meta = toToolMetadata(tool, ctx);

    // 5. Check real runtime availability
    if (meta.availability !== "AVAILABLE" || meta.riskClass === "UNAVAILABLE") {
      const inv = this.execRepo.createToolInvocation(actor, {
        executionId,
        toolId,
        riskClass: "UNAVAILABLE",
        argumentsJson,
        argsHash,
        idempotencyKey: params.idempotencyKey,
        status: "UNAVAILABLE",
      });
      this.execRepo.updateToolInvocation(actor, inv.id, {
        status: "UNAVAILABLE",
        errorMessage: meta.availabilityReason ?? `Tool ${toolId} is unavailable`,
        completedAt: new Date().toISOString(),
      });
      this.execRepo.appendEvent(actor, executionId, "tool_failed", `Tool "${toolId}" unavailable`, {
        toolId,
        reason: meta.availabilityReason,
      });
      return {
        status: "UNAVAILABLE",
        invocation: this.execRepo.listToolInvocations(actor, executionId).find((x) => x.id === inv.id)!,
        errorMessage: meta.availabilityReason ?? `Tool ${toolId} unavailable`,
      };
    }

    // 6. Determine approval requirement based on risk class + policy + project policy
    const requiresApproval =
      tool.requiresApprovalByDefault ||
      meta.riskClass === "DESTRUCTIVE" ||
      meta.riskClass === "SENSITIVE" ||
      (meta.riskClass === "LOCAL_WRITE" &&
        (params.approvalPolicy.requireApprovalForLocalWrites ||
          params.projectPolicy?.requireApprovalForWrites)) ||
      (meta.riskClass === "EXTERNAL_READ" && params.approvalPolicy.requireApprovalForExternalReads) ||
      (meta.riskClass === "EXTERNAL_WRITE" && params.approvalPolicy.requireApprovalForExternalWrites);

    if (requiresApproval) {
      if (!params.approvalId) {
        const inv = this.execRepo.createToolInvocation(actor, {
          executionId,
          toolId,
          riskClass: meta.riskClass,
          argumentsJson,
          argsHash,
          idempotencyKey: params.idempotencyKey,
          status: "PENDING_APPROVAL",
        });
        const approval = this.execRepo.createApproval(actor, {
          invocationId: inv.id,
          executionId,
          toolId,
          requestedAction: `${meta.name} (${toolId})`,
          affectedResource:
            typeof argumentsJson.connectorInstanceId === "string"
              ? `connector:${argumentsJson.connectorInstanceId}:${String(argumentsJson.operation ?? toolId)}`
              : typeof argumentsJson.projectId === "string"
                ? `project:${argumentsJson.projectId}`
                : typeof argumentsJson.noteId === "string"
                  ? `note:${argumentsJson.noteId}`
                  : ctx.projectId
                    ? `project:${ctx.projectId}`
                    : undefined,
          argumentsJson,
          argsHash,
          expectedSideEffect: meta.sideEffect,
          destination: meta.externalTransmission
            ? typeof argumentsJson.connectorInstanceId === "string"
              ? `connector:${argumentsJson.connectorInstanceId}`
              : tool.pluginId
                ? `integration:${tool.pluginId}`
                : "external_service"
            : undefined,
          riskClass: meta.riskClass,
        });
        this.execRepo.appendEvent(
          actor,
          executionId,
          "approval_required",
          `Approval required before running "${toolId}"`,
          { approvalId: approval.id, invocationId: inv.id, toolId, riskClass: meta.riskClass }
        );
        return {
          status: "WAITING_FOR_APPROVAL",
          invocation: inv,
          pendingApproval: approval,
        };
      }

      // Consume single-use approval bound to exact actor, executionId, toolId, and argsHash
      this.execRepo.consumeApprovedToken(actor, {
        approvalId: params.approvalId,
        executionId,
        toolId,
        argsHash,
      });
    }

    // 7. Reserve shared execution tool budget
    if (params.consumeToolBudget && !params.consumeToolBudget()) {
      throw new ResearchError("Shared execution tool call budget exhausted", "budget_exhausted", {
        statusCode: 400,
        retryable: false,
      });
    }

    const inv = this.execRepo.createToolInvocation(actor, {
      executionId,
      toolId,
      riskClass: meta.riskClass,
      argumentsJson,
      argsHash,
      idempotencyKey: params.idempotencyKey,
      status: "RUNNING",
    });
    this.execRepo.appendEvent(actor, executionId, "tool_started", `Running tool "${toolId}"`, {
      toolId,
      invocationId: inv.id,
    });

    const started = Date.now();
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), meta.timeoutMs);
    const onParentAbort = () => timeoutController.abort();
    ctx.signal.addEventListener("abort", onParentAbort, { once: true });

    try {
      const execPromise = tool.execute(argumentsJson, {
        ...ctx,
        signal: timeoutController.signal,
      });
      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutController.signal.addEventListener(
          "abort",
          () => {
            reject(
              new ResearchError(
                ctx.signal.aborted
                  ? `Tool "${toolId}" cancelled`
                  : `Tool "${toolId}" timed out after ${meta.timeoutMs}ms`,
                ctx.signal.aborted ? "research_cancelled" : "provider_timeout",
                { retryable: false }
              )
            );
          },
          { once: true }
        );
      });

      const rawResult = await Promise.race([execPromise, timeoutPromise]);
      const safeResult = redactSensitiveToolOutput(rawResult);
      const durationMs = Date.now() - started;
      const summary = JSON.stringify(safeResult).slice(0, 320);

      const completed = this.execRepo.updateToolInvocation(actor, inv.id, {
        status: "COMPLETED",
        resultJson: safeResult,
        resultSummary: summary,
        durationMs,
        completedAt: new Date().toISOString(),
      });
      this.execRepo.appendEvent(actor, executionId, "tool_completed", `Tool "${toolId}" completed`, {
        toolId,
        invocationId: inv.id,
        durationMs,
      });

      return {
        status: "COMPLETED",
        invocation: completed,
        output: safeResult,
      };
    } catch (err) {
      const durationMs = Date.now() - started;
      const isCancelled =
        ctx.signal.aborted || (err instanceof ResearchError && err.kind === "research_cancelled");
      const isTimeout = err instanceof ResearchError && err.kind === "provider_timeout";
      const safeMsg = err instanceof Error ? err.message.slice(0, 300) : "Tool execution failed";
      const status = isCancelled ? "CANCELLED" : isTimeout ? "TIMED_OUT" : "FAILED";

      const failed = this.execRepo.updateToolInvocation(actor, inv.id, {
        status,
        errorMessage: safeMsg,
        durationMs,
        completedAt: new Date().toISOString(),
      });
      this.execRepo.appendEvent(actor, executionId, "tool_failed", `Tool "${toolId}" ${status.toLowerCase()}`, {
        toolId,
        invocationId: inv.id,
        error: safeMsg,
      });
      return {
        status,
        invocation: failed,
        errorMessage: safeMsg,
      };
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener("abort", onParentAbort);
    }
  }
}
