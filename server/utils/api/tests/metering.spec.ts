import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { Redis } from '@upstash/redis';

vi.mock('../redis', () => ({ getRedis: vi.fn(() => null) }));
vi.mock('../../firebase', () => ({ useAdminFirestore: vi.fn() }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { increment: (n: number): { increment: number } => ({ increment: n }) }
}));

const { checkQuota, fallbackDocId, readUsage, recordBillable, usageKey } =
  await import('../metering');

// 2026-12-15T10:00:00Z
const NOW = Date.UTC(2026, 11, 15, 10);

type FakePipeline = {
  incr: (key: string) => FakePipeline;
  expire: (key: string, seconds: number, option?: string) => FakePipeline;
  exec: () => Promise<unknown[]>;
};

const values = new Map<string, number>();
const ttls = new Map<string, [number, string | undefined]>();
const redis = (fail = false): Redis => {
  const pipeline: FakePipeline = {
    incr: (key) => {
      values.set(key, (values.get(key) ?? 0) + 1);
      return pipeline;
    },
    expire: (key, seconds, option) => {
      ttls.set(key, [seconds, option]);
      return pipeline;
    },
    exec: async () => (fail ? Promise.reject(new Error('timeout')) : [])
  };
  return {
    get: async (key: string): Promise<number | null> =>
      fail ? Promise.reject(new Error('timeout')) : (values.get(key) ?? null),
    pipeline: (): FakePipeline => pipeline
  } as unknown as Redis;
};

const set = vi.fn();
const get = vi.fn();
const doc = vi.fn(() => ({ set, get }));
const collection = vi.fn(() => ({ doc }));
const db = { collection } as unknown as Firestore;

const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  values.clear();
  ttls.clear();
  vi.clearAllMocks();
  get.mockResolvedValue({ exists: false, data: () => undefined });
  set.mockResolvedValue(undefined);
});

describe('keys and months', () => {
  it('keys each UTC month (usageMonth is tested in shared/utils/tests/apiBilling.spec.ts)', () => {
    expect(usageKey('u1', '2026-12')).toBe('usage:u1:2026-12');
    expect(fallbackDocId('u1', '2026-12')).toBe('u1_2026-12');
  });
});

describe('recordBillable', () => {
  it('counts in Redis with a 60-day TTL set only once', async () => {
    const r = redis();
    expect(await recordBillable('u1', { redis: r, db, now: NOW })).toBe('redis');
    await recordBillable('u1', { redis: r, db, now: NOW });
    expect(values.get('usage:u1:2026-12')).toBe(2);
    expect(ttls.get('usage:u1:2026-12')).toEqual([5_184_000, 'NX']);
    expect(set).not.toHaveBeenCalled();
  });

  it('gives every key it writes a TTL', async () => {
    await recordBillable('u1', { redis: redis(), db, now: NOW });
    await recordBillable('u2', { redis: redis(), db, now: NOW });
    expect([...values.keys()].sort()).toEqual([...ttls.keys()].sort());
  });

  it('falls back to a Firestore increment when Redis fails', async () => {
    expect(await recordBillable('u1', { redis: redis(true), db, now: NOW })).toBe('fallback');
    expect(collection).toHaveBeenCalledWith('api_usage_fallback');
    expect(doc).toHaveBeenCalledWith('u1_2026-12');
    expect(set).toHaveBeenCalledWith(
      { uid: 'u1', month: '2026-12', count: { increment: 1 } },
      { merge: true }
    );
  });

  it('falls back when Redis is not configured, using the admin Firestore by default', async () => {
    const { useAdminFirestore } = await import('../../firebase');
    vi.mocked(useAdminFirestore).mockReturnValue(db);
    expect(await recordBillable('u1', { now: NOW })).toBe('fallback');
    expect(useAdminFirestore).toHaveBeenCalled();
  });

  it('reports a lost request loudly when both stores fail', async () => {
    set.mockRejectedValue(new Error('firestore down'));
    expect(await recordBillable('u1', { redis: redis(true), db, now: NOW })).toBe('lost');
    expect(error).toHaveBeenCalledWith(
      'Billable request not recorded:',
      'timeout',
      'firestore down'
    );
  });
});

describe('checkQuota', () => {
  it('lets a free account use its 500, then refuses with quota', async () => {
    values.set('usage:u1:2026-12', 499);
    expect(await checkQuota('u1', 'free', { redis: redis(), now: NOW })).toEqual({
      allowed: true,
      used: 499,
      remaining: 1
    });
    values.set('usage:u1:2026-12', 500);
    expect(await checkQuota('u1', 'free', { redis: redis(), now: NOW })).toEqual({
      allowed: false,
      reason: 'quota',
      used: 500,
      remaining: 0
    });
  });

  it('starts a free account at its full allowance', async () => {
    expect(await checkQuota('u1', 'free', { redis: redis(), now: NOW })).toEqual({
      allowed: true,
      used: 0,
      remaining: 500
    });
  });

  it('caps an overdue paid level at its allowance plus bonus, with no overage', async () => {
    values.set('usage:u1:2026-12', 5_099);
    const overdue = { redis: redis(), now: NOW, bonus: 100, overdue: true };
    expect(await checkQuota('u1', 'hobby_5k', overdue)).toEqual({
      allowed: true,
      used: 5_099,
      remaining: 1
    });
    values.set('usage:u1:2026-12', 5_100);
    expect(await checkQuota('u1', 'hobby_5k', overdue)).toEqual({
      allowed: false,
      reason: 'quota',
      used: 5_100,
      remaining: 0
    });
  });

  it("caps an overdue account at the month's recorded allowance, which overage is billed against", async () => {
    values.set('usage:u1:2026-12', 2_580);
    const overdue = { redis: redis(), now: NOW, overdue: true };
    expect(await checkQuota('u1', 'hobby_5k', { ...overdue, allowance: 2_580 })).toMatchObject({
      allowed: false,
      reason: 'quota'
    });
    // a recorded allowance below zero is none; one that isn't a number falls back to the level's
    expect(await checkQuota('u1', 'hobby_5k', { ...overdue, allowance: -5 })).toMatchObject({
      allowed: false
    });
    expect(await checkQuota('u1', 'hobby_5k', { ...overdue, allowance: Number.NaN })).toMatchObject(
      {
        allowed: true,
        remaining: 2_420
      }
    );
  });

  it('serves a paid level past its allowance up to 20 times it', async () => {
    values.set('usage:u1:2026-12', 99_999);
    expect(await checkQuota('u1', 'hobby_5k', { redis: redis(), now: NOW })).toEqual({
      allowed: true,
      used: 99_999,
      remaining: null
    });
    values.set('usage:u1:2026-12', 100_000);
    expect(await checkQuota('u1', 'hobby_5k', { redis: redis(), now: NOW })).toMatchObject({
      allowed: false,
      reason: 'ceiling'
    });
  });

  it('adds a plan that ended this month to the ceiling, not 20 times it (a re-subscribe)', async () => {
    // team_50k used 150,000 in December (100,000 overage billed) and ended; hobby_5k started on
    // the 16th, so December includes 52,580: 100,000 + 47,580 + 100,000
    const opts = { redis: redis(), now: NOW, allowance: 52_580, carriedOverage: 100_000 };
    values.set('usage:u1:2026-12', 247_579);
    expect(await checkQuota('u1', 'hobby_5k', opts)).toMatchObject({ allowed: true });
    values.set('usage:u1:2026-12', 247_580);
    expect(await checkQuota('u1', 'hobby_5k', opts)).toMatchObject({
      allowed: false,
      reason: 'ceiling'
    });
    // a lapsed team_50k's written-off month adds its 50,000 once, not 20 times
    values.set('usage:u1:2026-12', 147_580);
    expect(
      await checkQuota('u1', 'hobby_5k', { redis: redis(), now: NOW, allowance: 52_580 })
    ).toMatchObject({ allowed: false, reason: 'ceiling' });
    // a first part-month below the level's allowance keeps the level's ceiling; junk counts as 0
    values.set('usage:u1:2026-12', 100_000);
    for (const extra of [
      { allowance: 2580 },
      { allowance: Number.NaN, carriedOverage: Number.NaN },
      { carriedOverage: -5 }
    ]) {
      expect(
        await checkQuota('u1', 'hobby_5k', { redis: redis(), now: NOW, ...extra })
      ).toMatchObject({ allowed: false, reason: 'ceiling' });
    }
  });

  it('raises an overdue cap by the overage billed before a carry-over, but not a free cap', async () => {
    // 7,000 used, 2,000 of it billed against the ended plan; December includes 7,580
    values.set('usage:u1:2026-12', 9_579);
    expect(
      await checkQuota('u1', 'hobby_5k', {
        redis: redis(),
        now: NOW,
        overdue: true,
        allowance: 7_580,
        carriedOverage: 2_000
      })
    ).toEqual({ allowed: true, used: 9_579, remaining: 1 });
    values.set('usage:u1:2026-12', 500);
    expect(
      await checkQuota('u1', 'free', { redis: redis(), now: NOW, carriedOverage: 2_000 })
    ).toMatchObject({ allowed: false, reason: 'quota' });
  });

  it("raises a free account's cap by its bonus calls (spec: Free plan with bonus calls)", async () => {
    for (const [used, allowed, remaining] of [
      [1200, true, 300],
      [1499, true, 1]
    ] as const) {
      values.set('usage:u1:2026-12', used);
      expect(await checkQuota('u1', 'free', { redis: redis(), now: NOW, bonus: 1000 })).toEqual({
        allowed,
        used,
        remaining
      });
    }
    values.set('usage:u1:2026-12', 1500);
    expect(await checkQuota('u1', 'free', { redis: redis(), now: NOW, bonus: 1000 })).toEqual({
      allowed: false,
      reason: 'quota',
      used: 1500,
      remaining: 0
    });
  });

  it('raises the paid safety ceiling by the bonus calls, ignoring a negative bonus', async () => {
    values.set('usage:u1:2026-12', 100_499);
    expect(
      await checkQuota('u1', 'hobby_5k', { redis: redis(), now: NOW, bonus: 500 })
    ).toMatchObject({ allowed: true });
    values.set('usage:u1:2026-12', 100_500);
    expect(
      await checkQuota('u1', 'hobby_5k', { redis: redis(), now: NOW, bonus: 500 })
    ).toMatchObject({ allowed: false, reason: 'ceiling' });
    values.set('usage:u1:2026-12', 500);
    for (const bonus of [Number.NaN, Infinity]) {
      expect(await checkQuota('u1', 'free', { redis: redis(), now: NOW, bonus })).toMatchObject({
        allowed: false,
        reason: 'quota'
      });
    }
    expect(await checkQuota('u1', 'free', { redis: redis(), now: NOW, bonus: -100 })).toMatchObject(
      { allowed: false, reason: 'quota' }
    );
  });

  it('never reads for Enterprise', async () => {
    const r = redis();
    const spy = vi.spyOn(r, 'get');
    expect(await checkQuota('u1', 'enterprise', { redis: r, now: NOW })).toEqual({
      allowed: true,
      used: null,
      remaining: null
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it('fails open on a Redis error or a missing store', async () => {
    expect(await checkQuota('u1', 'free', { redis: redis(true), now: NOW })).toEqual({
      allowed: true,
      used: null,
      remaining: null
    });
    expect(await checkQuota('u1', 'free', { now: NOW })).toMatchObject({ allowed: true });
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('reads a string counter as a number', async () => {
    const r = { get: async (): Promise<string> => '7' } as unknown as Redis;
    expect(await checkQuota('u1', 'free', { redis: r, now: NOW })).toMatchObject({ used: 7 });
  });
});

describe('readUsage', () => {
  it('adds Redis and the Firestore fallback for the month', async () => {
    values.set('usage:u1:2026-12', 40);
    get.mockResolvedValue({ exists: true, data: () => ({ count: 2 }) });
    expect(await readUsage('u1', { redis: redis(), db, now: NOW })).toEqual({
      month: '2026-12',
      used: 42,
      complete: true
    });
    expect(doc).toHaveBeenCalledWith('u1_2026-12');
  });

  it('reads another month on request', async () => {
    values.set('usage:u1:2026-11', 9);
    expect(await readUsage('u1', { redis: redis(), db, month: '2026-11' })).toMatchObject({
      month: '2026-11',
      used: 9
    });
  });

  it('marks the reading incomplete when Redis fails', async () => {
    get.mockResolvedValue({ exists: true, data: () => ({}) });
    expect(await readUsage('u1', { redis: redis(true), db, now: NOW })).toEqual({
      month: '2026-12',
      used: 0,
      complete: false
    });
  });

  it('uses the admin Firestore by default', async () => {
    const { useAdminFirestore } = await import('../../firebase');
    vi.mocked(useAdminFirestore).mockReturnValue(db);
    expect(await readUsage('u1', { now: NOW })).toMatchObject({ used: 0, complete: false });
  });
});
