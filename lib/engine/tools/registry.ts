import type {
  AuthenticatedActor,
  ToolDefinition,
  ToolExecutionContext,
} from "../../core/contracts";
import type { NormalizedToolCall, NormalizedToolDeclaration } from "../types";
import { ResearchError } from "../errors";
import { assertPermission } from "../security/authz";

export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();

  register<TInput, TOutput>(tool: ToolDefinition<TInput, TOutput>): void {
    this.tools.set(tool.id, tool as ToolDefinition);
  }

  listDeclarations(actor: AuthenticatedActor): NormalizedToolDeclaration[] {
    const allowed: NormalizedToolDeclaration[] = [];
    for (const tool of this.tools.values()) {
      const hasAll = tool.requiredPermissions.every((perm) =>
        actor.permissions.includes(perm)
      );
      if (!hasAll) continue;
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
