import { NextResponse } from "next/server";
import type { IntegrationScope } from "@/lib/core/integrations";
import { CustomPluginCreateSchema, PluginInstallSchema } from "@/lib/core/validation";
import { errorJsonResponse } from "@/lib/engine/api/validation";
import { ResearchError } from "@/lib/engine/errors";
import { SqlitePluginRepository } from "@/lib/engine/plugins/repository";
import {
  attachSessionCookie,
  authenticateRequest,
  enforceRateLimit,
  validateSameOrigin,
} from "@/lib/engine/security/access";
import { actorFromAccessContext, assertPermission } from "@/lib/engine/security/authz";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  let access;
  try {
    access = authenticateRequest(req);
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "capabilities:read");
    const url = new URL(req.url);
    const scope = url.searchParams.get("scope") as IntegrationScope | null;
    const projectId = url.searchParams.get("projectId") ?? undefined;
    const workspaceId = url.searchParams.get("workspaceId") ?? undefined;
    const search = url.searchParams.get("search") ?? undefined;
    const category = url.searchParams.get("category") ?? undefined;

    const repo = new SqlitePluginRepository();
    const res = NextResponse.json({
      catalog: repo.listCatalog({ search, category }),
      installed: repo.listInstalled(actor, {
        scope: scope ?? undefined,
        projectId,
        workspaceId,
        category,
      }),
    });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}

export async function POST(req: Request) {
  let access;
  try {
    if (!validateSameOrigin(req)) {
      throw new ResearchError("Cross-origin POST rejected", "unauthorized", { statusCode: 403 });
    }
    access = authenticateRequest(req);
    enforceRateLimit(req, "plugins_write");
    const actor = actorFromAccessContext(access);
    assertPermission(actor, "tools:invoke");

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      throw new ResearchError("Invalid JSON body", "invalid_request", { statusCode: 400 });
    }

    const repo = new SqlitePluginRepository();
    // Distinguish catalog install vs custom declarative HTTP builder
    if ("operations" in body) {
      const parsed = CustomPluginCreateSchema.safeParse(body);
      if (!parsed.success) {
        throw new ResearchError(parsed.error.issues[0]?.message || "Invalid custom plugin", "invalid_request", {
          statusCode: 400,
        });
      }
      const d = parsed.data;
      const slug = d.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 48);
      const installed = repo.installFromManifest(actor, {
        manifest: {
          manifestVersion: "resagent-plugin-v1",
          pluginId: `custom.${slug}.${Date.now().toString(36)}`,
          name: d.name,
          description: d.description,
          version: "1.0.0",
          author: { name: "Operator Custom Builder" },
          category: "custom",
          icon: "plug",
          requiredAppVersion: "0.7.0",
          scopeSupport: ["PERSONAL", "WORKSPACE", "PROJECT"],
          configSchema: [],
          authRequirements: {
            method: d.authMethod,
            headerName: d.authHeaderName,
          },
          requestedPermissions: ["tools:invoke"],
          resourceCapabilities: ["read"],
          networkDestinations: [d.baseUrl],
          baseUrl: d.baseUrl,
          sideEffectClassifications: d.operations.map((o) => o.riskClass),
          executionLimits: {
            timeoutMs: d.timeoutMs,
            maxResponseBytes: d.maxResponseBytes,
            maxCallsPerExecution: 8,
          },
          dependencies: [],
          compatibility: { minSchemaVersion: 9 },
          httpOperations: d.operations,
        },
        scope: d.scope,
        workspaceId: d.workspaceId,
        projectId: d.projectId,
        credential: d.credential,
        category: "CUSTOM_HTTP_CONNECTOR",
      });
      const res = NextResponse.json({ plugin: installed }, { status: 201 });
      attachSessionCookie(res, access);
      return res;
    }

    const parsed = PluginInstallSchema.safeParse(body);
    if (!parsed.success) {
      throw new ResearchError(parsed.error.issues[0]?.message || "Invalid plugin install request", "invalid_request", {
        statusCode: 400,
      });
    }
    const plugin = repo.installBuiltin(actor, parsed.data);
    const res = NextResponse.json({ plugin }, { status: 201 });
    attachSessionCookie(res, access);
    return res;
  } catch (err) {
    return errorJsonResponse(err, access);
  }
}
