import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor } from "../../core/contracts";
import type {
  ConnectorSyncItemRecord,
  ConnectorSyncJobRecord,
} from "../../core/integrations";
import { ResearchError } from "../errors";
import { getApplicationEventBus } from "../events/bus";
import { getJobHandlerRegistry } from "../jobs/contracts";
import { getIntegrationDbHandle } from "../integrations/credentials";
import { ingestDocumentToKnowledgeBase } from "../knowledge/ingestion";
import { SqliteKnowledgeRepository } from "../knowledge/repository";
import { SqliteConnectorRepository } from "./repository";

interface SyncJobRow {
  id: string;
  owner_scope: string;
  owner_actor_id: string;
  connector_instance_id: string;
  kb_id: string;
  project_id: string | null;
  mode: ConnectorSyncJobRecord["mode"];
  status: ConnectorSyncJobRecord["status"];
  cursor_before: string | null;
  cursor_after: string | null;
  items_processed: number;
  items_indexed: number;
  items_unchanged: number;
  items_deleted: number;
  items_errored: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

function rowToSyncJob(row: SyncJobRow): ConnectorSyncJobRecord {
  return {
    id: row.id,
    ownerScope: row.owner_scope,
    ownerActorId: row.owner_actor_id,
    connectorInstanceId: row.connector_instance_id,
    kbId: row.kb_id,
    ...(row.project_id ? { projectId: row.project_id } : {}),
    mode: row.mode,
    status: row.status,
    ...(row.cursor_before ? { cursorBefore: row.cursor_before } : {}),
    ...(row.cursor_after ? { cursorAfter: row.cursor_after } : {}),
    itemsProcessed: row.items_processed,
    itemsIndexed: row.items_indexed,
    itemsUnchanged: row.items_unchanged,
    itemsDeleted: row.items_deleted,
    itemsErrored: row.items_errored,
    ...(row.error_message ? { errorMessage: row.error_message } : {}),
    ...(row.started_at ? { startedAt: row.started_at } : {}),
    ...(row.completed_at ? { completedAt: row.completed_at } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

let syncJobRegistered = false;
export function ensureConnectorSyncJobRegistered(): void {
  if (syncJobRegistered) return;
  syncJobRegistered = true;
  getJobHandlerRegistry().register({
    jobType: "connector_sync",
    async execute(job, ctx) {
      const payload = job.payload as {
        connectorInstanceId: string;
        kbId: string;
        mode: ConnectorSyncJobRecord["mode"];
        resourceIds?: string[];
        folderId?: string;
        allowPaidEmbedding?: boolean;
      };
      return runConnectorSync(job.actor, {
        ...payload,
        signal: ctx.signal,
      });
    },
  });
}

export function listConnectorSyncJobs(
  actor: AuthenticatedActor,
  connectorInstanceId: string,
  db?: DatabaseSync
): ConnectorSyncJobRecord[] {
  const connDb = getIntegrationDbHandle(db);
  const rows = connDb
    .prepare(
      `SELECT * FROM connector_sync_jobs
       WHERE owner_scope = ? AND connector_instance_id = ?
       ORDER BY created_at DESC LIMIT 25`
    )
    .all(actor.ownerScope, connectorInstanceId) as unknown as SyncJobRow[];
  return rows.map(rowToSyncJob);
}

export async function runConnectorSync(
  actor: AuthenticatedActor,
  params: {
    connectorInstanceId: string;
    kbId: string;
    mode: ConnectorSyncJobRecord["mode"];
    resourceIds?: string[];
    folderId?: string;
    allowPaidEmbedding?: boolean;
    signal?: AbortSignal;
    db?: DatabaseSync;
  }
): Promise<{ job: ConnectorSyncJobRecord; items: ConnectorSyncItemRecord[] }> {
  const db = getIntegrationDbHandle(params.db);
  const connRepo = new SqliteConnectorRepository(db);
  const kbRepo = new SqliteKnowledgeRepository(db);

  const kb = kbRepo.getKnowledgeBase(actor, params.kbId);
  if (!kb) {
    throw new ResearchError("Target Knowledge Base not found", "invalid_request", { statusCode: 404 });
  }
  const conn = connRepo.assertConnectorInScope(actor, params.connectorInstanceId, {
    projectId: kb.projectId,
  });

  if (!conn.enabled || conn.status === "DISCONNECTED" || conn.status === "ARCHIVED") {
    throw new ResearchError("Connector is disconnected or disabled", "invalid_request", { statusCode: 400 });
  }

  const jobId = `csync_${randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO connector_sync_jobs (
      id, owner_scope, owner_actor_id, connector_instance_id, kb_id, project_id,
      mode, status, cursor_before, started_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'RUNNING', ?, ?, ?, ?)`
  ).run(
    jobId,
    actor.ownerScope,
    actor.actorId,
    conn.id,
    kb.id,
    kb.projectId ?? conn.projectId ?? null,
    params.mode,
    conn.syncCursor ?? null,
    now,
    now,
    now
  );

  let targetResourceIds = params.resourceIds ? [...params.resourceIds] : [];
  let cursorAfter: string | null = conn.syncCursor ?? null;
  let listingSucceeded = false;

  if (targetResourceIds.length === 0) {
    try {
      const listRes = await connRepo.browseResources(actor, conn.id, {
        folderId: params.folderId,
        cursor: params.mode === "incremental" ? conn.syncCursor : undefined,
        limit: 25,
        projectId: kb.projectId,
        signal: params.signal,
      });
      targetResourceIds = listRes.items.filter((i) => !i.isFolder).map((i) => i.externalResourceId);
      cursorAfter = listRes.nextCursor;
      listingSucceeded = true;
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Connector listing failed";
      const doneAt = new Date().toISOString();
      db.prepare(
        `UPDATE connector_sync_jobs SET status = 'FAILED', error_message = ?, completed_at = ?, updated_at = ? WHERE id = ?`
      ).run(errMsg, doneAt, doneAt, jobId);
      // Do NOT delete existing KB documents when provider listing fails transiently!
      return {
        job: rowToSyncJob(
          db.prepare("SELECT * FROM connector_sync_jobs WHERE id = ?").get(jobId) as unknown as SyncJobRow
        ),
        items: [],
      };
    }
  }

  let itemsProcessed = 0;
  let itemsIndexed = 0;
  let itemsUnchanged = 0;
  let itemsDeleted = 0;
  let itemsErrored = 0;
  const processedItems: ConnectorSyncItemRecord[] = [];

  for (const resId of targetResourceIds) {
    if (params.signal?.aborted) break;
    itemsProcessed++;
    const itemNow = new Date().toISOString();

    const prevSync = db
      .prepare(
        `SELECT * FROM connector_sync_items
         WHERE owner_scope = ? AND connector_instance_id = ? AND kb_id = ? AND external_resource_id = ?`
      )
      .get(actor.ownerScope, conn.id, kb.id, resId) as
      | { id: string; knowledge_document_id: string | null; revision: string | null; content_hash: string | null }
      | undefined;

    try {
      const content = await connRepo.readResource(actor, conn.id, resId, {
        projectId: kb.projectId,
        signal: params.signal,
      });

      const unchanged =
        prevSync &&
        prevSync.content_hash === content.contentHash &&
        (!content.resource.revision || prevSync.revision === content.resource.revision);

      if (unchanged) {
        itemsUnchanged++;
        db.prepare(
          `UPDATE connector_sync_items SET sync_job_id = ?, status = 'UNCHANGED', error_message = NULL, updated_at = ? WHERE id = ?`
        ).run(jobId, itemNow, prevSync!.id);
        processedItems.push({
          id: prevSync!.id,
          syncJobId: jobId,
          connectorInstanceId: conn.id,
          kbId: kb.id,
          externalResourceId: resId,
          knowledgeDocumentId: prevSync!.knowledge_document_id ?? undefined,
          revision: prevSync!.revision ?? undefined,
          contentHash: prevSync!.content_hash ?? undefined,
          status: "UNCHANGED",
          updatedAt: itemNow,
        });
        continue;
      }

      const ingested = await ingestDocumentToKnowledgeBase(
        actor,
        {
          kbId: kb.id,
          sourceType: "connector",
          title: content.resource.title,
          mimeType: content.resource.mimeType ?? "text/plain",
          contentText: content.textContent,
          connectorInstanceId: conn.id,
          externalResourceId: resId,
          sourceUrl: content.resource.url,
          truncated: content.truncated,
          generateEmbeddings: kb.embeddingConfig.autoGenerate,
          allowPaidEmbedding: Boolean(params.allowPaidEmbedding),
          replaceDocumentId: prevSync?.knowledge_document_id ?? undefined,
        },
        db
      );

      itemsIndexed++;
      const syncItemId = prevSync?.id ?? `csyi_${randomUUID().slice(0, 12)}`;
      db.prepare(
        `INSERT INTO connector_sync_items (
          id, sync_job_id, owner_scope, connector_instance_id, kb_id, external_resource_id,
          knowledge_document_id, revision, content_hash, status, error_message, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'INDEXED', NULL, ?)
        ON CONFLICT(owner_scope, connector_instance_id, kb_id, external_resource_id)
        DO UPDATE SET
          sync_job_id = excluded.sync_job_id,
          knowledge_document_id = excluded.knowledge_document_id,
          revision = excluded.revision,
          content_hash = excluded.content_hash,
          status = 'INDEXED',
          error_message = NULL,
          updated_at = excluded.updated_at`
      ).run(
        syncItemId,
        jobId,
        actor.ownerScope,
        conn.id,
        kb.id,
        resId,
        ingested.document.id,
        content.resource.revision ?? null,
        content.contentHash,
        itemNow
      );

      processedItems.push({
        id: syncItemId,
        syncJobId: jobId,
        connectorInstanceId: conn.id,
        kbId: kb.id,
        externalResourceId: resId,
        knowledgeDocumentId: ingested.document.id,
        revision: content.resource.revision,
        contentHash: content.contentHash,
        status: "INDEXED",
        updatedAt: itemNow,
      });
    } catch (err) {
      const isNotFound = err instanceof ResearchError && err.statusCode === 404;
      const errMsg = err instanceof Error ? err.message : "Sync item failed";
      const syncItemId = prevSync?.id ?? `csyi_${randomUUID().slice(0, 12)}`;

      if (isNotFound) {
        itemsDeleted++;
        if (prevSync?.knowledge_document_id) {
          db.prepare(
            "UPDATE knowledge_documents SET extraction_status = 'ARCHIVED', error_message = 'Source deleted externally', updated_at = ? WHERE owner_scope = ? AND id = ?"
          ).run(itemNow, actor.ownerScope, prevSync.knowledge_document_id);
        }
      } else {
        // Provider transient errors NEVER delete previously indexed KB content!
        itemsErrored++;
      }

      const itemStatus: ConnectorSyncItemRecord["status"] = isNotFound ? "DELETED_AT_SOURCE" : "PROVIDER_ERROR";
      db.prepare(
        `INSERT INTO connector_sync_items (
          id, sync_job_id, owner_scope, connector_instance_id, kb_id, external_resource_id,
          knowledge_document_id, revision, content_hash, status, error_message, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(owner_scope, connector_instance_id, kb_id, external_resource_id)
        DO UPDATE SET
          sync_job_id = excluded.sync_job_id,
          status = excluded.status,
          error_message = excluded.error_message,
          updated_at = excluded.updated_at`
      ).run(
        syncItemId,
        jobId,
        actor.ownerScope,
        conn.id,
        kb.id,
        resId,
        prevSync?.knowledge_document_id ?? null,
        prevSync?.revision ?? null,
        prevSync?.content_hash ?? null,
        itemStatus,
        errMsg,
        itemNow
      );

      processedItems.push({
        id: syncItemId,
        syncJobId: jobId,
        connectorInstanceId: conn.id,
        kbId: kb.id,
        externalResourceId: resId,
        knowledgeDocumentId: prevSync?.knowledge_document_id ?? undefined,
        status: itemStatus,
        errorMessage: errMsg,
        updatedAt: itemNow,
      });
    }
  }

  // Detect deletions only when a full folder listing succeeded cleanly with no pagination cursor cutoff
  if (listingSucceeded && !conn.syncCursor && !params.folderId && params.mode === "incremental") {
    const returnedSet = new Set(targetResourceIds);
    const existingSynced = db
      .prepare(
        `SELECT * FROM connector_sync_items
         WHERE owner_scope = ? AND connector_instance_id = ? AND kb_id = ? AND status IN ('INDEXED', 'UNCHANGED')`
      )
      .all(actor.ownerScope, conn.id, kb.id) as Array<{
      id: string;
      external_resource_id: string;
      knowledge_document_id: string | null;
    }>;
    for (const prev of existingSynced) {
      if (!returnedSet.has(prev.external_resource_id) && !cursorAfter) {
        itemsDeleted++;
        const delNow = new Date().toISOString();
        if (prev.knowledge_document_id) {
          db.prepare(
            "UPDATE knowledge_documents SET extraction_status = 'ARCHIVED', error_message = 'Removed from external source listing', updated_at = ? WHERE owner_scope = ? AND id = ?"
          ).run(delNow, actor.ownerScope, prev.knowledge_document_id);
        }
        db.prepare("UPDATE connector_sync_items SET status = 'DELETED_AT_SOURCE', updated_at = ? WHERE id = ?").run(
          delNow,
          prev.id
        );
      }
    }
  }

  const finishedAt = new Date().toISOString();
  const finalStatus: ConnectorSyncJobRecord["status"] = params.signal?.aborted
    ? "CANCELLED"
    : itemsErrored > 0 && itemsIndexed + itemsUnchanged === 0
      ? "FAILED"
      : itemsErrored > 0
        ? "PARTIAL"
        : "COMPLETED";

  db.prepare(
    `UPDATE connector_sync_jobs
     SET status = ?, cursor_after = ?, items_processed = ?, items_indexed = ?,
         items_unchanged = ?, items_deleted = ?, items_errored = ?, completed_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    finalStatus,
    cursorAfter,
    itemsProcessed,
    itemsIndexed,
    itemsUnchanged,
    itemsDeleted,
    itemsErrored,
    finishedAt,
    finishedAt,
    jobId
  );

  if (finalStatus === "COMPLETED" || finalStatus === "PARTIAL") {
    db.prepare(
      "UPDATE connector_instances SET sync_cursor = ?, last_synced_at = ?, updated_at = ? WHERE owner_scope = ? AND id = ?"
    ).run(cursorAfter, finishedAt, finishedAt, actor.ownerScope, conn.id);
  }

  connRepo.recordActivity(actor, {
    connectorInstanceId: conn.id,
    actionType: "connector.sync_completed",
    status: finalStatus === "FAILED" ? "error" : "ok",
    summary: `Sync ${finalStatus}: indexed ${itemsIndexed}, unchanged ${itemsUnchanged}, deleted ${itemsDeleted}, errors ${itemsErrored}`,
  });

  getApplicationEventBus().emit({
    eventType: "connector.synced",
    resourceId: conn.id,
    actorScope: actor.ownerScope,
    payload: { jobId, status: finalStatus, itemsIndexed, itemsUnchanged, itemsDeleted, itemsErrored },
  });

  return {
    job: rowToSyncJob(
      db.prepare("SELECT * FROM connector_sync_jobs WHERE id = ?").get(jobId) as unknown as SyncJobRow
    ),
    items: processedItems,
  };
}
