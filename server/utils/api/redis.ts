/**
 * The shared Redis store for API rate limits and usage counters (openspec
 * api-keys-metering-billing, design D2): Upstash Redis over HTTPS, provisioned through the
 * Vercel Marketplace, so it works from any function instance without a connection pool.
 *
 * Each call gets one quick retry and a 1s timeout: Redis sits on every API request's path, and
 * callers fall back (in-memory rate limit, Firestore usage counter) rather than wait. Returns null
 * when the store isn't configured, which callers treat the same as an outage.
 */
import { Redis } from '@upstash/redis';

export const REDIS_TIMEOUT_MS = 1000;

let client: Redis | null | undefined;

export const getRedis = (): Redis | null => {
  if (client !== undefined) {
    return client;
  }
  const config = useRuntimeConfig();
  const url = config.redisRestUrl as string | undefined;
  const token = config.redisRestToken as string | undefined;
  client =
    url && token
      ? new Redis({
          url,
          token,
          retry: { retries: 1, backoff: (): number => 50 },
          signal: (): AbortSignal => AbortSignal.timeout(REDIS_TIMEOUT_MS),
          enableTelemetry: false
        })
      : null;
  return client;
};

/** Forget the cached client (tests). */
export const resetRedis = (): void => {
  client = undefined;
};
