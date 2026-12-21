/**
 * One AI CV read at a time per user (openspec cv-ai-reading): a lock in the shared Redis store, so
 * a double click or a second tab can't start a second billed read while the first runs. The
 * free-read marker is only written after a read succeeds, so without this two overlapping reads
 * could both pass its check.
 *
 * When Redis isn't configured or doesn't answer, the lock falls back to this instance's memory,
 * like the rate limits (server/utils/api/rateLimit.ts). That only stops overlapping reads on the
 * same instance; the free-read transaction still stops a second read being recorded as free.
 */
import { randomUUID } from 'node:crypto';
import type { Redis } from '@upstash/redis';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { getRedis } from '../api/redis';
import { cvError } from './errors';

/**
 * Longer than the slowest read: the SDK waits 50s and retries once (design, pre-flight 1.3), so
 * the lock can't expire while a read is still running.
 */
export const CV_READ_LOCK_SECONDS = 120;

export type CvReadLock = { token: string; store: 'redis' | 'memory' };

type Options = { redis?: Redis | null; now?: number };

// deletes the lock only if it's still ours, so a late release never frees someone else's lock
const RELEASE_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

export type UserLock = {
  acquire: (uid: string, options?: Options) => Promise<CvReadLock>;
  release: (uid: string, lock: CvReadLock, options?: Pick<Options, 'redis'>) => Promise<void>;
  clearMemory: () => void;
};

/**
 * A per-user lock under `<prefix>:<uid>`, held for `seconds` at most: Redis `SET NX EX` with this
 * instance's memory as the fallback. A held lock answers `busyReason` (409). Shared by the AI read
 * and the CV score (openspec cv-score).
 */
export const createUserLock = (
  prefix: string,
  seconds: number,
  busyReason: 'read-in-progress' | 'score-in-progress',
  label: string
): UserLock => {
  const memory = new Map<string, { token: string; expires: number }>();
  const keyFor = (uid: string): string => `${prefix}:${uid}`;

  const warnUnavailable = (error: unknown): void => {
    // eslint-disable-next-line no-console -- an outage of the shared store must show in the function logs
    console.warn(
      `${label} lock store unavailable; locking per instance:`,
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
  };

  const acquireInMemory = (key: string, token: string, now: number): CvReadLock => {
    const held = memory.get(key);
    if (held && held.expires > now) {
      throw cvError(busyReason);
    }
    memory.set(key, { token, expires: now + seconds * 1000 });
    return { token, store: 'memory' };
  };

  return {
    clearMemory: (): void => {
      memory.clear();
    },
    acquire: async (uid, { redis = getRedis(), now = Date.now() } = {}): Promise<CvReadLock> => {
      const key = keyFor(uid);
      const token = randomUUID();
      if (redis) {
        let result: unknown;
        try {
          result = await redis.set(key, token, { nx: true, ex: seconds });
        } catch (error) {
          warnUnavailable(error);
          return acquireInMemory(key, token, now);
        }
        if (result === null) {
          throw cvError(busyReason);
        }
        return { token, store: 'redis' };
      }
      return acquireInMemory(key, token, now);
    },
    // never throws: a release that fails leaves the lock to expire on its own
    release: async (uid, lock, { redis = getRedis() } = {}): Promise<void> => {
      const key = keyFor(uid);
      if (lock.store === 'memory') {
        if (memory.get(key)?.token === lock.token) {
          memory.delete(key);
        }
        return;
      }
      try {
        await redis?.eval(RELEASE_SCRIPT, [key], [lock.token]);
      } catch (error) {
        warnUnavailable(error);
      }
    }
  };
};

const readLock = createUserLock(
  'cv-read-lock',
  CV_READ_LOCK_SECONDS,
  'read-in-progress',
  'CV read'
);

export const clearCvReadLockMemory = readLock.clearMemory;

/** Take the user's read lock, or a 409 `read-in-progress` when a read is already running. */
export const acquireCvReadLock = readLock.acquire;

/**
 * Release the lock taken by `acquireCvReadLock`, if it's still ours. Never throws: a release that
 * fails leaves the lock to expire on its own.
 */
export const releaseCvReadLock = readLock.release;
