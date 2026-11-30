import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { SqliteResearchRepository, setResearchRepositoryForTest } from "@/lib/engine/run/store";
import { LATEST_SCHEMA_VERSION } from "@/lib/engine/run/migrations";
import {
  GET as getConversations,
  POST as postConversations,
} from "@/app/api/conversations/route";
import {
  GET as getConversationDetail,
  PATCH as patchConversation,
  DELETE as deleteConversation,
} from "@/app/api/conversations/[id]/route";
import {
  GET as getConversationMessages,
  POST as postConversationMessages,
} from "@/app/api/conversations/[id]/messages/route";
import { POST as importLegacyConversations } from "@/app/api/conversations/import/route";
import { GET as getSettings, PUT as putSettings } from "@/app/api/settings/route";
import { GET as getCapabilities } from "@/app/api/capabilities/route";
import { GET as getOpenApi } from "@/app/api/openapi.json/route";
import { resetRateLimitBucketsForTest } from "@/lib/engine/security/access";
import { getApplicationEventBus } from "@/lib/engine/events/bus";
import { getJobHandlerRegistry } from "@/lib/engine/jobs/contracts";
import { actorFromAccessContext, authenticateActor } from "@/lib/engine/security/authz";

describe("Phase 1: Engineering Foundation (Migrations, Conversations, AuthZ, Settings, Capabilities)", () => {
  let tmpDir: string;
  let repo: SqliteResearchRepository;
  const envBackup: Record<string, string | undefined> = {};

  const operatorHeaders = {
    host: "app.example.com",
    authorization: "Bearer phase1-operator-secret-abc123",
  };
  const otherSecretHeaders = {
    host: "app.example.com",
    authorization: "Bearer phase1-other-secret-xyz789",
  };

  beforeEach(() => {
    resetRateLimitBucketsForTest();
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "resagent-phase1-"));
    const dbPath = path.join(tmpDir, "phase1.db");
    repo = new SqliteResearchRepository(dbPath);
    setResearchRepositoryForTest(repo);

    for (const k of ["NODE_ENV", "RESEARCH_ACCESS_SECRET", "RESEARCH_DEV_ALLOW_UNAUTHENTICATED"]) {
      envBackup[k] = process.env[k];
    }
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.RESEARCH_ACCESS_SECRET = "phase1-operator-secret-abc123";
    process.env.RESEARCH_DEV_ALLOW_UNAUTHENTICATED = "false";
  });

  afterEach(() => {
    setResearchRepositoryForTest(null);
    repo.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    for (const [k, v] of Object.entries(envBackup)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  });

  it("applies v3+ schema migrations cleanly on a temporary SQLite database", () => {
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(3);
    expect(repo.getSchemaVersion()).toBe(LATEST_SCHEMA_VERSION);
    const db = repo.getDatabaseHandle();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => String(r.name));
    expect(tables).toContain("conversations");
    expect(tables).toContain("conversation_messages");
    expect(tables).toContain("operator_settings");

    const runCols = db
      .prepare("PRAGMA table_info(research_runs)")
      .all()
      .map((c) => String(c.name));
    expect(runCols).toContain("conversation_id");
  });

  it("supports conversation CRUD, sequential idempotent messages, pagination, legacy import, and ownership isolation", async () => {
    // Create conversation 1 and 2
    const c1Res = await postConversations(
      new Request("https://app.example.com/api/conversations", {
        method: "POST",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({ title: "HTTP Caching Thread", workflowMode: "chat" }),
      })
    );
    expect(c1Res.status).toBe(201);
    const c1Json = (await c1Res.json()) as { conversation: { id: string; title: string } };
    const convId = c1Json.conversation.id;

    // Append message idempotently with client ID
    const m1Res = await postConversationMessages(
      new Request(`https://app.example.com/api/conversations/${convId}/messages`, {
        method: "POST",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          id: "msg_stable_1",
          role: "user",
          content: "Explain Cache-Control",
          status: "COMPLETED",
        }),
      }),
      { params: Promise.resolve({ id: convId }) }
    );
    expect(m1Res.status).toBe(201);
    const m1DupRes = await postConversationMessages(
      new Request(`https://app.example.com/api/conversations/${convId}/messages`, {
        method: "POST",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          id: "msg_stable_1",
          role: "user",
          content: "Explain Cache-Control",
          status: "COMPLETED",
        }),
      }),
      { params: Promise.resolve({ id: convId }) }
    );
    expect(m1DupRes.status).toBe(201);

    const listMsgRes = await getConversationMessages(
      new Request(`https://app.example.com/api/conversations/${convId}/messages`, {
        headers: operatorHeaders,
      }),
      { params: Promise.resolve({ id: convId }) }
    );
    const listMsgJson = (await listMsgRes.json()) as { messages: Array<{ seq: number }> };
    expect(listMsgJson.messages).toHaveLength(1);
    expect(listMsgJson.messages[0].seq).toBe(1);

    // Rename & archive check
    const patchRes = await patchConversation(
      new Request(`https://app.example.com/api/conversations/${convId}`, {
        method: "PATCH",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({ title: "Renamed Caching Thread" }),
      }),
      { params: Promise.resolve({ id: convId }) }
    );
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { conversation: { title: string } }).conversation.title).toBe(
      "Renamed Caching Thread"
    );

    // Ownership isolation check: different authenticated actor is rejected (403)
    const { actorFromAccessContext } = await import("@/lib/engine/security/authz");
    const { getConversationRepository } = await import("@/lib/engine/conversations/repository");
    const foreignActor = actorFromAccessContext({
      sessionId: "op_foreign_actor_999",
      authenticated: true,
      isLocalDevMode: false,
    });
    expect(() => getConversationRepository().getConversation(foreignActor, convId)).toThrow(
      /Access denied/i
    );
    const badBearerRes = await getConversationDetail(
      new Request(`https://app.example.com/api/conversations/${convId}`, {
        headers: otherSecretHeaders,
      }),
      { params: Promise.resolve({ id: convId }) }
    );
    expect(badBearerRes.status).toBe(401);

    // Legacy import idempotency
    const imp1 = await importLegacyConversations(
      new Request("https://app.example.com/api/conversations/import", {
        method: "POST",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          items: [
            {
              legacyId: "leg_1",
              query: "Legacy Question",
              workflowMode: "chat",
              searchMode: "pro",
              model: "auto",
              assistantOverview: "Legacy Answer",
            },
          ],
        }),
      })
    );
    expect(imp1.status).toBe(200);
    expect(((await imp1.json()) as { imported: number }).imported).toBe(1);

    const imp2 = await importLegacyConversations(
      new Request("https://app.example.com/api/conversations/import", {
        method: "POST",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          items: [
            {
              legacyId: "leg_1",
              query: "Legacy Question",
              workflowMode: "chat",
              searchMode: "pro",
              model: "auto",
            },
          ],
        }),
      })
    );
    expect(((await imp2.json()) as { skipped: number }).skipped).toBe(1);

    // Pagination over conversations
    const page1Res = await getConversations(
      new Request("https://app.example.com/api/conversations?limit=1", {
        headers: operatorHeaders,
      })
    );
    const page1 = (await page1Res.json()) as {
      conversations: Array<{ id: string }>;
      nextCursor: string | null;
    };
    expect(page1.conversations).toHaveLength(1);
    expect(page1.nextCursor).toBeTruthy();

    // Delete conversation
    const delRes = await deleteConversation(
      new Request(`https://app.example.com/api/conversations/${convId}`, {
        method: "DELETE",
        headers: operatorHeaders,
      }),
      { params: Promise.resolve({ id: convId }) }
    );
    expect(delRes.status).toBe(200);
  });

  it("persists operator settings safely, enforces capability registry, and validates shared event/job/OpenAPI contracts", async () => {
    const putRes = await putSettings(
      new Request("https://app.example.com/api/settings", {
        method: "PUT",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          defaultModel: "openrouter/free",
          defaultWorkflowMode: "planning",
          accessibility: { reduceMotion: true },
        }),
      })
    );
    expect(putRes.status).toBe(200);

    const getRes = await getSettings(
      new Request("https://app.example.com/api/settings", { headers: operatorHeaders })
    );
    expect(getRes.status).toBe(200);
    const settingsPayload = (await getRes.json()) as {
      settings: { defaultModel: string; defaultWorkflowMode: string; accessibility: { reduceMotion: boolean } };
      providerMetadata: { allowPaidModelFallback: boolean };
    };
    expect(settingsPayload.settings.defaultModel).toBe("openrouter/free");
    expect(settingsPayload.settings.defaultWorkflowMode).toBe("planning");
    expect(settingsPayload.settings.accessibility.reduceMotion).toBe(true);
    expect(settingsPayload.providerMetadata.allowPaidModelFallback).toBe(false);
    expect(JSON.stringify(settingsPayload)).not.toContain("phase1-operator-secret");

    // Reject unknown fields (e.g. client trying to override paid fallback)
    const badSettingsRes = await putSettings(
      new Request("https://app.example.com/api/settings", {
        method: "PUT",
        headers: { ...operatorHeaders, "content-type": "application/json" },
        body: JSON.stringify({ allowPaidModelFallback: true }),
      })
    );
    expect(badSettingsRes.status).toBe(400);

    // Capabilities & OpenAPI
    const capRes = await getCapabilities(
      new Request("https://app.example.com/api/capabilities", { headers: operatorHeaders })
    );
    expect(capRes.status).toBe(200);
    const capJson = (await capRes.json()) as {
      capabilities: Record<string, { status: string }>;
    };
    expect(capJson.capabilities.conversations.status).toBe("AVAILABLE");
    expect(capJson.capabilities.projects.status).toBe("AVAILABLE");
    expect(capJson.capabilities.knowledge_bases.status).toBe("AVAILABLE");
    expect(capJson.capabilities.agents.status).toBe("AVAILABLE");
    expect(capJson.capabilities.plugins.status).toBe("AVAILABLE");
    expect(capJson.capabilities.automations.status).toBe("AVAILABLE");

    const openApiRes = await getOpenApi(
      new Request("https://app.example.com/api/openapi.json", { headers: operatorHeaders })
    );
    expect(openApiRes.status).toBe(200);
    const spec = (await openApiRes.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/api/conversations"]).toBeDefined();
    expect(spec.paths["/api/settings"]).toBeDefined();

    // Shared EventBus + JobHandlerRegistry smoke check
    const bus = getApplicationEventBus();
    const seen: string[] = [];
    const unsub = bus.subscribe("res_job_1", (ev) => seen.push(ev.eventType));
    const registry = getJobHandlerRegistry();
    registry.register({
      jobType: "phase1.noop",
      async execute(_job, ctx) {
        ctx.reportProgress(100, "done");
        return { ok: true };
      },
    });
    const { actor } = authenticateActor(
      new Request("https://app.example.com/api/settings", { headers: operatorHeaders })
    );
    expect(actorFromAccessContext({ sessionId: actor.sessionId, authenticated: true, isLocalDevMode: false }).ownerScope).toBe(
      actor.ownerScope
    );
    const out = await registry.run(
      {
        jobId: "job_1",
        jobType: "phase1.noop",
        resourceId: "res_job_1",
        actor,
        payload: {},
        limits: { timeoutMs: 1000, maxRetries: 0 },
      },
      new AbortController().signal,
      "corr_1"
    );
    unsub();
    expect(out).toEqual({ ok: true });
    expect(seen).toContain("job.progress");
  });
});
