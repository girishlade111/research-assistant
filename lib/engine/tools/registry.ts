import type {
  AuthenticatedActor,
  ToolDefinition,
  ToolExecutionContext,
} from "../../core/contracts";
import type {
  ExternalPluginToolRegistration,
  ToolMetadata,
} from "../../core/tools";
import type { NormalizedToolCall, NormalizedToolDeclaration } from "../types";
import { ResearchError } from "../errors";
import { assertPermission } from "../security/authz";
import { ensureBuiltinToolsRegistered, toToolMetadata } from "./builtin-tools";

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();
  private builtinsLoaded = false;

  private ensureBuiltins(): void {
    if (this.builtinsLoaded) return;
    this.builtinsLoaded = true;
    ensureBuiltinToolsRegistered(this);
  }

  has(toolId: string): boolean {
    return this.tools.has(toolId);
  }

  register<TInput, TOutput>(tool: ToolDefinition<TInput, TOutput>): void {
    this.tools.set(tool.id, tool as ToolDefinition);
  }

  unregister(toolId: string): boolean {
    return this.tools.delete(toolId);
  }

  registerPluginTool(registration: ExternalPluginToolRegistration, handler: ToolDefinition["execute"]): void {
    const meta = registration.tool;
    this.register({
      id: meta.id,
      name: meta.name,
      description: meta.description,
      category: meta.category,
      riskClass: meta.riskClass,
      requiredPermissions: meta.requiredPermissions,
      requiredResources: meta.requiredResources,
      externalTransmission: meta.externalTransmission,
      sideEffect: meta.sideEffect,
      timeoutMs: meta.timeoutMs,
      supportsCancellation: meta.supportsCancellation,
      requiresApprovalByDefault: meta.requiresApprovalByDefault,
      pluginId: registration.pluginId,
      inputSchema: meta.inputSchema,
      isAvailable: () => ({
        available: meta.availability === "AVAILABLE",
        reason: meta.availabilityReason,
      }),
      execute: handler,
    });
  }

  get(toolId: string): ToolDefinition | undefined {
    this.ensureBuiltins();
    return this.tools.get(toolId);
  }

  listAll(actor: AuthenticatedActor, ctx?: Partial<ToolExecutionContext>): ToolMetadata[] {
    this.ensureBuiltins();
    const out: ToolMetadata[] = [];
    for (const tool of this.tools.values()) {
      const hasAll = tool.requiredPermissions.every((perm) =>
        actor.permissions.includes(perm)
      );
      if (!hasAll) continue;
      out.push(toToolMetadata(tool, ctx));
    }
    return out;
  }

  listDeclarations(
    actor: AuthenticatedActor,
    allowedToolIds?: ReadonlyArray<string>,
    ctx?: Partial<ToolExecutionContext>
  ): NormalizedToolDeclaration[] {
    this.ensureBuiltins();
    const allowSet = allowedToolIds ? new Set(allowedToolIds) : null;
    const allowed: NormalizedToolDeclaration[] = [];
    for (const tool of this.tools.values()) {
      if (allowSet && !allowSet.has(tool.id)) continue;
      const hasAll = tool.requiredPermissions.every((perm) =>
        actor.permissions.includes(perm)
      );
      if (!hasAll) continue;
      const meta = toToolMetadata(tool, ctx);
      if (meta.availability !== "AVAILABLE" || meta.riskClass === "UNAVAILABLE") continue;
      allowed.push({
        name: tool.id,
        description: tool.description,
        inputSchema: tool.inputSchema ?? { type: "object", properties: {} },
      });
    }
    return allowed;
  }

  async executeAuthorizedToolCall(
    call: NormalizedToolCall,
    ctx: ToolExecutionContext
  ): Promise<unknown> {
    this.ensureBuiltins();
    const tool = this.tools.get(call.name);
    if (!tool) {
      throw new ResearchError(
        `Tool "${call.name}" is not registered or permitted`,
        "unauthorized",
        { statusCode: 403, retryable: false }
      );
    }
    for (const perm of tool.requiredPermissions) {
      assertPermission(ctx.actor, perm);
    }
    return tool.execute(call.arguments, ctx);
  }
}

export const defaultToolRegistry = new ToolRegistry();
