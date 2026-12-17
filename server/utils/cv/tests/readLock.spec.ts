import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from '@upstash/redis';

vi.mock('../../api/redis', () => ({ getRedis: (): null => null }));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { CV_READ_LOCK_SECONDS, acquireCvReadLock, clearCvReadLockMemory, releaseCvReadLock } =
  await import('../readLock');

const NOW = Date.UTC(2026, 11, 17, 12);

/** A Redis fake with SET NX EX and the compare-and-delete release script. */
const fakeRedis = (): {
  redis: Redis;
  store: Map<string, string>;
  set: ReturnType<typeof vi.fn>;
  evalScript: ReturnType<typeof vi.fn>;
} => {
  const store = new Map<string, string>();
  const set = vi.fn(async (key: string, value: string, options: { nx: boolean; ex: number }) => {
    expect(options).toEqual({ nx: true, ex: CV_READ_LOCK_SECONDS });
    if (store.has(key)) {
      return null;
    }
    store.set(key, value);
    return 'OK';
  });
  const evalScript = vi.fn(async (_script: string, keys: string[], args: string[]) => {
    if (store.get(keys[0]!) === args[0]) {
      store.delete(keys[0]!);
      return 1;
    }
    return 0;
  });
  return { redis: { set, eval: evalScript } as unknown as Redis, store, set, evalScript };
};

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  clearCvReadLockMemory();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the CV read lock in Redis', () => {
  it('takes the lock with SET NX EX and refuses a second read with a 409', async () => {
    const { redis, store } = fakeRedis();
    const lock = await acquireCvReadLock('u1', { redis });
    expect(lock.store).toBe('redis');
    expect(store.get('cv-read-lock:u1')).toBe(lock.token);
    await expect(acquireCvReadLock('u1', { redis })).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'read-in-progress' }
    });
    // another user is not blocked
    await expect(acquireCvReadLock('u2', { redis })).resolves.toMatchObject({ store: 'redis' });
  });

  it('releases only its own lock, so the next read can start', async () => {
    const { redis, store, evalScript } = fakeRedis();
    const lock = await acquireCvReadLock('u1', { redis });
    await releaseCvReadLock('u1', { token: 'someone-else', store: 'redis' }, { redis });
    expect(store.has('cv-read-lock:u1')).toBe(true);
    await releaseCvReadLock('u1', lock, { redis });
    expect(store.has('cv-read-lock:u1')).toBe(false);
    expect(evalScript).toHaveBeenLastCalledWith(
      expect.any(String),
      ['cv-read-lock:u1'],
      [lock.token]
    );
    await expect(acquireCvReadLock('u1', { redis })).resolves.toMatchObject({ store: 'redis' });
  });

  it('uses a different token for every lock', async () => {
    const { redis } = fakeRedis();
    const first = await acquireCvReadLock('u1', { redis });
    const second = await acquireCvReadLock('u2', { redis });
    expect(first.token).not.toBe(second.token);
  });

  it('falls back to this instance when Redis fails, and warns without leaking a key', async () => {
    const redis = {
      set: vi.fn().mockRejectedValue(new Error('fetch failed token=abc123'))
    } as unknown as Redis;
    const lock = await acquireCvReadLock('u1', { redis, now: NOW });
    expect(lock.store).toBe('memory');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('per instance'),
      'fetch failed token=REDACTED'
    );
    await expect(acquireCvReadLock('u1', { redis, now: NOW })).rejects.toMatchObject({
      statusCode: 409
    });
  });

  it('never throws when the release fails; the lock expires on its own', async () => {
    const redis = {
      eval: vi.fn().mockRejectedValue(new Error('timeout'))
    } as unknown as Redis;
    await expect(
      releaseCvReadLock('u1', { token: 't', store: 'redis' }, { redis })
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('does nothing on release when Redis has since gone away', async () => {
    await expect(
      releaseCvReadLock('u1', { token: 't', store: 'redis' }, { redis: null })
    ).resolves.toBeUndefined();
  });
});

describe('the CV read lock without Redis', () => {
  it('locks per instance by default and refuses an overlapping read', async () => {
    const lock = await acquireCvReadLock('u1', { now: NOW });
    expect(lock.store).toBe('memory');
    await expect(acquireCvReadLock('u1', { now: NOW + 1000 })).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'read-in-progress' }
    });
    await releaseCvReadLock('u1', lock);
    await expect(acquireCvReadLock('u1', { now: NOW + 2000 })).resolves.toMatchObject({
      store: 'memory'
    });
  });

  it('keeps a lock that a stale release does not own', async () => {
    await acquireCvReadLock('u1', { redis: null, now: NOW });
    await releaseCvReadLock('u1', { token: 'stale', store: 'memory' }, { redis: null });
    await expect(acquireCvReadLock('u1', { redis: null, now: NOW })).rejects.toMatchObject({
      statusCode: 409
    });
  });

  it('lets a new read start once the lock has expired', async () => {
    await acquireCvReadLock('u1', { redis: null, now: NOW });
    await expect(
      acquireCvReadLock('u1', { redis: null, now: NOW + CV_READ_LOCK_SECONDS * 1000 })
    ).resolves.toMatchObject({ store: 'memory' });
  });
});
