import type { McpPromptRecord, McpResourceRecord } from "../../core/integrations";
import { ResearchError } from "../errors";
import { executeValidatedIntegrationFetch, sanitizeAllowedHeaders } from "../integrations/http";

export interface McpInitializeResult {
  protocolVersion: string;
  serverInfo?: { name?: string; version?: string };
  capabilities: {
    tools: boolean;
    resources: boolean;
    prompts: boolean;
    logging: boolean;
  };
  sessionId?: string;
}

export interface McpRawToolDescriptor {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

const MAX_TOOL_SCHEMA_BYTES = 32_768;
const MAX_RESOURCE_TEXT_BYTES = 512_000;

interface JsonRpcResponse {
  jsonrpc: string;
  id?: number | string | null;
  method?: string;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

function parseJsonRpcOrSsePayload(text: string, contentType: string): JsonRpcResponse {
  if (contentType.includes("text/event-stream") || text.trimStart().startsWith("event:") || text.trimStart().startsWith("data:")) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== "[DONE]");
    for (let i = dataLines.length - 1; i >= 0; i--) {
      try {
        const parsed = JSON.parse(dataLines[i]) as JsonRpcResponse;
        if (parsed && typeof parsed === "object") return parsed;
      } catch {
        // try prior SSE frame
      }
    }
    throw new ResearchError("MCP SSE stream did not contain a valid JSON-RPC frame", "invalid_extracted_content", {
      statusCode: 502,
    });
  }
  const parsed = JSON.parse(text) as JsonRpcResponse;
  if (parsed.method && parsed.id !== undefined) {
    throw new ResearchError(
      `Rejected unsupported MCP server-initiated request: ${parsed.method}`,
      "unauthorized",
      { statusCode: 400 }
    );
  }
  return parsed;
}

export class RemoteMcpClient {
  private sessionId?: string;
  private reqCounter = 1;
  private protocolVersion = "2025-03-26";
  private capabilities = { tools: false, resources: false, prompts: false, logging: false };

  constructor(
    private readonly config: {
      endpointUrl: string;
      transport: "streamable_http" | "sse" | "stdio_unsupported";
      authHeader?: { name: string; value: string };
      allowedHeaders?: string[];
      extraHeaders?: Record<string, string>;
      sessionId?: string;
    }
  ) {
    if (config.transport === "stdio_unsupported") {
      throw new ResearchError(
        "Local stdio MCP servers are disabled in Phase 7; configure a remote Streamable HTTP or SSE endpoint",
        "invalid_request",
        { statusCode: 400 }
      );
    }
    this.sessionId = config.sessionId;
  }

  private buildHeaders(): Record<string, string> {
    const custom = sanitizeAllowedHeaders(this.config.allowedHeaders ?? [], this.config.extraHeaders);
    const headers: Record<string, string> = {
      ...custom,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "Mcp-Protocol-Version": this.protocolVersion,
    };
    if (this.sessionId) {
      headers["Mcp-Session-Id"] = this.sessionId;
    }
    if (this.config.authHeader) {
      headers[this.config.authHeader.name] = this.config.authHeader.value;
    }
    return headers;
  }

  private async rpc(
    method: string,
    params: Record<string, unknown> = {},
    signal?: AbortSignal
  ): Promise<unknown> {
    const id = this.reqCounter++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    const res = await executeValidatedIntegrationFetch(this.config.endpointUrl, {
      method: "POST",
      headers: this.buildHeaders(),
      body: payload,
      timeoutMs: 15_000,
      maxResponseBytes: 1_500_000,
      signal,
    });

    const newSession = res.headers.get("mcp-session-id");
    if (newSession) {
      this.sessionId = newSession;
    }

    if (res.status === 401 || res.status === 403) {
      throw new ResearchError(`MCP authentication failed (HTTP ${res.status})`, "provider_auth", {
        statusCode: res.status,
      });
    }
    if (res.status < 200 || res.status >= 300) {
      throw new ResearchError(`MCP endpoint returned HTTP ${res.status}`, "worker_failure", {
        statusCode: res.status >= 500 ? 502 : res.status,
      });
    }

    const msg = parseJsonRpcOrSsePayload(res.text, res.headers.get("content-type") ?? "");
    if (msg.error) {
      throw new ResearchError(
        `MCP error (${msg.error.code ?? -32000}): ${msg.error.message ?? "Unknown error"}`,
        "worker_failure",
        { statusCode: 502 }
      );
    }
    return msg.result;
  }

  private async notify(method: string, params: Record<string, unknown> = {}, signal?: AbortSignal): Promise<void> {
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params });
    try {
      await executeValidatedIntegrationFetch(this.config.endpointUrl, {
        method: "POST",
        headers: this.buildHeaders(),
        body: payload,
        timeoutMs: 8000,
        signal,
      });
    } catch {
      // Notifications are fire-and-forget best effort
    }
  }

  async initialize(signal?: AbortSignal): Promise<McpInitializeResult> {
    const raw = (await this.rpc(
      "initialize",
      {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "ResAgent", version: "0.7.0" },
      },
      signal
    )) as {
      protocolVersion?: string;
      serverInfo?: { name?: string; version?: string };
      capabilities?: Record<string, unknown>;
    };

    const protocolVersion = typeof raw?.protocolVersion === "string" ? raw.protocolVersion : "2025-03-26";
    this.protocolVersion = protocolVersion;
    const serverCaps = raw?.capabilities ?? {};
    this.capabilities = {
      tools: Boolean(serverCaps.tools),
      resources: Boolean(serverCaps.resources),
      prompts: Boolean(serverCaps.prompts),
      logging: Boolean(serverCaps.logging),
    };

    await this.notify("notifications/initialized", {}, signal);

    return {
      protocolVersion,
      serverInfo: raw?.serverInfo,
      capabilities: this.capabilities,
      sessionId: this.sessionId,
    };
  }

  async listTools(signal?: AbortSignal): Promise<McpRawToolDescriptor[]> {
    if (!this.capabilities.tools) return [];
    const out: McpRawToolDescriptor[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const res = (await this.rpc("tools/list", cursor ? { cursor } : {}, signal)) as {
        tools?: Array<{
          name?: string;
          description?: string;
          inputSchema?: Record<string, unknown>;
          outputSchema?: Record<string, unknown>;
        }>;
        nextCursor?: string;
      };
      for (const tool of res?.tools ?? []) {
        if (!tool.name || typeof tool.name !== "string") continue;
        const schema = tool.inputSchema ?? { type: "object", properties: {} };
        if (JSON.stringify(schema).length > MAX_TOOL_SCHEMA_BYTES) continue;
        out.push({
          name: tool.name.slice(0, 120),
          description: typeof tool.description === "string" ? tool.description.slice(0, 800) : undefined,
          inputSchema: schema,
          outputSchema: tool.outputSchema,
        });
      }
      if (!res?.nextCursor) break;
      cursor = res.nextCursor;
    }
    return out;
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<unknown> {
    return this.rpc("tools/call", { name: toolName, arguments: args }, signal);
  }

  async listResources(signal?: AbortSignal): Promise<McpResourceRecord[]> {
    if (!this.capabilities.resources) return [];
    const out: McpResourceRecord[] = [];
    const res = (await this.rpc("resources/list", {}, signal)) as {
      resources?: Array<{
        uri: string;
        name?: string;
        title?: string;
        description?: string;
        mimeType?: string;
        size?: number;
      }>;
    };
    for (const r of res?.resources ?? []) {
      if (!r.uri) continue;
      out.push({
        uri: r.uri,
        name: r.name || r.uri,
        title: r.title,
        description: r.description?.slice(0, 500),
        mimeType: r.mimeType,
        sizeBytes: r.size,
      });
    }
    try {
      const tplRes = (await this.rpc("resources/templates/list", {}, signal)) as {
        resourceTemplates?: Array<{
          uriTemplate: string;
          name?: string;
          title?: string;
          description?: string;
          mimeType?: string;
        }>;
      };
      for (const t of tplRes?.resourceTemplates ?? []) {
        if (!t.uriTemplate) continue;
        out.push({
          uri: t.uriTemplate,
          name: t.name || t.uriTemplate,
          title: t.title,
          description: t.description?.slice(0, 500),
          mimeType: t.mimeType,
          isTemplate: true,
        });
      }
    } catch {
      // templates optional
    }
    return out;
  }

  async readResource(
    uri: string,
    signal?: AbortSignal
  ): Promise<{ uri: string; mimeType?: string; text: string; truncated: boolean }> {
    const res = (await this.rpc("resources/read", { uri }, signal)) as {
      contents?: Array<{ uri?: string; mimeType?: string; text?: string; blob?: string }>;
    };
    const first = res?.contents?.[0];
    if (!first) {
      throw new ResearchError("MCP resource returned no contents", "invalid_request", { statusCode: 404 });
    }
    if (typeof first.text === "string") {
      const truncated = first.text.length > MAX_RESOURCE_TEXT_BYTES;
      return {
        uri: first.uri ?? uri,
        mimeType: first.mimeType,
        text: truncated ? first.text.slice(0, MAX_RESOURCE_TEXT_BYTES) : first.text,
        truncated,
      };
    }
    if (typeof first.blob === "string") {
      const decoded = Buffer.from(first.blob, "base64").toString("utf8");
      const truncated = decoded.length > MAX_RESOURCE_TEXT_BYTES;
      return {
        uri: first.uri ?? uri,
        mimeType: first.mimeType,
        text: truncated ? decoded.slice(0, MAX_RESOURCE_TEXT_BYTES) : decoded,
        truncated,
      };
    }
    return { uri: first.uri ?? uri, mimeType: first.mimeType, text: "", truncated: false };
  }

  async listPrompts(signal?: AbortSignal): Promise<McpPromptRecord[]> {
    if (!this.capabilities.prompts) return [];
    const res = (await this.rpc("prompts/list", {}, signal)) as {
      prompts?: Array<{
        name: string;
        title?: string;
        description?: string;
        arguments?: Array<{ name: string; description?: string; required?: boolean }>;
      }>;
    };
    return (res?.prompts ?? []).map((p) => ({
      name: p.name,
      title: p.title,
      description: p.description?.slice(0, 500),
      arguments: p.arguments ?? [],
    }));
  }

  async getPrompt(
    name: string,
    args: Record<string, string> = {},
    signal?: AbortSignal
  ): Promise<{ description?: string; messages: Array<{ role: string; text: string }> }> {
    const res = (await this.rpc("prompts/get", { name, arguments: args }, signal)) as {
      description?: string;
      messages?: Array<{ role?: string; content?: { type?: string; text?: string } | string }>;
    };
    const messages = (res?.messages ?? []).map((m) => ({
      role: m.role ?? "user",
      text:
        typeof m.content === "string"
          ? m.content
          : typeof m.content?.text === "string"
            ? m.content.text
            : "",
    }));
    return { description: res?.description, messages };
  }

  async disconnect(signal?: AbortSignal): Promise<void> {
    if (!this.sessionId) return;
    try {
      await executeValidatedIntegrationFetch(this.config.endpointUrl, {
        method: "DELETE",
        headers: this.buildHeaders(),
        timeoutMs: 4000,
        signal,
      });
    } catch {
      // Optional session teardown per MCP Streamable HTTP spec
    } finally {
      this.sessionId = undefined;
    }
  }
}
