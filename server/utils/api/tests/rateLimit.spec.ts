import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Redis } from '@upstash/redis';

vi.mock('../redis', () => ({ getRedis: vi.fn(() => null) }));

const { checkRateLimit, clearRateLimitMemory } = await import('../rateLimit');

// A pipeline fake over a real counter map, so windows and expiry are observable
type FakePipeline = {
  incr: (key: string) => FakePipeline;
  expire: (key: string, seconds: number) => FakePipeline;
  exec: () => Promise<number[]>;
};
const counters = new Map<string, number>();
const expires: [string, number][] = [];
const exec = vi.fn();
const fakeRedis = (): Redis => {
  let ops: (() => number)[] = [];
  const pipeline: FakePipeline = {
    incr: (key) => {
      ops.push(() => {
        const next = (counters.get(key) ?? 0) + 1;
        counters.set(key, next);
        return next;
      });
      return pipeline;
    },
    expire: (key, seconds) => {
      ops.push(() => {
        expires.push([key, seconds]);
        return 1;
      });
      return pipeline;
    },
    exec: async () => {
      exec();
      const results = ops.map((op) => op());
      ops = [];
      return results;
    }
  };
  return { pipeline: (): FakePipeline => pipeline } as unknown as Redis;
};

const failingPipeline: FakePipeline = {
  incr: () => failingPipeline,
  expire: () => failingPipeline,
  exec: () => Promise.reject(new Error('fetch failed https://x.upstash.io?token=abc'))
};
const failingRedis = { pipeline: (): FakePipeline => failingPipeline } as unknown as Redis;

describe('checkRateLimit', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

  beforeEach(() => {
    counters.clear();
    expires.length = 0;
    exec.mockClear();
    warn.mockClear();
    clearRateLimitMemory();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('allows up to the limit in one window, then refuses', async () => {
    const redis = fakeRedis();
    const results = [];
    for (let i = 0; i < 3; i++) {
      results.push(await checkRateLimit('key:k1', 2, 1, { redis, now: 5_000 }));
    }
    expect(results.map((r) => [r.allowed, r.remaining])).toEqual([
      [true, 1],
      [true, 0],
      [false, 0]
    ]);
    expect(results[2]).toMatchObject({ limit: 2, retryAfter: 1, degraded: false });
    expect(exec).toHaveBeenCalledTimes(3);
  });

  it('gives every window key a TTL just past the end of its window', async () => {
    await checkRateLimit('ip:account:1.2.3.4', 5, 60, { redis: fakeRedis(), now: 0 });
    expect(expires).toEqual([['rl:ip:account:1.2.3.4:0', 61]]);
  });

  it('never keeps a key past its window because of a late count', async () => {
    // 23:59:30 UTC in a day-long window: the key goes 31s later, not a day later
    await checkRateLimit('reed:visitor:1.2.3.4', 25, 86_400, {
      redis: fakeRedis(),
      now: 86_400_000 - 30_000
    });
    expect(expires).toEqual([['rl:reed:visitor:1.2.3.4:0', 31]]);
  });

  it('starts a fresh count in the next window', async () => {
    const redis = fakeRedis();
    await checkRateLimit('key:k1', 1, 1, { redis, now: 1_000 });
    expect((await checkRateLimit('key:k1', 1, 1, { redis, now: 1_999 })).allowed).toBe(false);
    expect((await checkRateLimit('key:k1', 1, 1, { redis, now: 2_000 })).allowed).toBe(true);
  });

  it('reports the seconds left in a minute window', async () => {
    const result = await checkRateLimit('ip:x', 5, 60, { redis: fakeRedis(), now: 45_500 });
    expect(result.retryAfter).toBe(15);
  });

  it('falls back to a per-instance window on a Redis error, warning once a minute', async () => {
    const first = await checkRateLimit('key:k2', 1, 1, { redis: failingRedis, now: 0 });
    const second = await checkRateLimit('key:k2', 1, 1, { redis: failingRedis, now: 10 });
    expect(first).toMatchObject({ allowed: true, degraded: true });
    expect(second).toMatchObject({ allowed: false, degraded: true });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![1])).not.toContain('token=abc');

    await checkRateLimit('key:k2', 1, 1, { redis: failingRedis, now: 60_000 });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('lets everything through on a Redis error without the memory fallback', async () => {
    for (let i = 0; i < 3; i++) {
      expect(
        await checkRateLimit('reed:visitor:x', 1, 86_400, {
          redis: failingRedis,
          now: 0,
          memoryFallback: false
        })
      ).toMatchObject({ allowed: true, remaining: 1, degraded: true });
    }
    // said once a minute, naming the limit's kind only, never the IP
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe(
      'Rate limit store unavailable; reed:visitor is not limited:'
    );
    // nothing was counted in memory, so the shared map stays free for the short limits
    expect(
      (await checkRateLimit('reed:visitor:x', 1, 86_400, { redis: null, now: 0 })).remaining
    ).toBe(0);
  });

  it('uses the fallback when the store is not configured', async () => {
    const result = await checkRateLimit('key:k3', 5, 1, { now: 0 });
    expect(result).toMatchObject({ allowed: true, remaining: 4, degraded: true });
    expect(String(warn.mock.calls[0]![1])).toBe('not configured');
  });

  it('keeps the in-memory fallback bounded', async () => {
    for (let i = 0; i < 10_050; i++) {
      await checkRateLimit(`key:flood-${i}`, 5, 1, { redis: null, now: 0 });
    }
    // the oldest bucket was evicted, so it counts from 1 again
    expect((await checkRateLimit('key:flood-0', 5, 1, { redis: null, now: 0 })).remaining).toBe(4);
    // a later window sweeps the expired ones first
    expect(
      (await checkRateLimit('key:flood-10049', 5, 1, { redis: null, now: 5_000 })).remaining
    ).toBe(4);
  });
});
