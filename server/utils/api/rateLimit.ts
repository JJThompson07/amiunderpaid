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
  lastWarnedUnlimited = -Infinity;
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

// A limit with no in-memory fallback is off during an outage, which its own line says (its own
// once-a-minute throttle, so the per-instance warning above can't hide it)
let lastWarnedUnlimited = -Infinity;

const warnUnlimited = (now: number, bucket: string, error: unknown): void => {
  if (now - lastWarnedUnlimited < WARN_INTERVAL_MS) {
    return;
  }
  lastWarnedUnlimited = now;
  const reason = error instanceof Error ? error.message : 'not configured';
  // the bucket's kind only (e.g. `reed:visitor`), never the IP or key it ends in
  const kind = bucket.split(':').slice(0, 2).join(':');
  // eslint-disable-next-line no-console -- an outage that turns a limit off must show in the function logs
  console.warn(`Rate limit store unavailable; ${kind} is not limited:`, redactCredentials(reason));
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
      // until just after this window ends, not a whole window after the latest count: a day-long
      // window's key (which can hold an IP) is gone soon after its day
      .expire(key, retryAfter + 1)
      .exec<[number, number]>();
    count = incremented;
  } catch (error) {
    if (!memoryFallback) {
      warnUnlimited(now, bucket, error);
      return { allowed: true, limit, remaining: limit, retryAfter, degraded: true };
    }
    warnDegraded(now, error);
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
