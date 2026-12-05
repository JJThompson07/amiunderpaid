/**
 * Fixed-window rate limits shared across instances through Redis (openspec
 * api-keys-metering-billing, design D2 step 5): per API account per second, and per IP per minute on
 * the developer portal's account, key and playground endpoints.
 *
 * When Redis is unreachable or not configured the limit falls back to a per-instance in-memory
 * window (fail-open: traffic is limited per instance, never rejected for the outage) and a
 * warning is logged at most once a minute.
 */
import type { Redis } from '@upstash/redis';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { getRedis } from './redis';

export type RateLimitResult = {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the window resets. */
  retryAfter: number;
  /** True when the in-memory fallback decided it. */
  degraded: boolean;
};

const MEMORY_MAX = 10_000;
const memory = new Map<string, { count: number; expires: number }>();
const WARN_INTERVAL_MS = 60_000;
let lastWarned = -Infinity;

export const clearRateLimitMemory = (): void => {
  memory.clear();
  lastWarned = -Infinity;
};

const warnDegraded = (now: number, error: unknown): void => {
  if (now - lastWarned < WARN_INTERVAL_MS) {
    return;
  }
  lastWarned = now;
  const reason = error instanceof Error ? error.message : 'not configured';
  // eslint-disable-next-line no-console -- an outage of the shared store must show in the function logs
  console.warn('Rate limit store unavailable; limiting per instance:', redactCredentials(reason));
};

const countInMemory = (key: string, windowMs: number, now: number): number => {
  const entry = memory.get(key);
  if (entry && entry.expires > now) {
    entry.count++;
    return entry.count;
  }
  if (memory.size >= MEMORY_MAX) {
    for (const [k, v] of memory) {
      if (v.expires <= now) {
        memory.delete(k);
      }
    }
    if (memory.size >= MEMORY_MAX) {
      const oldest = memory.keys().next().value;
      if (oldest !== undefined) {
        memory.delete(oldest);
      }
    }
  }
  memory.set(key, { count: 1, expires: now + windowMs });
  return 1;
};

/**
 * Count one request against `bucket` (e.g. `key:<hash>` or `ip:account:<ip>`) and say whether it
 * is within `limit` per `windowSeconds`. `memoryFallback: false` lets everything through while
 * Redis is unavailable instead of counting per instance: for a long window whose entries would
 * otherwise fill the in-memory map the short limits share, when something else already caps it.
 */
export const checkRateLimit = async (
  bucket: string,
  limit: number,
  windowSeconds: number,
  {
    redis = getRedis(),
    now = Date.now(),
    memoryFallback = true
  }: { redis?: Redis | null; now?: number; memoryFallback?: boolean } = {}
): Promise<RateLimitResult> => {
  const windowMs = windowSeconds * 1000;
  const window = Math.floor(now / windowMs);
  const retryAfter = Math.max(1, Math.ceil(((window + 1) * windowMs - now) / 1000));
  const key = `rl:${bucket}:${window}`;

  let count: number;
  let degraded = false;
  try {
    if (!redis) {
      throw new Error('not configured');
    }
    const [incremented] = await redis
      .pipeline()
      .incr(key)
      .expire(key, windowSeconds + 1)
      .exec<[number, number]>();
    count = incremented;
  } catch (error) {
    warnDegraded(now, error);
    if (!memoryFallback) {
      return { allowed: true, limit, remaining: limit, retryAfter, degraded: true };
    }
    count = countInMemory(key, windowMs, now);
    degraded = true;
  }

  return {
    allowed: count <= limit,
    limit,
    remaining: Math.max(0, limit - count),
    retryAfter,
    degraded
  };
};
