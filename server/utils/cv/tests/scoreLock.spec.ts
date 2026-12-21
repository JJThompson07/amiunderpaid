import type { Redis } from '@upstash/redis';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/redis', () => ({ getRedis: (): null => null }));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { CV_SCORE_LOCK_SECONDS, acquireCvScoreLock, clearCvScoreLockMemory, releaseCvScoreLock } =
  await import('../scoreLock');
const { acquireCvReadLock, clearCvReadLockMemory } = await import('../readLock');

const NOW = Date.UTC(2026, 11, 21, 12);

const fakeRedis = (): { redis: Redis; store: Map<string, string> } => {
  const store = new Map<string, string>();
  const redis = {
    set: vi.fn(async (key: string, value: string, options: { nx: boolean; ex: number }) => {
      expect(options).toEqual({ nx: true, ex: CV_SCORE_LOCK_SECONDS });
      if (store.has(key)) {
        return null;
      }
      store.set(key, value);
      return 'OK';
    }),
    eval: vi.fn(async (_script: string, keys: string[], args: string[]) => {
      if (store.get(keys[0]!) === args[0]) {
        store.delete(keys[0]!);
      }
      return 1;
    })
  } as unknown as Redis;
  return { redis, store };
};

beforeEach(() => {
  clearCvScoreLockMemory();
  clearCvReadLockMemory();
});

describe('CV score lock', () => {
  it('takes cv-score-lock:<uid> in Redis and answers a second scoring with a 409', async () => {
    const { redis, store } = fakeRedis();
    const lock = await acquireCvScoreLock('u1', { redis, now: NOW });
    expect([...store.keys()]).toEqual(['cv-score-lock:u1']);
    await expect(acquireCvScoreLock('u1', { redis, now: NOW })).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'score-in-progress' }
    });
    await releaseCvScoreLock('u1', lock, { redis });
    expect(store.size).toBe(0);
  });

  it('falls back to memory without Redis, and is separate from the read lock', async () => {
    const lock = await acquireCvScoreLock('u1', { redis: null, now: NOW });
    expect(lock.store).toBe('memory');
    await expect(acquireCvReadLock('u1', { redis: null, now: NOW })).resolves.toMatchObject({
      store: 'memory'
    });
    await expect(acquireCvScoreLock('u1', { redis: null, now: NOW })).rejects.toMatchObject({
      data: { reason: 'score-in-progress' }
    });
    // expired after the lock's time is up
    await expect(
      acquireCvScoreLock('u1', { redis: null, now: NOW + CV_SCORE_LOCK_SECONDS * 1000 })
    ).resolves.toMatchObject({ store: 'memory' });
    await releaseCvScoreLock('u1', lock, { redis: null });
  });

  it('uses the default store when none is given', async () => {
    const lock = await acquireCvScoreLock('u2');
    await releaseCvScoreLock('u2', lock);
    await expect(acquireCvScoreLock('u2')).resolves.toMatchObject({ store: 'memory' });
  });
});
