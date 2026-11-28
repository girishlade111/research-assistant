import crypto from "node:crypto";

interface CacheEntry<T> {
  value: T;
  createdAt: number;
  expiresAt: number;
}

export class BoundedTTLCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;

  constructor(maxEntries: number = 250, defaultTtlMs: number = 10 * 60 * 1000) {
    this.maxEntries = maxEntries;
    this.defaultTtlMs = defaultTtlMs;
  }

  static hashKey(parts: unknown): string {
    return crypto
      .createHash("sha256")
      .update(JSON.stringify(parts))
      .digest("hex");
  }

  get(key: string): { value: T; ageMs: number } | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    const now = Date.now();
    if (entry.expiresAt <= now) {
      this.store.delete(key);
      return null;
    }
    // LRU touch
    this.store.delete(key);
    this.store.set(key, entry);
    return { value: entry.value, ageMs: now - entry.createdAt };
  }

  set(key: string, value: T, ttlMs?: number): void {
    const now = Date.now();
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, {
      value,
      createdAt: now,
      expiresAt: now + (ttlMs ?? this.defaultTtlMs),
    });
  }

  clear(): void {
    this.store.clear();
  }

  size(): number {
    return this.store.size;
  }
}
