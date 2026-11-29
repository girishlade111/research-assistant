import { getBudgetLimitsForMode, getEngineEnvConfig } from "../config";
import type { BudgetLimits, BudgetUsage, LLMResponse, SearchMode } from "../types";

export interface DailyCapChecker {
  getDailyUsage(dateKey: string): { llmCalls: number; crawlAttempts: number };
  incrementDailyUsage(dateKey: string, llmDelta: number, crawlDelta: number): void;
  tryConsumeDailyQuota?: (
    dateKey: string,
    llmCap: number,
    crawlCap: number,
    llmDelta: number,
    crawlDelta: number
  ) => boolean;
}

export class ResearchBudgetManager {
  readonly limits: BudgetLimits;
  private readonly startMs: number;
  private readonly dailyCapChecker?: DailyCapChecker;
  private readonly dailyLlmCap: number;
  private readonly dailyCrawlCap: number;

  private searchQueries = 0;
  private searchReserved = 0;
  private crawlAttempts = 0;
  private crawlReserved = 0;
  private successfulCrawls = 0;
  private rounds = 0;
  private aiCalls = 0;
  private aiReserved = 0;
  private inputTokens = 0;
  private outputTokens = 0;
  private estimatedCostUsd: number | null = null;
  private usageEstimated = false;
  private retryAttempts = 0;
  private downloadedBytes = 0;

  constructor(
    mode: SearchMode,
    options?: {
      limits?: Partial<BudgetLimits>;
      dailyCapChecker?: DailyCapChecker;
      initialUsage?: Partial<BudgetUsage>;
    }
  ) {
    const env = getEngineEnvConfig();
    this.limits = { ...getBudgetLimitsForMode(mode, env), ...options?.limits };
    this.startMs = Date.now();
    this.dailyCapChecker = options?.dailyCapChecker;
    this.dailyLlmCap = env.dailyLlmCallCap;
    this.dailyCrawlCap = env.dailyCrawlCap;

    if (options?.initialUsage) {
      this.searchQueries = options.initialUsage.searchQueries ?? 0;
      this.crawlAttempts = options.initialUsage.crawlAttempts ?? 0;
      this.successfulCrawls = options.initialUsage.successfulCrawls ?? 0;
      this.rounds = options.initialUsage.rounds ?? 0;
      this.aiCalls = options.initialUsage.aiCalls ?? 0;
      this.inputTokens = options.initialUsage.inputTokens ?? 0;
      this.outputTokens = options.initialUsage.outputTokens ?? 0;
      this.estimatedCostUsd = options.initialUsage.estimatedCostUsd ?? null;
      this.usageEstimated = options.initialUsage.usageEstimated ?? false;
      this.retryAttempts = options.initialUsage.retryAttempts ?? 0;
      this.downloadedBytes = options.initialUsage.downloadedBytes ?? 0;
    }
  }

  private todayKey(): string {
    return new Date().toISOString().slice(0, 10);
  }

  remainingTimeMs(): number {
    return Math.max(0, this.limits.maxDurationMs - (Date.now() - this.startMs));
  }

  isTimeExhausted(reserveMs: number = 0): boolean {
    return this.remainingTimeMs() <= reserveMs;
  }

  canStartRound(nextRound: number): { allowed: boolean; reason?: string } {
    if (nextRound > this.limits.maxRounds) {
      return { allowed: false, reason: `Reached round cap (${this.limits.maxRounds})` };
    }
    if (this.isTimeExhausted(18_000)) {
      return { allowed: false, reason: "Remaining time reserved for report synthesis" };
    }
    const availableAi = this.limits.maxModelCalls - (this.aiCalls + this.aiReserved);
    if (availableAi <= this.limits.reservedSynthesisCalls) {
      return { allowed: false, reason: "Remaining model calls reserved for report synthesis" };
    }
    if (this.inputTokens >= this.limits.maxInputTokens) {
      return { allowed: false, reason: "Input token budget exhausted" };
    }
    if (this.estimatedCostUsd !== null && this.estimatedCostUsd >= this.limits.maxEstimatedCostUsd) {
      return { allowed: false, reason: "Estimated monetary cost budget exhausted" };
    }
    return { allowed: true };
  }

  recordRoundStart(round: number): void {
    this.rounds = Math.max(this.rounds, round);
  }

  tryReserveSearch(): boolean {
    if (this.isTimeExhausted(8000)) return false;
    if (this.searchQueries + this.searchReserved >= this.limits.maxSearchQueries) {
      return false;
    }
    this.searchReserved += 1;
    return true;
  }

  commitSearch(executed: boolean = true): void {
    if (this.searchReserved > 0) this.searchReserved -= 1;
    if (executed) this.searchQueries += 1;
  }

  tryReserveCrawlAttempt(): boolean {
    if (this.isTimeExhausted(10_000)) return false;
    if (this.crawlAttempts + this.crawlReserved >= this.limits.maxCrawlAttempts) {
      return false;
    }
    if (this.successfulCrawls >= this.limits.maxSelectedCrawls) {
      return false;
    }
    if (this.dailyCapChecker) {
      if (this.dailyCapChecker.tryConsumeDailyQuota) {
        const ok = this.dailyCapChecker.tryConsumeDailyQuota(
          this.todayKey(),
          this.dailyLlmCap,
          this.dailyCrawlCap,
          0,
          1
        );
        if (!ok) return false;
      } else {
        const daily = this.dailyCapChecker.getDailyUsage(this.todayKey());
        if (daily.crawlAttempts >= this.dailyCrawlCap) return false;
        this.dailyCapChecker.incrementDailyUsage(this.todayKey(), 0, 1);
      }
    }
    this.crawlReserved += 1;
    return true;
  }

  commitCrawl(succeeded: boolean, bytes: number = 0): void {
    if (this.crawlReserved > 0) this.crawlReserved -= 1;
    this.crawlAttempts += 1;
    if (succeeded) this.successfulCrawls += 1;
    if (bytes > 0) this.downloadedBytes += bytes;
  }

  tryReserveAiCall(options?: { forSynthesis?: boolean }): { allowed: boolean; reason?: string } {
    if (this.isTimeExhausted(options?.forSynthesis ? 2000 : 10_000)) {
      return { allowed: false, reason: "Time budget exhausted" };
    }
    const reserve = options?.forSynthesis ? 0 : this.limits.reservedSynthesisCalls;
    if (this.aiCalls + this.aiReserved + reserve >= this.limits.maxModelCalls) {
      return { allowed: false, reason: "Model call budget exhausted" };
    }
    if (this.inputTokens >= this.limits.maxInputTokens) {
      return { allowed: false, reason: "Input token budget exhausted" };
    }
    const outputReserve = options?.forSynthesis ? 0 : this.limits.reservedSynthesisOutputTokens;
    if (this.outputTokens + outputReserve >= this.limits.maxOutputTokens) {
      return { allowed: false, reason: "Output token budget exhausted" };
    }
    if (this.estimatedCostUsd !== null && this.estimatedCostUsd >= this.limits.maxEstimatedCostUsd) {
      return { allowed: false, reason: "Estimated cost cap exhausted" };
    }
    if (this.dailyCapChecker) {
      if (this.dailyCapChecker.tryConsumeDailyQuota) {
        const ok = this.dailyCapChecker.tryConsumeDailyQuota(
          this.todayKey(),
          this.dailyLlmCap,
          this.dailyCrawlCap,
          1,
          0
        );
        if (!ok) {
          return { allowed: false, reason: "Global daily LLM call cap reached" };
        }
      } else {
        const daily = this.dailyCapChecker.getDailyUsage(this.todayKey());
        if (daily.llmCalls >= this.dailyLlmCap) {
          return { allowed: false, reason: "Global daily LLM call cap reached" };
        }
        this.dailyCapChecker.incrementDailyUsage(this.todayKey(), 1, 0);
      }
    }
    this.aiReserved += 1;
    return { allowed: true };
  }

  commitAiCall(response?: Pick<LLMResponse, "usage" | "estimatedCostUsd"> | null): void {
    if (this.aiReserved > 0) this.aiReserved -= 1;
    this.aiCalls += 1;
    if (!response) return;

    this.inputTokens += response.usage.prompt_tokens;
    this.outputTokens += response.usage.completion_tokens;
    if (response.usage.estimated) {
      this.usageEstimated = true;
    }
    if (typeof response.estimatedCostUsd === "number") {
      this.estimatedCostUsd = (this.estimatedCostUsd ?? 0) + response.estimatedCostUsd;
    }
  }

  recordRetry(): void {
    this.retryAttempts += 1;
  }

  /**
   * Enforces hard budget accounting at the physical HTTP invocation boundary
   * for retries and provider/model rotations so internal retries cannot bypass maxModelCalls.
   */
  tryConsumeRetryHttpAttempt(forSynthesis: boolean = false): boolean {
    if (this.isTimeExhausted(forSynthesis ? 2000 : 10_000)) return false;
    const reserve = forSynthesis ? 0 : this.limits.reservedSynthesisCalls;
    if (this.aiCalls + this.aiReserved + reserve >= this.limits.maxModelCalls) {
      return false;
    }
    if (this.dailyCapChecker) {
      if (this.dailyCapChecker.tryConsumeDailyQuota) {
        const ok = this.dailyCapChecker.tryConsumeDailyQuota(
          this.todayKey(),
          this.dailyLlmCap,
          this.dailyCrawlCap,
          1,
          0
        );
        if (!ok) return false;
      } else {
        const daily = this.dailyCapChecker.getDailyUsage(this.todayKey());
        if (daily.llmCalls >= this.dailyLlmCap) return false;
        this.dailyCapChecker.incrementDailyUsage(this.todayKey(), 1, 0);
      }
    }
    this.aiCalls += 1;
    this.retryAttempts += 1;
    return true;
  }

  snapshot(): BudgetUsage {
    return {
      searchQueries: this.searchQueries,
      crawlAttempts: this.crawlAttempts,
      successfulCrawls: this.successfulCrawls,
      rounds: this.rounds,
      aiCalls: this.aiCalls,
      inputTokens: this.inputTokens,
      outputTokens: this.outputTokens,
      estimatedCostUsd: this.estimatedCostUsd !== null ? Number(this.estimatedCostUsd.toFixed(6)) : null,
      usageEstimated: this.usageEstimated,
      retryAttempts: this.retryAttempts,
      downloadedBytes: this.downloadedBytes,
      elapsedMs: Date.now() - this.startMs,
    };
  }
}
