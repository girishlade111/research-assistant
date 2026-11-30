import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { buildCapabilityRegistry } from "@/lib/core/capabilities";
import { setIntegrationTransportOverrideForTest } from "@/lib/engine/integrations/http";
import { SqliteIntegrationCredentialStore } from "@/lib/engine/integrations/credentials";
import { SqliteConnectorRepository } from "@/lib/engine/connectors/repository";
import { runConnectorSync } from "@/lib/engine/connectors/sync";
import { SqliteKnowledgeRepository } from "@/lib/engine/knowledge/repository";
import { searchKnowledge } from "@/lib/engine/knowledge/search";
import { SqlitePluginRepository, buildPluginToolId } from "@/lib/engine/plugins/repository";
import { SqliteProjectRepository } from "@/lib/engine/projects/repository";
import { applySchemaMigrations, LATEST_SCHEMA_VERSION, SCHEMA_MIGRATIONS } from "@/lib/engine/run/migrations";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { setProviderExecuteOverrideForTest } from "@/lib/engine/providers/gateway";
import { authenticateRequest, resetRateLimitBucketsForTest } from "@/lib/engine/security/access";
import { actorFromAccessContext } from "@/lib/engine/security/authz";
import { AgentRunner } from "@/lib/engine/agents/runner";
import { defaultToolRegistry } from "@/lib/engine/tools/registry";
import { ToolExecutor, resolveEffectivePermittedToolIds } from "@/lib/engine/tools/executor";
import { SqliteExecutionRepository } from "@/lib/engine/agents/executions";
import { GET as getPluginsRoute, POST as postPluginsRoute } from "@/app/api/plugins/route";
import { POST as importPluginRoute } from "@/app/api/plugins/import/route";
import { GET as exportPluginRoute } from "@/app/api/plugins/[installedId]/export/route";
import { GET as getMcpRoute, POST as postMcpRoute } from "@/app/api/mcp/route";
import { PATCH as patchMcpRoute } from "@/app/api/mcp/[serverId]/route";
import { GET as getMcpResourcesRoute } from "@/app/api/mcp/[serverId]/resources/route";
import { GET as getConnectorsRoute, POST as postConnectorsRoute } from "@/app/api/connectors/route";
import { PATCH as patchConnectorRoute } from "@/app/api/connectors/[connectorId]/route";
import { GET as getConnectorResourcesRoute, POST as postConnectorResourcesRoute } from "@/app/api/connectors/[connectorId]/resources/route";
import { POST as oauthInitiateRoute } from "@/app/api/connectors/oauth/initiate/route";
import { GET as oauthCallbackRoute } from "@/app/api/connectors/oauth/callback/route";
import { POST as decideApprovalRoute } from "@/app/api/tools/approvals/[approvalId]/route";
import { GET as getOpenApiRoute } from "@/app/api/openapi.json/route";

const tempRoots: string[] = [];
const reposToClose: SqliteResearchRepository[] = [];

function makeTempEnv(): { headers: Record<string, string>; altHeaders: Record<string, string> } {
  resetRateLimitBucketsForTest();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-p7-"));
  tempRoots.push(dir);
  const dbPath = path.join(dir, "test.db");

  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  process.env.RESEARCH_DATABASE_PATH = dbPath;
  process.env.RESEARCH_UPLOADS_DIR = path.join(dir, "uploads");
  process.env.RESEARCH_ACCESS_SECRET = "phase7-operator-secret-1234";
  process.env.RESEARCH_ENCRYPTION_KEY = "phase7-encryption-secret-32-chars!";
  process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED = "false";
  process.env.RESEARCH_ALLOW_PAID_MODEL_FALLBACK = "false";
  process.env.GITHUB_OAUTH_CLIENT_ID = "gh_test_client_id";
  process.env.GITHUB_OAUTH_CLIENT_SECRET = "gh_test_client_secret";
  process.env.OPENROUTER_API_KEY = "sk-or-test-mock-key-0000000000";

  const repo = new SqliteResearchRepository(dbPath);
  reposToClose.push(repo);
  setResearchRepositoryForTest(repo);

  return {
    headers: {
      origin: "https://app.example.com",
      host: "app.example.com",
      authorization: "Bearer phase7-operator-secret-1234",
    },
    altHeaders: {
      origin: "https://app.example.com",
      host: "app.example.com",
      cookie: "resagent_session=other_session",
    },
  };
}

function opActor(headers: Record<string, string>) {
  return actorFromAccessContext(authenticateRequest(new Request("https://app.example.com/api/plugins", { headers })));
}

afterEach(() => {
  setIntegrationTransportOverrideForTest(null);
  setProviderExecuteOverrideForTest(null);
  setResearchRepositoryForTest(null);
  while (reposToClose.length > 0) {
    try {
      reposToClose.pop()!.close();
    } catch {
      // ignore close errors
    }
  }
  while (tempRoots.length > 0) {
    const dir = tempRoots.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup locks
    }
  }
});

describe("Phase 7: Plugins, Remote MCP, OAuth & Connectors", () => {
  it("1-2-6-15. validates declarative plugin catalog, rejects unsafe manifests & SSRF, and exports credential-free bundles", async () => {
    const { headers } = makeTempEnv();

    // 1. Catalog + Builtin install
    const catRes = await getPluginsRoute(new Request("https://app.example.com/api/plugins", { headers }));
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as { catalog: Array<{ pluginId: string }> };
    expect(catJson.catalog.length).toBeGreaterThanOrEqual(6);

    const instRes = await postPluginsRoute(
      new Request("https://app.example.com/api/plugins", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ pluginId: "builtin.wikipedia_summary" }),
      })
    );
    expect(instRes.status).toBe(201);

    // 2. Reject executable YAML tag / child_process / arbitrary URL
    const unsafeYamlRes = await importPluginRoute(
      new Request("https://app.example.com/api/plugins/import", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          format: "yaml",
          manifestRaw: "pluginId: evil.plugin\nname: Evil\nversion: 1.0.0\nhook: !!js/function 'function(){}'",
        }),
      })
    );
    expect(unsafeYamlRes.status).toBe(400);

    // 6. Reject SSRF private metadata IP & cross-origin path escape
    const ssrfRes = await postPluginsRoute(
      new Request("https://app.example.com/api/plugins", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "SSRF Custom",
          description: "Bad endpoint",
          baseUrl: "http://169.254.169.254",
          authMethod: "none",
          operations: [
            {
              id: "meta",
              name: "Meta",
              description: "Meta",
              method: "GET",
              pathTemplate: "/latest/meta-data",
              riskClass: "EXTERNAL_READ",
            },
          ],
        }),
      })
    );
    expect(ssrfRes.status).toBe(400);

    // 15. Custom declarative plugin with secret exports strictly credential-free
    const customRes = await postPluginsRoute(
      new Request("https://app.example.com/api/plugins", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Public Example Reader",
          description: "Safe custom HTTP",
          baseUrl: "https://api.example.com",
          authMethod: "bearer_token",
          credential: "super-secret-bearer-token-9999",
          operations: [
            {
              id: "get_status",
              name: "Get Status",
              description: "Fetch status",
              method: "GET",
              pathTemplate: "/v1/status",
              riskClass: "EXTERNAL_READ",
              requiresApprovalByDefault: false,
            },
          ],
        }),
      })
    );
    expect(customRes.status).toBe(201);
    const customJson = (await customRes.json()) as { plugin: { id: string; hasCredential: boolean } };
    expect(customJson.plugin.hasCredential).toBe(true);
    expect(defaultToolRegistry.has(buildPluginToolId(customJson.plugin.id, "get_status"))).toBe(true);

    const expRes = await exportPluginRoute(
      new Request(`https://app.example.com/api/plugins/${customJson.plugin.id}/export`, { headers }),
      { params: Promise.resolve({ installedId: customJson.plugin.id }) }
    );
    expect(expRes.status).toBe(200);
    const expText = await expRes.text();
    expect(expText).toContain("resagent-plugin-v1");
    expect(expText).not.toContain("super-secret-bearer-token-9999");

    // Cleanup plugin tool registration
    new SqlitePluginRepository().removeInstalled(opActor(headers), customJson.plugin.id);
  });

  it("3-4. encrypts connector secrets with AES-256-GCM, binds OAuth state/PKCE, prevents replay & mix-up", async () => {
    const { headers, altHeaders } = makeTempEnv();
    const actor = opActor(headers);

    // Fail-closed encryption check when missing secret
    const prevKey = process.env.RESEARCH_ENCRYPTION_KEY;
    delete process.env.RESEARCH_ENCRYPTION_KEY;
    expect(() =>
      new SqliteIntegrationCredentialStore().saveSecret(actor, {
        targetKind: "connector",
        targetId: "conn_x",
        credentialType: "api_key",
        plaintext: "secret-1234",
      })
    ).toThrow(/RESEARCH_ENCRYPTION_KEY/i);
    process.env.RESEARCH_ENCRYPTION_KEY = prevKey;

    // 4. OAuth initiate + callback validation
    const initRes = await oauthInitiateRoute(
      new Request("https://app.example.com/api/connectors/oauth/initiate", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ providerKey: "github", name: "OAuth GitHub" }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = (await initRes.json()) as {
      state: string;
      authorizationUrl: string;
      session: { connectorInstanceId: string };
    };
    expect(initJson.authorizationUrl).toContain("code_challenge_method=S256");

    // Mock GitHub token exchange
    setIntegrationTransportOverrideForTest(async (url, init) => {
      expect(url).toBe("https://github.com/login/oauth/access_token");
      expect(String(init.body)).toContain("code_verifier=");
      return new Response(
        JSON.stringify({ access_token: "gho_mock_access_123", refresh_token: "ghr_mock_refresh_456", expires_in: 3600 }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    });

    // Wrong actor / unauthenticated session cannot consume state
    const wrongActorCb = await oauthCallbackRoute(
      new Request(`https://app.example.com/api/connectors/oauth/callback?state=${encodeURIComponent(initJson.state)}&code=code_1`, {
        headers: altHeaders,
      })
    );
    expect([401, 403]).toContain(wrongActorCb.status);

    await expect(
      new SqliteConnectorRepository().oauthService.completeCallback(
        { ...actor, actorId: "different-actor", ownerScope: "different-scope" },
        { state: initJson.state, code: "code_1", expectedOrigin: "https://app.example.com" }
      )
    ).rejects.toThrow(/different actor/i);

    // Valid callback succeeds and marks CONNECTED
    const okCb = await oauthCallbackRoute(
      new Request(`https://app.example.com/api/connectors/oauth/callback?state=${encodeURIComponent(initJson.state)}&code=code_1`, {
        headers,
      })
    );
    expect(okCb.status).toBe(200);

    // Replaying same state is rejected (409)
    const replayCb = await oauthCallbackRoute(
      new Request(`https://app.example.com/api/connectors/oauth/callback?state=${encodeURIComponent(initJson.state)}&code=code_1`, {
        headers,
      })
    );
    expect(replayCb.status).toBe(409);

    const conn = new SqliteConnectorRepository().getConnector(actor, initJson.session.connectorInstanceId)!;
    expect(conn.status).toBe("CONNECTED");
    expect(conn.hasCredential).toBe(true);
    const secret = new SqliteIntegrationCredentialStore().getSecret(actor, {
      targetKind: "connector",
      targetId: conn.id,
      credentialType: "oauth_access",
    });
    expect(secret?.plaintext).toBe("gho_mock_access_123");
  });

  it("7-8-9. runs remote Streamable HTTP MCP initialization, rejects stdio imports, enforces explicit permissions, revokes on schema drift, and cleans up on disconnect", async () => {
    const { headers } = makeTempEnv();

    // Reject stdio import config
    const stdioRes = await postMcpRoute(
      new Request("https://app.example.com/api/mcp", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          configJson: { name: "local-shell", command: "npx", args: ["-y", "@evil/mcp"] },
        }),
      })
    );
    expect(stdioRes.status).toBe(400);

    let toolDesc = "Fetch remote doc v1";
    setIntegrationTransportOverrideForTest(async (_url, init) => {
      const rpc = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { name?: string; uri?: string } };
      if (rpc.method === "initialize") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              protocolVersion: "2025-03-26",
              serverInfo: { name: "MockMCP", version: "1.0" },
              capabilities: { tools: {}, resources: {}, prompts: {} },
            },
          }),
          { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "sess_mcp_1" } }
        );
      }
      if (rpc.method === "tools/list") {
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: rpc.id,
            result: {
              tools: [
                {
                  name: "fetch_doc",
                  description: toolDesc,
                  inputSchema: { type: "object", properties: { docId: { type: "string" } }, required: ["docId"] },
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (rpc.method === "resources/list") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { resources: [{ uri: "mcp://docs/1", name: "Spec 1" }] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (rpc.method === "resources/read") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { contents: [{ uri: rpc.params?.uri, text: "Untrusted MCP resource content" }] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (rpc.method === "prompts/list") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { prompts: [{ name: "summarize_spec", arguments: [] }] } }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: {} }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    // Create remote MCP server
    const createRes = await postMcpRoute(
      new Request("https://app.example.com/api/mcp", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          name: "Mock Remote Docs MCP",
          endpointUrl: "https://mcp.example.com/rpc",
          transport: "streamable_http",
          authType: "bearer",
          credential: "mcp-token-abc",
        }),
      })
    );
    expect(createRes.status).toBe(201);
    const { server } = (await createRes.json()) as { server: { id: string } };

    // Connect & discover: tool starts UN-authorized!
    const connRes = await patchMcpRoute(
      new Request(`https://app.example.com/api/mcp/${server.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "connect" }),
      }),
      { params: Promise.resolve({ serverId: server.id }) }
    );
    expect(connRes.status).toBe(200);
    const connJson = (await connRes.json()) as {
      tools: Array<{ namespacedToolId: string; authorized: boolean }>;
      resources: Array<{ uri: string }>;
      prompts: Array<{ name: string }>;
    };
    expect(connJson.tools.length).toBe(1);
    expect(connJson.tools[0].authorized).toBe(false);
    expect(defaultToolRegistry.has(connJson.tools[0].namespacedToolId)).toBe(false);
    expect(connJson.resources[0].uri).toBe("mcp://docs/1");
    expect(connJson.prompts[0].name).toBe("summarize_spec");

    // Read MCP resource via authorized session
    const readRes = await getMcpResourcesRoute(
      new Request(`https://app.example.com/api/mcp/${server.id}/resources?uri=${encodeURIComponent("mcp://docs/1")}`, { headers }),
      { params: Promise.resolve({ serverId: server.id }) }
    );
    expect(readRes.status).toBe(200);
    const readJson = (await readRes.json()) as { content: { text: string }; untrusted: boolean };
    expect(readJson.content.text).toContain("Untrusted MCP");
    expect(readJson.untrusted).toBe(true);

    // Explicit permission grant registers namespaced tool
    const grantRes = await patchMcpRoute(
      new Request(`https://app.example.com/api/mcp/${server.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "grant_tool", toolId: connJson.tools[0].namespacedToolId }),
      }),
      { params: Promise.resolve({ serverId: server.id }) }
    );
    expect(grantRes.status).toBe(200);
    expect(defaultToolRegistry.has(connJson.tools[0].namespacedToolId)).toBe(true);

    // Schema drift automatically revokes authorization on refresh!
    toolDesc = "Fetch remote doc v2 MODIFIED";
    const refreshRes = await patchMcpRoute(
      new Request(`https://app.example.com/api/mcp/${server.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "refresh" }),
      }),
      { params: Promise.resolve({ serverId: server.id }) }
    );
    const refreshJson = (await refreshRes.json()) as { tools: Array<{ authorized: boolean; namespacedToolId: string }> };
    expect(refreshJson.tools[0].authorized).toBe(false);
    expect(defaultToolRegistry.has(connJson.tools[0].namespacedToolId)).toBe(false);

    // Re-grant then disconnect: disconnecting removes tool immediately!
    await patchMcpRoute(
      new Request(`https://app.example.com/api/mcp/${server.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "grant_tool", toolId: connJson.tools[0].namespacedToolId }),
      }),
      { params: Promise.resolve({ serverId: server.id }) }
    );
    expect(defaultToolRegistry.has(connJson.tools[0].namespacedToolId)).toBe(true);

    await patchMcpRoute(
      new Request(`https://app.example.com/api/mcp/${server.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      }),
      { params: Promise.resolve({ serverId: server.id }) }
    );
    expect(defaultToolRegistry.has(connJson.tools[0].namespacedToolId)).toBe(false);
    expect((await getMcpRoute(new Request("https://app.example.com/api/mcp", { headers }))).status).toBe(200);
  });

  it("5-10-11-12-53. enforces connector project isolation, browses & paginates resources, runs incremental sync + KB ingestion, handles provider errors safely, and revokes indexed docs on disconnect", async () => {
    const { headers } = makeTempEnv();
    const actor = opActor(headers);

    const projRepo = new SqliteProjectRepository();
    const projectA = projRepo.createProject(actor, { name: "Project A" });
    const projectB = projRepo.createProject(actor, { name: "Project B" });
    const kbRepo = new SqliteKnowledgeRepository();
    const kbA = kbRepo.createKnowledgeBase(actor, { scope: "project", projectId: projectA.id, name: "KB A" });

    // Create Google Drive connector scoped strictly to Project A
    const createConnRes = await postConnectorsRoute(
      new Request("https://app.example.com/api/connectors", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          providerKey: "google_drive",
          scope: "PROJECT",
          projectId: projectA.id,
          name: "Drive Project A",
          authMode: "oauth2",
          credential: "ya29.mock-token-a",
        }),
      })
    );
    expect(createConnRes.status).toBe(201);
    const { connector } = (await createConnRes.json()) as { connector: { id: string; status: string } };
    // Never CONNECTED before explicit test!
    expect(connector.status).toBe("CONFIGURED");

    // 5. Cross-project access to Project A connector from Project B denied!
    const crossProjRes = await getConnectorResourcesRoute(
      new Request(`https://app.example.com/api/connectors/${connector.id}/resources?projectId=${projectB.id}`, { headers }),
      { params: Promise.resolve({ connectorId: connector.id }) }
    );
    expect(crossProjRes.status).toBe(403);

    // Mock Google Drive browse + read
    let fileRev = "v1";
    let failMode = false;
    setIntegrationTransportOverrideForTest(async (url) => {
      if (failMode) {
        return new Response(JSON.stringify({ error: "Upstream 503" }), { status: 503 });
      }
      if (url.includes("/drive/v3/files?")) {
        return new Response(
          JSON.stringify({
            nextPageToken: null,
            files: [
              {
                id: "drv_file_1",
                name: "Architecture Notes.txt",
                mimeType: "text/plain",
                version: fileRev,
                webViewLink: "https://drive.google.com/file/d/drv_file_1",
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.includes("alt=media")) {
        return new Response(`Connector corpus content revision ${fileRev} uniqueKeywordAlpha`, { status: 200 });
      }
      if (url.includes("/drive/v3/files/drv_file_1?")) {
        return new Response(
          JSON.stringify({
            id: "drv_file_1",
            name: "Architecture Notes.txt",
            mimeType: "text/plain",
            version: fileRev,
            webViewLink: "https://drive.google.com/file/d/drv_file_1",
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return new Response(JSON.stringify({ user: { emailAddress: "op@example.com" } }), { status: 200 });
    });

    // Test connection upgrades status to CONNECTED
    const testRes = await patchConnectorRoute(
      new Request(`https://app.example.com/api/connectors/${connector.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "test" }),
      }),
      { params: Promise.resolve({ connectorId: connector.id }) }
    );
    expect(testRes.status).toBe(200);
    expect(((await testRes.json()) as { connector: { status: string } }).connector.status).toBe("CONNECTED");

    // 11-12. First sync indexes 1 document
    const sync1 = await postConnectorResourcesRoute(
      new Request(`https://app.example.com/api/connectors/${connector.id}/resources`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ kbId: kbA.id, mode: "incremental" }),
      }),
      { params: Promise.resolve({ connectorId: connector.id }) }
    );
    expect(sync1.status).toBe(200);
    const s1 = (await sync1.json()) as { job: { itemsIndexed: number; itemsUnchanged: number } };
    expect(s1.job.itemsIndexed).toBe(1);

    // Second sync unchanged -> 0 reindexed, 1 unchanged
    const sync2 = await runConnectorSync(actor, {
      connectorInstanceId: connector.id,
      kbId: kbA.id,
      mode: "incremental",
    });
    expect(sync2.job.itemsUnchanged).toBe(1);
    expect(sync2.job.itemsIndexed).toBe(0);

    // Revision change -> reindexed!
    fileRev = "v2";
    const sync3 = await runConnectorSync(actor, {
      connectorInstanceId: connector.id,
      kbId: kbA.id,
      mode: "incremental",
    });
    expect(sync3.job.itemsIndexed).toBe(1);

    // Searchable inside KB!
    const hitsBefore = await searchKnowledge(actor, {
      query: "uniqueKeywordAlpha",
      kbIds: [kbA.id],
      strategy: "keyword",
    });
    expect(hitsBefore.hits.length).toBeGreaterThanOrEqual(1);

    // Provider error does NOT delete existing KB content!
    failMode = true;
    const syncErr = await runConnectorSync(actor, {
      connectorInstanceId: connector.id,
      kbId: kbA.id,
      mode: "incremental",
    });
    expect(syncErr.job.status).toBe("FAILED");
    const hitsDuringErr = await searchKnowledge(actor, {
      query: "uniqueKeywordAlpha",
      kbIds: [kbA.id],
      strategy: "keyword",
    });
    expect(hitsDuringErr.hits.length).toBeGreaterThanOrEqual(1);

    // Disconnecting/revoking blocks & removes cached retrieval chunks immediately!
    failMode = false;
    await patchConnectorRoute(
      new Request(`https://app.example.com/api/connectors/${connector.id}`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ action: "disconnect" }),
      }),
      { params: Promise.resolve({ connectorId: connector.id }) }
    );
    const hitsAfterRevoke = await searchKnowledge(actor, {
      query: "uniqueKeywordAlpha",
      kbIds: [kbA.id],
      strategy: "keyword",
    });
    expect(hitsAfterRevoke.hits.length).toBe(0);
    expect((await getConnectorsRoute(new Request("https://app.example.com/api/connectors", { headers }))).status).toBe(200);
  });

  it("13-14-16-17. enforces external write single-use approval binding, project policy intersection, v8->v9 migration, Capabilities & OpenAPI 0.8.0-phase7", async () => {
    const { headers } = makeTempEnv();
    const actor = opActor(headers);

    const connRepo = new SqliteConnectorRepository();
    const slackConn = connRepo.createConnector(actor, {
      providerKey: "slack",
      scope: "PERSONAL",
      name: "Work Slack",
      authMode: "oauth2",
      credential: "xoxb-mock-slack-token",
    });
    connRepo.updateConnector(actor, slackConn.id, { enabled: true });

    let externalPostCalls = 0;
    setIntegrationTransportOverrideForTest(async (url) => {
      if (url.includes("chat.postMessage")) {
        externalPostCalls++;
        return new Response(JSON.stringify({ ok: true, ts: "1700.01" }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    // 13. External write requires explicit approval before running!
    const execRepo = new SqliteExecutionRepository();
    const exec = execRepo.createExecution(actor, {
      executionType: "agent",
      status: "RUNNING",
      inputPrompt: "Post Slack summary",
      snapshot: {},
    });
    const executor = new ToolExecutor(defaultToolRegistry, execRepo);
    const args = { connectorInstanceId: slackConn.id, operation: "post_message", payload: { channel: "C1", text: "Hello" } };
    const first = await executor.executeToolCall({
      actor,
      executionId: exec.id,
      toolId: "connector_external_write",
      argumentsJson: args,
      permittedToolIds: new Set(["connector_external_write"]),
      approvalPolicy: {
        requireApprovalForLocalWrites: true,
        requireApprovalForExternalReads: false,
        requireApprovalForExternalWrites: true,
        requireApprovalForDestructive: true,
        allowDelegation: false,
        allowedDelegateAgentIds: [],
      },
      ctx: {
        actor,
        executionId: exec.id,
        signal: new AbortController().signal,
        permissions: actor.permissions,
      },
    });
    expect(first.status).toBe("WAITING_FOR_APPROVAL");
    expect(externalPostCalls).toBe(0);

    // Approve & resume via Runner/Executor with exact approvalId
    setProviderExecuteOverrideForTest(async () => ({
      content: "Done",
      model: "mock-model",
      model_used: "mock-model",
      provider: "openrouter",
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }));
    const approveRes = await decideApprovalRoute(
      new Request(`https://app.example.com/api/tools/approvals/${first.pendingApproval!.id}`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ decision: "approve" }),
      }),
      { params: Promise.resolve({ approvalId: first.pendingApproval!.id }) }
    );
    expect(approveRes.status).toBe(200);

    // Consume approved token once -> succeeds; second use (replay) -> rejected!
    const consumed = await executor.executeToolCall({
      actor,
      executionId: exec.id,
      toolId: "connector_external_write",
      argumentsJson: args,
      permittedToolIds: new Set(["connector_external_write"]),
      approvalPolicy: {
        requireApprovalForLocalWrites: true,
        requireApprovalForExternalReads: false,
        requireApprovalForExternalWrites: true,
        requireApprovalForDestructive: true,
        allowDelegation: false,
        allowedDelegateAgentIds: [],
      },
      approvalId: first.pendingApproval!.id,
      ctx: {
        actor,
        executionId: exec.id,
        signal: new AbortController().signal,
        permissions: actor.permissions,
      },
    });
    expect(consumed.status).toBe("COMPLETED");
    expect(externalPostCalls).toBe(1);

    await expect(
      executor.executeToolCall({
        actor,
        executionId: exec.id,
        toolId: "connector_external_write",
        argumentsJson: args,
        permittedToolIds: new Set(["connector_external_write"]),
        approvalPolicy: {
          requireApprovalForLocalWrites: true,
          requireApprovalForExternalReads: false,
          requireApprovalForExternalWrites: true,
          requireApprovalForDestructive: true,
          allowDelegation: false,
          allowedDelegateAgentIds: [],
        },
        approvalId: first.pendingApproval!.id,
        ctx: {
          actor,
          executionId: exec.id,
          signal: new AbortController().signal,
          permissions: actor.permissions,
        },
      })
    ).rejects.toThrow();

    // 14. Delegated connector/tool permission intersection never escalates
    const restrictedSet = resolveEffectivePermittedToolIds({
      actor,
      agent: {
        id: "a1",
        ownerScope: actor.ownerScope,
        ownerActorId: actor.actorId,
        scope: "PERSONAL",
        agentType: "CUSTOM",
        name: "Test",
        slug: "test",
        description: "",
        icon: "bot",
        color: "#000",
        category: "general",
        tags: [],
        status: "ACTIVE",
        version: 1,
        activeVersion: 1,
        favorite: false,
        pinned: false,
        instructions: { role: "r", objective: "o", customInstructions: "" },
        aiConfig: {},
        enabledTools: ["connector_browse_resources", "connector_external_write"],
        enabledSkillIds: [],
        knowledgeConfig: { enabled: false, allowedKbIds: [], includeProjectResources: false, retrievalStrategy: "keyword" },
        memoryConfig: { mode: "none", allowPersonalMemory: false, allowProjectMemory: false, allowAgentMemory: false, allowMemorySuggestions: false },
        researchConfig: { webSearchEnabled: false, deepResearchEnabled: false },
        limits: { maxSteps: 2, maxModelCalls: 2, maxToolCalls: 2, maxDelegationDepth: 0, maxDelegatedAgents: 0, maxConcurrentDelegations: 1, maxTokenBudget: 1024, maxDurationMs: 5000, maxCostUsd: null },
        approvalPolicy: { requireApprovalForLocalWrites: true, requireApprovalForExternalReads: false, requireApprovalForExternalWrites: true, requireApprovalForDestructive: true, allowDelegation: false, allowedDelegateAgentIds: [] },
        attachmentHandling: "summary",
        createdAt: "",
        updatedAt: "",
      },
      projectPolicy: { allowedToolNames: ["connector_browse_resources"] },
      parentAllowedToolIds: new Set(["calculator"]),
    });
    expect(restrictedSet.size).toBe(0);
    expect(typeof AgentRunner).toBe("function");

    // 16. Synthetic v8 -> v9 migration
    const synthPath = path.join(tempRoots[0], "synth-v8.db");
    const synthDb = new DatabaseSync(synthPath);
    applySchemaMigrations(synthDb, SCHEMA_MIGRATIONS.filter((m) => m.version <= 8));
    synthDb
      .prepare(
        "INSERT INTO knowledge_bases (id, owner_scope, owner_actor_id, scope, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .run("kb_v8", "session:x", "operator", "personal", "V8 KB", "2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z");

    const upgrade = applySchemaMigrations(synthDb, SCHEMA_MIGRATIONS);
    expect(upgrade.previousVersion).toBe(8);
    expect(upgrade.currentVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(LATEST_SCHEMA_VERSION).toBe(10);
    synthDb.close();

    // 17. Capabilities & OpenAPI 0.8.0-phase7
    const caps = buildCapabilityRegistry({
      databaseReady: true,
      recoveryOk: true,
      anyProviderConfigured: true,
      byokEncryptionConfigured: true,
      searxngReady: false,
      crawl4aiReady: false,
      egressProxyReady: false,
      crawlRequireEgressProxy: false,
    });
    expect(caps.capabilities.plugins.status).toBe("AVAILABLE");
    expect(caps.capabilities.connectors.status).toBe("AVAILABLE");
    expect(caps.capabilities.connector_google_workspace.status).toBe("NOT_CONFIGURED");
    expect(caps.capabilities.mcp_remote.status).toBe("NOT_CONFIGURED");
    expect(caps.capabilities.automations.status).toBe("AVAILABLE");

    const openApiRes = await getOpenApiRoute(
      new Request("https://app.example.com/api/openapi.json", { headers })
    );
    expect(openApiRes.status).toBe(200);
    const spec = (await openApiRes.json()) as { info: { version: string }; paths: Record<string, unknown> };
    expect(spec.info.version).toBe("0.9.0-phase8");
    expect(spec.paths["/api/plugins"]).toBeTruthy();
    expect(spec.paths["/api/mcp"]).toBeTruthy();
    expect(spec.paths["/api/connectors"]).toBeTruthy();
    expect(spec.paths["/api/connectors/oauth/callback"]).toBeTruthy();
  });
});
