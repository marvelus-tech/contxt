/**
 * Sliding window rate limits (in-memory for tests; D1 in worker).
 */

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec?: number;
}

export function createMemoryRateLimiter(
  maxHits: number,
  windowMs: number,
): {
  allow(key: string, now?: number): RateLimitResult;
} {
  const hits = new Map<string, number[]>();
  return {
    allow(key: string, now = Date.now()): RateLimitResult {
      const windowStart = now - windowMs;
      const recent = (hits.get(key) ?? []).filter((at) => at > windowStart);
      if (recent.length >= maxHits) {
        const retryAfterMs = recent[0]! + windowMs - now;
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        };
      }
      recent.push(now);
      hits.set(key, recent);
      return { allowed: true };
    },
  };
}

export const MAGIC_LINK_LIMITS = { maxHits: 5, windowMs: 15 * 60 * 1000 };
export const AUTH_ATTEMPT_LIMITS = { maxHits: 20, windowMs: 15 * 60 * 1000 };