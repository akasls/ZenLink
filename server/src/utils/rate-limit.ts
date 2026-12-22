export interface RateLimitDecision {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
}

export interface RateLimiterOptions {
  maxEntries?: number;
  defaultWindowMs?: number;
  cleanupIntervalMs?: number;
}

export interface RateLimiter {
  consume: (key: string, limit: number, windowMs?: number) => RateLimitDecision;
  peek: (key: string) => { count: number; resetAt: number } | undefined;
  delete: (key: string) => void;
  size: () => number;
}

/**
 * 统一固定窗口限流器：
 * - 达到 maxEntries 时优先清理过期键；若仍满则仅淘汰最旧插入键（严禁 .clear() 全量清空绕过）
 * - 后台定时清理使用 .unref()，避免阻塞进程优雅退出
 */
export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
  const maxEntries = Math.max(64, options.maxEntries ?? 2000);
  const defaultWindowMs = Math.max(1000, options.defaultWindowMs ?? 60_000);
  const cleanupIntervalMs = Math.max(10_000, options.cleanupIntervalMs ?? 60_000);

  const map = new Map<string, { count: number; resetAt: number }>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of map.entries()) {
      if (v.resetAt <= now) map.delete(k);
    }
  }, cleanupIntervalMs);
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  function evictIfFull(now: number): void {
    if (map.size < maxEntries) return;
    for (const [k, v] of map.entries()) {
      if (v.resetAt <= now) map.delete(k);
    }
    while (map.size >= maxEntries) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  function peek(key: string): { count: number; resetAt: number } | undefined {
    const rec = map.get(key);
    if (!rec) return undefined;
    if (rec.resetAt <= Date.now()) {
      map.delete(key);
      return undefined;
    }
    return { count: rec.count, resetAt: rec.resetAt };
  }

  function consume(key: string, limit: number, windowMs = defaultWindowMs): RateLimitDecision {
    const safeLimit = Math.max(1, Math.trunc(limit));
    const safeWindow = Math.max(1000, windowMs);
    const now = Date.now();
    const rec = map.get(key);

    if (!rec || rec.resetAt <= now) {
      if (!rec) evictIfFull(now);
      const resetAt = now + safeWindow;
      map.set(key, { count: 1, resetAt });
      return {
        allowed: true,
        remaining: Math.max(0, safeLimit - 1),
        resetAt,
        retryAfterSec: 0,
      };
    }

    if (rec.count >= safeLimit) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: rec.resetAt,
        retryAfterSec: Math.max(1, Math.ceil((rec.resetAt - now) / 1000)),
      };
    }

    rec.count++;
    return {
      allowed: true,
      remaining: Math.max(0, safeLimit - rec.count),
      resetAt: rec.resetAt,
      retryAfterSec: 0,
    };
  }

  return {
    consume,
    peek,
    delete: (key: string) => {
      map.delete(key);
    },
    size: () => map.size,
  };
}

export interface CooldownMap {
  checkAndMark: (key: string, cooldownMs: number) => { allowed: boolean; retryAfterSec: number };
  delete: (key: string) => void;
  size: () => number;
}

/**
 * 统一冷却时间表（无 .clear() 绕过，按过期优先 + 最旧键淘汰）
 */
export function createCooldownMap(options: { maxEntries?: number; cleanupIntervalMs?: number } = {}): CooldownMap {
  const maxEntries = Math.max(64, options.maxEntries ?? 2000);
  const cleanupIntervalMs = Math.max(10_000, options.cleanupIntervalMs ?? 120_000);
  const map = new Map<string, number>();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [k, expiresAt] of map.entries()) {
      if (expiresAt <= now) map.delete(k);
    }
  }, cleanupIntervalMs);
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  function evictIfFull(now: number): void {
    if (map.size < maxEntries) return;
    for (const [k, expiresAt] of map.entries()) {
      if (expiresAt <= now) map.delete(k);
    }
    while (map.size >= maxEntries) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }

  return {
    checkAndMark(key: string, cooldownMs: number) {
      const now = Date.now();
      const prevExpires = map.get(key);
      if (prevExpires !== undefined && prevExpires > now) {
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((prevExpires - now) / 1000)),
        };
      }
      if (prevExpires === undefined) evictIfFull(now);
      map.set(key, now + Math.max(1000, cooldownMs));
      return { allowed: true, retryAfterSec: 0 };
    },
    delete: (key: string) => {
      map.delete(key);
    },
    size: () => map.size,
  };
}

/**
 * 通用 Map 容量裁剪辅助：优先删除指定或最旧键，避免无界增长与 .clear() 全量清空
 */
export function evictOldestIfFull<K, V>(map: Map<K, V>, maxEntries: number): void {
  while (map.size >= maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}
