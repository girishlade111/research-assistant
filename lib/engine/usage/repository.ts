import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AuthenticatedActor, UsageRecord, UsageSummary } from "../../core/contracts";
import { ResearchError } from "../errors";
import { getResearchRepository } from "../run/store";
import { assertPermission } from "../security/authz";

function mapUsageRow(row: Record<string, unknown>): UsageRecord {
  return {
    id: String(row.id),
    ownerScope: String(row.owner_scope),
    conversationId: row.conversation_id ? String(row.conversation_id) : undefined,
    messageId: row.message_id ? String(row.message_id) : undefined,
    researchId: row.research_id ? String(row.research_id) : undefined,
    providerId: String(row.provider_id),
    requestedModel: String(row.requested_model),
    actualModel: String(row.actual_model),
    taskCategory: String(row.task_category),
    inputTokens: row.input_tokens === null || row.input_tokens === undefined ? null : Number(row.input_tokens),
    outputTokens: row.output_tokens === null || row.output_tokens === undefined ? null : Number(row.output_tokens),
    reasoningTokens:
      row.reasoning_tokens === null || row.reasoning_tokens === undefined
        ? null
        : Number(row.reasoning_tokens),
    cachedTokens:
      row.cached_tokens === null || row.cached_tokens === undefined
        ? null
        : Number(row.cached_tokens),
    totalTokens: row.total_tokens === null || row.total_tokens === undefined ? null : Number(row.total_tokens),
    actualCostUsd:
      row.actual_cost_usd === null || row.actual_cost_usd === undefined
        ? null
        : Number(row.actual_cost_usd),
    estimatedCostUsd:
      row.estimated_cost_usd === null || row.estimated_cost_usd === undefined
        ? null
        : Number(row.estimated_cost_usd),
    durationMs: Number(row.duration_ms ?? 0),
    status: String(row.status) as UsageRecord["status"],
    createdAt: String(row.created_at),
  };
}

export class SqliteUsageRepository {
  private readonly db: DatabaseSync;

  constructor(db?: DatabaseSync) {
    if (db) {
      this.db = db;
    } else {
      const repo = getResearchRepository() as unknown as {
        getDatabaseHandle?: () => DatabaseSync;
      };
      if (typeof repo?.getDatabaseHandle !== "function") {
        throw new ResearchError("SQLite repository unavailable", "persistence_failure");
      }
      this.db = repo.getDatabaseHandle();
    }
  }

  recordUsage(
    actor: AuthenticatedActor,
    input: Omit<UsageRecord, "id" | "ownerScope" | "createdAt">
  ): UsageRecord {
    assertPermission(actor, "conversations:write");
    const id = `use_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const now = new Date().toISOString();

    this.db
      .prepare(
        `INSERT INTO ai_usage_records (
          id, owner_scope, conversation_id, message_id, research_id,
          provider_id, requested_model, actual_model, task_category,
          input_tokens, output_tokens, reasoning_tokens, cached_tokens, total_tokens,
          actual_cost_usd, estimated_cost_usd, duration_ms, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        actor.ownerScope,
        input.conversationId ?? null,
        input.messageId ?? null,
        input.researchId ?? null,
        input.providerId,
        input.requestedModel,
        input.actualModel,
        input.taskCategory,
        input.inputTokens ?? null,
        input.outputTokens ?? null,
        input.reasoningTokens ?? null,
        input.cachedTokens ?? null,
        input.totalTokens ?? null,
        input.actualCostUsd ?? null,
        input.estimatedCostUsd ?? null,
        Math.max(0, Math.round(input.durationMs)),
        input.status,
        now
      );

    return {
      ...input,
      id,
      ownerScope: actor.ownerScope,
      createdAt: now,
    };
  }

  getSummary(
    actor: AuthenticatedActor,
    options?: { conversationId?: string; days?: number }
  ): UsageSummary {
    assertPermission(actor, "settings:read");
    const conditions = ["owner_scope = ?"];
    const params: Array<string | number> = [actor.ownerScope];

    if (options?.conversationId) {
      conditions.push("conversation_id = ?");
      params.push(options.conversationId);
    }
    if (options?.days && options.days > 0) {
      const since = new Date(Date.now() - options.days * 86_400_000).toISOString();
      conditions.push("created_at >= ?");
      params.push(since);
    }

    const rows = this.db
      .prepare(
        `SELECT * FROM ai_usage_records
         WHERE ${conditions.join(" AND ")}
         ORDER BY created_at DESC
         LIMIT 500`
      )
      .all(...params) as Array<Record<string, unknown>>;

    const records = rows.map(mapUsageRow);
    let totalTokens = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let reasoningTokens = 0;
    let knownActualCostUsd = 0;
    let knownEstimatedCostUsd = 0;
    let unknownCostCount = 0;

    const byProviderMap = new Map<
      string,
      { providerId: string; requests: number; totalTokens: number; knownCostUsd: number }
    >();
    const byModelMap = new Map<
      string,
      { modelId: string; providerId: string; requests: number; totalTokens: number; knownCostUsd: number }
    >();

    for (const r of records) {
      const t = r.totalTokens ?? 0;
      totalTokens += t;
      inputTokens += r.inputTokens ?? 0;
      outputTokens += r.outputTokens ?? 0;
      reasoningTokens += r.reasoningTokens ?? 0;

      if (r.actualCostUsd !== null) {
        knownActualCostUsd += r.actualCostUsd;
      } else if (r.estimatedCostUsd !== null) {
        knownEstimatedCostUsd += r.estimatedCostUsd;
      } else {
        unknownCostCount += 1;
      }

      const effectiveCost = r.actualCostUsd ?? r.estimatedCostUsd ?? 0;

      const pEntry = byProviderMap.get(r.providerId) ?? {
        providerId: r.providerId,
        requests: 0,
        totalTokens: 0,
        knownCostUsd: 0,
      };
      pEntry.requests += 1;
      pEntry.totalTokens += t;
      pEntry.knownCostUsd += effectiveCost;
      byProviderMap.set(r.providerId, pEntry);

      const mKey = `${r.providerId}:${r.actualModel}`;
      const mEntry = byModelMap.get(mKey) ?? {
        modelId: r.actualModel,
        providerId: r.providerId,
        requests: 0,
        totalTokens: 0,
        knownCostUsd: 0,
      };
      mEntry.requests += 1;
      mEntry.totalTokens += t;
      mEntry.knownCostUsd += effectiveCost;
      byModelMap.set(mKey, mEntry);
    }

    return {
      totalRequests: records.length,
      totalTokens,
      inputTokens,
      outputTokens,
      reasoningTokens,
      knownActualCostUsd: Number(knownActualCostUsd.toFixed(6)),
      knownEstimatedCostUsd: Number(knownEstimatedCostUsd.toFixed(6)),
      unknownCostCount,
      byProvider: Array.from(byProviderMap.values()).sort((a, b) => b.totalTokens - a.totalTokens),
      byModel: Array.from(byModelMap.values()).sort((a, b) => b.totalTokens - a.totalTokens),
      recent: records.slice(0, 30),
    };
  }
}

export function getUsageRepository(): SqliteUsageRepository {
  return new SqliteUsageRepository();
}
