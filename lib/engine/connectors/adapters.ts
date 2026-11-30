import type {
  ConnectorInstanceRecord,
  ConnectorProviderKey,
  ExternalResourceContent,
  ExternalResourceListResult,
  ExternalResourceRef,
} from "../../core/integrations";
import { ResearchError } from "../errors";
import { sha256Hex } from "../knowledge/chunker";
import { executeValidatedIntegrationFetch, validateIntegrationBaseUrlSync } from "../integrations/http";

export interface ConnectorAdapterExecutionContext {
  instance: ConnectorInstanceRecord;
  accessToken?: string;
  signal?: AbortSignal;
}

const MAX_TEXT_LIMIT = 400_000;

function trimContent(text: string): { textContent: string; truncated: boolean } {
  if (text.length <= MAX_TEXT_LIMIT) {
    return { textContent: text, truncated: false };
  }
  return { textContent: text.slice(0, MAX_TEXT_LIMIT), truncated: true };
}

function makeRef(
  instance: ConnectorInstanceRecord,
  partial: Omit<ExternalResourceRef, "connectorInstanceId" | "providerKey" | "retrievedAt" | "accessScope">
): ExternalResourceRef {
  return {
    connectorInstanceId: instance.id,
    providerKey: instance.providerKey,
    retrievedAt: new Date().toISOString(),
    accessScope: instance.scope,
    ...partial,
  };
}

async function fetchJsonOrThrow(
  url: string,
  opts: {
    method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
): Promise<Record<string, unknown>> {
  const res = await executeValidatedIntegrationFetch(url, {
    method: opts.method ?? "GET",
    headers: opts.headers,
    body: opts.body,
    signal: opts.signal,
  });
  if (res.status === 401) {
    throw new ResearchError("Connector authentication expired or invalid (401)", "provider_auth", {
      statusCode: 401,
    });
  }
  if (res.status === 403) {
    throw new ResearchError("Connector lacks required scope or access (403)", "unauthorized", {
      statusCode: 403,
    });
  }
  if (res.status === 404) {
    throw new ResearchError("External resource not found (404)", "invalid_request", { statusCode: 404 });
  }
  if (res.status < 200 || res.status >= 300) {
    throw new ResearchError(`Connector API returned HTTP ${res.status}`, "worker_failure", {
      statusCode: res.status >= 500 ? 502 : res.status,
    });
  }
  return JSON.parse(res.text) as Record<string, unknown>;
}

function authHeaders(token?: string, extra: Record<string, string> = {}): Record<string, string> {
  const h: Record<string, string> = { Accept: "application/json", ...extra };
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

export async function testConnectorAdapter(ctx: ConnectorAdapterExecutionContext): Promise<{
  ok: boolean;
  accountLabel?: string;
  externalAccountId?: string;
  detail: string;
}> {
  const { instance, accessToken, signal } = ctx;
  const key = instance.providerKey;

  if (key.startsWith("google_") || key === "gmail") {
    const url =
      key === "gmail"
        ? "https://gmail.googleapis.com/gmail/v1/users/me/profile"
        : key === "google_calendar"
          ? "https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=1"
          : "https://www.googleapis.com/drive/v3/about?fields=user";
    const json = await fetchJsonOrThrow(url, { headers: authHeaders(accessToken), signal });
    const user = json.user as { emailAddress?: string; displayName?: string } | undefined;
    return {
      ok: true,
      accountLabel: user?.emailAddress || (json.emailAddress as string) || instance.accountLabel,
      detail: `Verified Google API connectivity (${key})`,
    };
  }

  if (key.startsWith("microsoft_")) {
    const json = await fetchJsonOrThrow("https://graph.microsoft.com/v1.0/me", {
      headers: authHeaders(accessToken),
      signal,
    });
    return {
      ok: true,
      accountLabel: (json.mail as string) || (json.userPrincipalName as string) || instance.accountLabel,
      externalAccountId: json.id as string | undefined,
      detail: `Verified Microsoft Graph /me connectivity (${key})`,
    };
  }

  if (key === "notion") {
    const json = await fetchJsonOrThrow("https://api.notion.com/v1/users/me", {
      headers: authHeaders(accessToken, { "Notion-Version": "2022-06-28" }),
      signal,
    });
    return {
      ok: true,
      accountLabel: (json.name as string) || instance.accountLabel,
      externalAccountId: json.id as string | undefined,
      detail: "Verified Notion integration identity",
    };
  }

  if (key === "github") {
    const json = await fetchJsonOrThrow("https://api.github.com/user", {
      headers: authHeaders(accessToken, {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "ResAgent/0.7",
      }),
      signal,
    });
    return {
      ok: true,
      accountLabel: (json.login as string) || instance.accountLabel,
      externalAccountId: json.id ? String(json.id) : undefined,
      detail: `Verified GitHub account (${String(json.login ?? "authenticated")})`,
    };
  }

  if (key === "slack") {
    const json = await fetchJsonOrThrow("https://slack.com/api/auth.test", {
      method: "POST",
      headers: authHeaders(accessToken),
      signal,
    });
    if (json.ok === false) {
      throw new ResearchError(`Slack auth.test failed: ${String(json.error ?? "unknown")}`, "provider_auth", {
        statusCode: 401,
      });
    }
    return {
      ok: true,
      accountLabel: (json.team as string) || (json.user as string) || instance.accountLabel,
      externalAccountId: (json.user_id as string) || undefined,
      detail: `Verified Slack workspace (${String(json.team ?? "connected")})`,
    };
  }

  if (key === "openai_resources") {
    await fetchJsonOrThrow("https://api.openai.com/v1/files?limit=1", {
      headers: authHeaders(accessToken),
      signal,
    });
    return { ok: true, detail: "Verified OpenAI API /v1/files connectivity" };
  }

  if (!instance.baseUrl) {
    throw new ResearchError("Custom HTTP connector requires a baseUrl", "invalid_request", { statusCode: 400 });
  }
  const probePath = instance.allowedPaths?.[0] || "/";
  const base = validateIntegrationBaseUrlSync(instance.baseUrl);
  await executeValidatedIntegrationFetch(new URL(probePath, base).toString(), {
    headers: authHeaders(accessToken),
    signal,
  });
  return { ok: true, detail: `Verified custom HTTP endpoint (${base.hostname})` };
}

export async function listConnectorResourcesAdapter(
  ctx: ConnectorAdapterExecutionContext,
  params: { cursor?: string; folderId?: string; query?: string; limit?: number }
): Promise<ExternalResourceListResult> {
  const { instance, accessToken, signal } = ctx;
  const key = instance.providerKey;
  const limit = Math.min(Math.max(params.limit ?? 20, 1), 50);

  // Google Drive / Docs / Sheets / Slides via Drive v3 query
  if (
    key === "google_drive" ||
    key === "google_docs" ||
    key === "google_sheets" ||
    key === "google_slides"
  ) {
    const mimeFilter =
      key === "google_docs"
        ? "mimeType='application/vnd.google-apps.document'"
        : key === "google_sheets"
          ? "mimeType='application/vnd.google-apps.spreadsheet'"
          : key === "google_slides"
            ? "mimeType='application/vnd.google-apps.presentation'"
            : "trashed = false";
    const qParts = [mimeFilter];
    if (params.folderId) qParts.push(`'${params.folderId.replace(/'/g, "")}' in parents`);
    if (params.query?.trim()) {
      qParts.push(`fullText contains '${params.query.trim().replace(/'/g, "")}'`);
    }
    const url = new URL("https://www.googleapis.com/drive/v3/files");
    url.searchParams.set("pageSize", String(limit));
    url.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,modifiedTime,webViewLink,size,version,parents)");
    url.searchParams.set("q", qParts.join(" and "));
    if (params.cursor) url.searchParams.set("pageToken", params.cursor);

    const json = await fetchJsonOrThrow(url.toString(), { headers: authHeaders(accessToken), signal });
    const files = (json.files as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: files.map((f) => {
        const mime = String(f.mimeType ?? "");
        const resourceType =
          mime === "application/vnd.google-apps.folder"
            ? "folder"
            : mime.includes("document")
              ? "document"
              : mime.includes("spreadsheet")
                ? "spreadsheet"
                : mime.includes("presentation")
                  ? "presentation"
                  : "file";
        return makeRef(instance, {
          externalResourceId: String(f.id),
          resourceType,
          title: String(f.name ?? f.id),
          url: typeof f.webViewLink === "string" ? f.webViewLink : undefined,
          mimeType: mime || undefined,
          revision: f.version ? String(f.version) : (f.modifiedTime as string | undefined),
          modifiedAt: typeof f.modifiedTime === "string" ? f.modifiedTime : undefined,
          isFolder: resourceType === "folder",
          sizeBytes: f.size ? Number(f.size) : undefined,
        });
      }),
      nextCursor: typeof json.nextPageToken === "string" ? json.nextPageToken : null,
    };
  }

  if (key === "gmail") {
    const url = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
    url.searchParams.set("maxResults", String(limit));
    if (params.query?.trim()) url.searchParams.set("q", params.query.trim());
    if (params.cursor) url.searchParams.set("pageToken", params.cursor);
    const json = await fetchJsonOrThrow(url.toString(), { headers: authHeaders(accessToken), signal });
    const msgs = (json.messages as Array<{ id: string; threadId?: string }> | undefined) ?? [];
    return {
      items: msgs.map((m) =>
        makeRef(instance, {
          externalResourceId: m.id,
          resourceType: "email",
          title: `Gmail Message ${m.id}`,
          mimeType: "message/rfc822",
          metadata: m.threadId ? { threadId: m.threadId } : undefined,
        })
      ),
      nextCursor: typeof json.nextPageToken === "string" ? json.nextPageToken : null,
    };
  }

  if (key === "google_calendar") {
    const url = new URL("https://www.googleapis.com/calendar/v3/calendars/primary/events");
    url.searchParams.set("maxResults", String(limit));
    url.searchParams.set("singleEvents", "true");
    if (params.query?.trim()) url.searchParams.set("q", params.query.trim());
    if (params.cursor) url.searchParams.set("pageToken", params.cursor);
    const json = await fetchJsonOrThrow(url.toString(), { headers: authHeaders(accessToken), signal });
    const events = (json.items as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: events.map((ev) =>
        makeRef(instance, {
          externalResourceId: String(ev.id),
          resourceType: "calendar_event",
          title: String(ev.summary ?? "Untitled event"),
          url: typeof ev.htmlLink === "string" ? ev.htmlLink : undefined,
          revision: typeof ev.etag === "string" ? ev.etag : undefined,
          modifiedAt: typeof ev.updated === "string" ? ev.updated : undefined,
        })
      ),
      nextCursor: typeof json.nextPageToken === "string" ? json.nextPageToken : null,
    };
  }

  // Microsoft 365 Graph family
  if (
    key === "microsoft_onedrive" ||
    key === "microsoft_word" ||
    key === "microsoft_excel"
  ) {
    const endpoint = params.query?.trim()
      ? `https://graph.microsoft.com/v1.0/me/drive/root/search(q='${encodeURIComponent(params.query.trim())}')?$top=${limit}`
      : params.folderId
        ? `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(params.folderId)}/children?$top=${limit}`
        : `https://graph.microsoft.com/v1.0/me/drive/root/children?$top=${limit}`;
    const target = params.cursor ? params.cursor : endpoint;
    const json = await fetchJsonOrThrow(target, { headers: authHeaders(accessToken), signal });
    const items = (json.value as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: items.map((item) => {
        const isFolder = Boolean(item.folder);
        const name = String(item.name ?? item.id);
        return makeRef(instance, {
          externalResourceId: String(item.id),
          resourceType: isFolder ? "folder" : name.endsWith(".xlsx") ? "spreadsheet" : name.endsWith(".docx") ? "document" : "file",
          title: name,
          url: typeof item.webUrl === "string" ? item.webUrl : undefined,
          revision: typeof item.eTag === "string" ? item.eTag : undefined,
          modifiedAt: typeof item.lastModifiedDateTime === "string" ? item.lastModifiedDateTime : undefined,
          isFolder,
          sizeBytes: typeof item.size === "number" ? item.size : undefined,
        });
      }),
      nextCursor: typeof json["@odata.nextLink"] === "string" ? json["@odata.nextLink"] : null,
    };
  }

  if (key === "microsoft_sharepoint") {
    const url = params.folderId
      ? `https://graph.microsoft.com/v1.0/sites/${encodeURIComponent(params.folderId)}/drive/root/children?$top=${limit}`
      : `https://graph.microsoft.com/v1.0/sites?search=${encodeURIComponent(params.query?.trim() || "*")}&$top=${limit}`;
    const json = await fetchJsonOrThrow(url, { headers: authHeaders(accessToken), signal });
    const items = (json.value as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: items.map((it) =>
        makeRef(instance, {
          externalResourceId: String(it.id),
          resourceType: params.folderId ? (it.folder ? "folder" : "file") : "folder",
          title: String(it.displayName ?? it.name ?? it.id),
          url: typeof it.webUrl === "string" ? it.webUrl : undefined,
          isFolder: !params.folderId || Boolean(it.folder),
        })
      ),
      nextCursor: typeof json["@odata.nextLink"] === "string" ? json["@odata.nextLink"] : null,
    };
  }

  if (key === "microsoft_outlook_mail") {
    const url = new URL("https://graph.microsoft.com/v1.0/me/messages");
    url.searchParams.set("$top", String(limit));
    url.searchParams.set("$select", "id,subject,receivedDateTime,webLink");
    if (params.query?.trim()) url.searchParams.set("$search", `"${params.query.trim()}"`);
    const json = await fetchJsonOrThrow(params.cursor || url.toString(), {
      headers: authHeaders(accessToken),
      signal,
    });
    const msgs = (json.value as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: msgs.map((m) =>
        makeRef(instance, {
          externalResourceId: String(m.id),
          resourceType: "email",
          title: String(m.subject ?? "(No subject)"),
          url: typeof m.webLink === "string" ? m.webLink : undefined,
          modifiedAt: typeof m.receivedDateTime === "string" ? m.receivedDateTime : undefined,
        })
      ),
      nextCursor: typeof json["@odata.nextLink"] === "string" ? json["@odata.nextLink"] : null,
    };
  }

  if (key === "microsoft_outlook_calendar") {
    const url = `https://graph.microsoft.com/v1.0/me/events?$top=${limit}&$select=id,subject,lastModifiedDateTime,webLink`;
    const json = await fetchJsonOrThrow(params.cursor || url, { headers: authHeaders(accessToken), signal });
    const events = (json.value as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: events.map((ev) =>
        makeRef(instance, {
          externalResourceId: String(ev.id),
          resourceType: "calendar_event",
          title: String(ev.subject ?? "Untitled event"),
          url: typeof ev.webLink === "string" ? ev.webLink : undefined,
          modifiedAt: typeof ev.lastModifiedDateTime === "string" ? ev.lastModifiedDateTime : undefined,
        })
      ),
      nextCursor: typeof json["@odata.nextLink"] === "string" ? json["@odata.nextLink"] : null,
    };
  }

  if (key === "microsoft_teams") {
    const url = params.folderId
      ? `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(params.folderId)}/channels`
      : "https://graph.microsoft.com/v1.0/me/joinedTeams";
    const json = await fetchJsonOrThrow(url, { headers: authHeaders(accessToken), signal });
    const items = (json.value as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: items.map((t) =>
        makeRef(instance, {
          externalResourceId: params.folderId ? `${params.folderId}:${String(t.id)}` : String(t.id),
          resourceType: params.folderId ? "channel" : "folder",
          title: String(t.displayName ?? t.id),
          isFolder: !params.folderId,
        })
      ),
      nextCursor: null,
    };
  }

  if (key === "notion") {
    const body = JSON.stringify({
      ...(params.query?.trim() ? { query: params.query.trim() } : {}),
      page_size: limit,
      ...(params.cursor ? { start_cursor: params.cursor } : {}),
    });
    const json = await fetchJsonOrThrow("https://api.notion.com/v1/search", {
      method: "POST",
      headers: authHeaders(accessToken, {
        "Content-Type": "application/json",
        "Notion-Version": "2022-06-28",
      }),
      body,
      signal,
    });
    const results = (json.results as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: results.map((r) => {
        const objType = r.object === "database" || r.object === "data_source" ? "database" : "page";
        return makeRef(instance, {
          externalResourceId: String(r.id),
          resourceType: objType,
          title: extractNotionTitle(r) || `Notion ${objType} ${String(r.id).slice(0, 8)}`,
          url: typeof r.url === "string" ? r.url : undefined,
          modifiedAt: typeof r.last_edited_time === "string" ? r.last_edited_time : undefined,
          revision: typeof r.last_edited_time === "string" ? r.last_edited_time : undefined,
        });
      }),
      nextCursor: typeof json.next_cursor === "string" ? json.next_cursor : null,
    };
  }

  if (key === "github") {
    const hdrs = authHeaders(accessToken, {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ResAgent/0.7",
    });
    if (params.folderId && params.folderId.includes("/")) {
      const [owner, repo, ...rest] = params.folderId.split("/");
      const subPath = rest.join("/");
      const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${subPath}`;
      const res = await executeValidatedIntegrationFetch(url, { headers: hdrs, signal });
      const items = JSON.parse(res.text) as Array<Record<string, unknown>>;
      return {
        items: (Array.isArray(items) ? items : [items]).slice(0, limit).map((f) =>
          makeRef(instance, {
            externalResourceId: `${owner}/${repo}/${String(f.path ?? f.name)}`,
            resourceType: f.type === "dir" ? "folder" : "file",
            title: String(f.path ?? f.name),
            url: typeof f.html_url === "string" ? f.html_url : undefined,
            revision: typeof f.sha === "string" ? f.sha : undefined,
            isFolder: f.type === "dir",
            sizeBytes: typeof f.size === "number" ? f.size : undefined,
          })
        ),
        nextCursor: null,
      };
    }

    const page = params.cursor ? Number(params.cursor) : 1;
    const url = params.query?.trim()
      ? `https://api.github.com/search/repositories?q=${encodeURIComponent(params.query.trim())}&per_page=${limit}&page=${page}`
      : `https://api.github.com/user/repos?per_page=${limit}&page=${page}&sort=updated`;
    const res = await executeValidatedIntegrationFetch(url, { headers: hdrs, signal });
    const parsed = JSON.parse(res.text) as Record<string, unknown> | Array<Record<string, unknown>>;
    const repos = Array.isArray(parsed)
      ? parsed
      : ((parsed.items as Array<Record<string, unknown>>) ?? []);
    return {
      items: repos.map((repo) =>
        makeRef(instance, {
          externalResourceId: String(repo.full_name ?? repo.name),
          resourceType: "repository",
          title: String(repo.full_name ?? repo.name),
          url: typeof repo.html_url === "string" ? repo.html_url : undefined,
          modifiedAt: typeof repo.updated_at === "string" ? repo.updated_at : undefined,
          isFolder: true,
        })
      ),
      nextCursor: repos.length >= limit ? String(page + 1) : null,
    };
  }

  if (key === "slack") {
    const url = new URL("https://slack.com/api/conversations.list");
    url.searchParams.set("types", "public_channel");
    url.searchParams.set("limit", String(limit));
    if (params.cursor) url.searchParams.set("cursor", params.cursor);
    const json = await fetchJsonOrThrow(url.toString(), { headers: authHeaders(accessToken), signal });
    if (json.ok === false) {
      throw new ResearchError(`Slack API error: ${String(json.error ?? "unknown")}`, "worker_failure", {
        statusCode: 502,
      });
    }
    const channels = (json.channels as Array<Record<string, unknown>> | undefined) ?? [];
    const nextCursor = (json.response_metadata as { next_cursor?: string } | undefined)?.next_cursor || null;
    return {
      items: channels.map((ch) =>
        makeRef(instance, {
          externalResourceId: String(ch.id),
          resourceType: "channel",
          title: `#${String(ch.name ?? ch.id)}`,
        })
      ),
      nextCursor: nextCursor || null,
    };
  }

  if (key === "openai_resources") {
    const [filesRes, vsRes] = await Promise.all([
      fetchJsonOrThrow(`https://api.openai.com/v1/files?limit=${limit}`, {
        headers: authHeaders(accessToken),
        signal,
      }),
      fetchJsonOrThrow(`https://api.openai.com/v1/vector_stores?limit=${Math.min(limit, 20)}`, {
        headers: authHeaders(accessToken),
        signal,
      }).catch(() => ({ data: [] })),
    ]);
    const files = (filesRes.data as Array<Record<string, unknown>> | undefined) ?? [];
    const stores = (vsRes.data as Array<Record<string, unknown>> | undefined) ?? [];
    return {
      items: [
        ...files.map((f) =>
          makeRef(instance, {
            externalResourceId: `file:${String(f.id)}`,
            resourceType: "api_file",
            title: String(f.filename ?? f.id),
            sizeBytes: typeof f.bytes === "number" ? f.bytes : undefined,
          })
        ),
        ...stores.map((v) =>
          makeRef(instance, {
            externalResourceId: `vector_store:${String(v.id)}`,
            resourceType: "vector_store",
            title: String(v.name ?? v.id),
          })
        ),
      ],
      nextCursor: null,
    };
  }

  // Custom HTTP Connector
  if (!instance.baseUrl) {
    return { items: [], nextCursor: null };
  }
  const base = validateIntegrationBaseUrlSync(instance.baseUrl);
  const paths = instance.allowedPaths && instance.allowedPaths.length > 0 ? instance.allowedPaths : ["/"];
  return {
    items: paths.map((p) =>
      makeRef(instance, {
        externalResourceId: p,
        resourceType: "file",
        title: `${instance.name} (${p})`,
        url: new URL(p, base).toString(),
      })
    ),
    nextCursor: null,
  };
}

function extractNotionTitle(obj: Record<string, unknown>): string {
  const titleArr = obj.title as Array<{ plain_text?: string }> | undefined;
  if (Array.isArray(titleArr) && titleArr.length > 0) {
    return titleArr.map((t) => t.plain_text ?? "").join("").trim();
  }
  const props = obj.properties as Record<string, { type?: string; title?: Array<{ plain_text?: string }> }> | undefined;
  if (props) {
    for (const val of Object.values(props)) {
      if (val?.type === "title" && Array.isArray(val.title)) {
        const joined = val.title.map((t) => t.plain_text ?? "").join("").trim();
        if (joined) return joined;
      }
    }
  }
  return "";
}

export async function readConnectorResourceAdapter(
  ctx: ConnectorAdapterExecutionContext,
  externalResourceId: string
): Promise<ExternalResourceContent> {
  const { instance, accessToken, signal } = ctx;
  const key: ConnectorProviderKey = instance.providerKey;

  if (key === "google_drive") {
    const meta = await fetchJsonOrThrow(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(externalResourceId)}?fields=id,name,mimeType,modifiedTime,webViewLink,version`,
      { headers: authHeaders(accessToken), signal }
    );
    const mime = String(meta.mimeType ?? "text/plain");
    const fetchUrl = mime.startsWith("application/vnd.google-apps.")
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(externalResourceId)}/export?mimeType=text/plain`
      : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(externalResourceId)}?alt=media`;
    const fileRes = await executeValidatedIntegrationFetch(fetchUrl, {
      headers: authHeaders(accessToken),
      signal,
    });
    const trimmed = trimContent(fileRes.text);
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: "file",
        title: String(meta.name ?? externalResourceId),
        url: typeof meta.webViewLink === "string" ? meta.webViewLink : undefined,
        mimeType: mime,
        revision: meta.version ? String(meta.version) : (meta.modifiedTime as string | undefined),
        modifiedAt: typeof meta.modifiedTime === "string" ? meta.modifiedTime : undefined,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "google_docs") {
    const doc = await fetchJsonOrThrow(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(externalResourceId)}`,
      { headers: authHeaders(accessToken), signal }
    );
    const contentArr = ((doc.body as { content?: Array<Record<string, unknown>> })?.content ?? []);
    const lines: string[] = [];
    for (const block of contentArr) {
      const para = block.paragraph as { elements?: Array<{ textRun?: { content?: string } }> } | undefined;
      if (para?.elements) {
        lines.push(para.elements.map((e) => e.textRun?.content ?? "").join(""));
      }
    }
    const trimmed = trimContent(lines.join("\n"));
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: "document",
        title: String(doc.title ?? externalResourceId),
        revision: typeof doc.revisionId === "string" ? doc.revisionId : undefined,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "google_sheets") {
    const meta = await fetchJsonOrThrow(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(externalResourceId)}?fields=properties.title,sheets.properties.title`,
      { headers: authHeaders(accessToken), signal }
    );
    const firstSheet =
      ((meta.sheets as Array<{ properties?: { title?: string } }> | undefined)?.[0]?.properties?.title) ??
      "Sheet1";
    const valuesJson = await fetchJsonOrThrow(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(externalResourceId)}/values/${encodeURIComponent(`${firstSheet}!A1:Z200`)}`,
      { headers: authHeaders(accessToken), signal }
    );
    const rows = (valuesJson.values as unknown[][] | undefined) ?? [];
    const csvText = rows.map((r) => r.map((c) => String(c ?? "")).join("\t")).join("\n");
    const trimmed = trimContent(csvText);
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: "spreadsheet",
        title: String((meta.properties as { title?: string })?.title ?? externalResourceId),
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "google_slides") {
    const pres = await fetchJsonOrThrow(
      `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(externalResourceId)}`,
      { headers: authHeaders(accessToken), signal }
    );
    const slides = (pres.slides as Array<{ pageElements?: Array<Record<string, unknown>> }> | undefined) ?? [];
    const textParts: string[] = [];
    slides.forEach((s, idx) => {
      textParts.push(`## Slide ${idx + 1}`);
      for (const el of s.pageElements ?? []) {
        const textElements =
          ((el.shape as { text?: { textElements?: Array<{ textRun?: { content?: string } }> } })?.text
            ?.textElements ?? []);
        const line = textElements.map((te) => te.textRun?.content ?? "").join("").trim();
        if (line) textParts.push(line);
      }
    });
    const trimmed = trimContent(textParts.join("\n"));
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: "presentation",
        title: String(pres.title ?? externalResourceId),
        revision: typeof pres.revisionId === "string" ? pres.revisionId : undefined,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "gmail") {
    const msg = await fetchJsonOrThrow(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(externalResourceId)}?format=full`,
      { headers: authHeaders(accessToken), signal }
    );
    const snippet = String(msg.snippet ?? "");
    const headers = ((msg.payload as { headers?: Array<{ name: string; value: string }> })?.headers ?? []);
    const subject = headers.find((h) => h.name.toLowerCase() === "subject")?.value ?? `Message ${externalResourceId}`;
    const trimmed = trimContent(`Subject: ${subject}\n\n${snippet}`);
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: "email",
        title: subject,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "notion") {
    const hdrs = authHeaders(accessToken, { "Notion-Version": "2022-06-28" });
    const page = await fetchJsonOrThrow(
      `https://api.notion.com/v1/pages/${encodeURIComponent(externalResourceId)}`,
      { headers: hdrs, signal }
    );
    const blocks = await fetchJsonOrThrow(
      `https://api.notion.com/v1/blocks/${encodeURIComponent(externalResourceId)}/children?page_size=100`,
      { headers: hdrs, signal }
    );
    const title = extractNotionTitle(page) || `Notion Page ${externalResourceId}`;
    const blockLines = ((blocks.results as Array<Record<string, unknown>> | undefined) ?? []).map((b) => {
      const bType = String(b.type ?? "");
      const body = b[bType] as { rich_text?: Array<{ plain_text?: string }> } | undefined;
      return (body?.rich_text ?? []).map((rt) => rt.plain_text ?? "").join("");
    });
    const trimmed = trimContent(`# ${title}\n\n${blockLines.filter(Boolean).join("\n")}`);
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: "page",
        title,
        url: typeof page.url === "string" ? page.url : undefined,
        revision: typeof page.last_edited_time === "string" ? page.last_edited_time : undefined,
        modifiedAt: typeof page.last_edited_time === "string" ? page.last_edited_time : undefined,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "github") {
    const hdrs = authHeaders(accessToken, {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ResAgent/0.7",
    });
    const parts = externalResourceId.split("/");
    const owner = parts[0];
    const repo = parts[1];
    const filePath = parts.slice(2).join("/");
    const url = filePath
      ? `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}`
      : `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`;
    const json = await fetchJsonOrThrow(url, { headers: hdrs, signal });
    const rawContent =
      typeof json.content === "string" && json.encoding === "base64"
        ? Buffer.from(json.content, "base64").toString("utf8")
        : JSON.stringify(json, null, 2);
    const trimmed = trimContent(rawContent);
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: filePath ? "file" : "repository",
        title: String(json.path ?? json.name ?? externalResourceId),
        url: typeof json.html_url === "string" ? json.html_url : undefined,
        revision: typeof json.sha === "string" ? json.sha : undefined,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "slack") {
    const json = await fetchJsonOrThrow(
      `https://slack.com/api/conversations.history?channel=${encodeURIComponent(externalResourceId)}&limit=50`,
      { headers: authHeaders(accessToken), signal }
    );
    const msgs = (json.messages as Array<{ ts?: string; user?: string; text?: string }> | undefined) ?? [];
    const formatted = msgs.map((m) => `[${m.ts ?? ""}] ${m.user ?? "user"}: ${m.text ?? ""}`).join("\n");
    const trimmed = trimContent(formatted);
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: "channel",
        title: `Slack #${externalResourceId}`,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  if (key === "openai_resources") {
    if (externalResourceId.startsWith("vector_store:")) {
      const id = externalResourceId.slice("vector_store:".length);
      const vs = await fetchJsonOrThrow(`https://api.openai.com/v1/vector_stores/${encodeURIComponent(id)}`, {
        headers: authHeaders(accessToken),
        signal,
      });
      const trimmed = trimContent(JSON.stringify(vs, null, 2));
      return {
        resource: makeRef(instance, {
          externalResourceId,
          resourceType: "vector_store",
          title: String(vs.name ?? id),
        }),
        textContent: trimmed.textContent,
        contentHash: sha256Hex(trimmed.textContent),
        truncated: trimmed.truncated,
      };
    }
    const id = externalResourceId.replace(/^file:/, "");
    const res = await executeValidatedIntegrationFetch(
      `https://api.openai.com/v1/files/${encodeURIComponent(id)}/content`,
      { headers: authHeaders(accessToken), signal }
    );
    const trimmed = trimContent(res.text);
    return {
      resource: makeRef(instance, { externalResourceId, resourceType: "api_file", title: id }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  // Microsoft Graph content fallback & Custom HTTP
  if (key.startsWith("microsoft_")) {
    const endpoint =
      key === "microsoft_outlook_mail"
        ? `https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(externalResourceId)}`
        : key === "microsoft_teams" && externalResourceId.includes(":")
          ? `https://graph.microsoft.com/v1.0/teams/${encodeURIComponent(externalResourceId.split(":")[0])}/channels/${encodeURIComponent(externalResourceId.split(":")[1])}/messages`
          : `https://graph.microsoft.com/v1.0/me/drive/items/${encodeURIComponent(externalResourceId)}/content`;
    const res = await executeValidatedIntegrationFetch(endpoint, {
      headers: authHeaders(accessToken),
      signal,
    });
    const trimmed = trimContent(res.text);
    return {
      resource: makeRef(instance, {
        externalResourceId,
        resourceType: key === "microsoft_outlook_mail" ? "email" : "file",
        title: externalResourceId,
      }),
      textContent: trimmed.textContent,
      contentHash: sha256Hex(trimmed.textContent),
      truncated: trimmed.truncated,
    };
  }

  // Custom HTTP
  if (!instance.baseUrl) {
    throw new ResearchError("Custom HTTP connector lacks baseUrl", "invalid_request", { statusCode: 400 });
  }
  const base = validateIntegrationBaseUrlSync(instance.baseUrl);
  const allowedPaths = instance.allowedPaths ?? ["/"];
  if (!allowedPaths.includes(externalResourceId)) {
    throw new ResearchError("Requested custom path is not in allowedPaths allowlist", "unauthorized", {
      statusCode: 403,
    });
  }
  const res = await executeValidatedIntegrationFetch(new URL(externalResourceId, base).toString(), {
    headers: authHeaders(accessToken),
    signal,
  });
  const trimmed = trimContent(res.text);
  return {
    resource: makeRef(instance, {
      externalResourceId,
      resourceType: "file",
      title: `${instance.name}: ${externalResourceId}`,
      url: new URL(externalResourceId, base).toString(),
    }),
    textContent: trimmed.textContent,
    contentHash: sha256Hex(trimmed.textContent),
    truncated: trimmed.truncated,
  };
}
