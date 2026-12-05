import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('../firebase', () => ({ useAdminFirestore: vi.fn() }));
// A Redis pipeline fake over a counter map, for the visitor share; null means Redis is down
const redisCounters = new Map<string, number>();
let redisUp = true;
vi.mock('../api/redis', () => ({
  getRedis: (): unknown => {
    if (!redisUp) {
      return null;
    }
    const ops: (() => number)[] = [];
    const pipeline = {
      incr: (key: string): unknown => {
        ops.push(() => {
          const next = (redisCounters.get(key) ?? 0) + 1;
          redisCounters.set(key, next);
          return next;
        });
        return pipeline;
      },
      expire: (): unknown => {
        ops.push(() => 1);
        return pipeline;
      },
      exec: async (): Promise<number[]> => ops.map((op) => op())
    };
    return { pipeline: (): unknown => pipeline };
  }
}));

let mockConfig: Record<string, unknown>;
vi.stubGlobal('useRuntimeConfig', () => mockConfig);

const {
  getReedUsage,
  prewarmCallBudget,
  reedBudget,
  reedVisitorDailySearches,
  reserveReedCalls,
  reserveVisitorSearch
} = await import('../providerQuota');

type Usage = { month?: number; days?: Record<string, number> };
let store: Map<string, Usage>;
let failTransaction: Error | null;

const db = {
  collection: (name: string): unknown => ({
    doc: (id: string): unknown => ({
      path: `${name}/${id}`,
      get: async (): Promise<unknown> => {
        const data = store.get(`${name}/${id}`);
        return { exists: data !== undefined, data: () => data };
      }
    })
  }),
  runTransaction: async <T>(
    fn: (tx: {
      get: (ref: { path: string }) => Promise<unknown>;
      set: (ref: { path: string }, data: Usage, options: { merge: boolean }) => void;
    }) => Promise<T>
  ): Promise<T> => {
    if (failTransaction) {
      throw failTransaction;
    }
    return fn({
      get: async (ref) => {
        const data = store.get(ref.path);
        return { exists: data !== undefined, data: () => data };
      },
      set: (ref, data) => {
        const prev = store.get(ref.path) ?? {};
        store.set(ref.path, { ...prev, ...data, days: { ...prev.days, ...data.days } });
      }
    });
  }
} as unknown as Firestore;

const NOV_30 = new Date('2026-11-30T23:30:00Z');
const DOC = 'provider_usage/reed-2026-11';

describe('providerQuota', () => {
  beforeEach(() => {
    store = new Map();
    failTransaction = null;
    mockConfig = { reedDailyCallCap: 1000, reedMonthlyCallCap: 30000, reedCallReserve: 50 };
    delete process.env.E2E;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.E2E;
  });

  it('reserves under both caps and counts the calls', async () => {
    store.set(DOC, { month: 100, days: { '30': 10 } });

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(true);
    expect(store.get(DOC)).toEqual({ month: 102, days: { '30': 12 } });
  });

  it('refuses when the day would go past the cap minus the reserve (960 used, cap 1,000)', async () => {
    store.set(DOC, { month: 960, days: { '30': 960 } });

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(false);
    expect(store.get(DOC)).toEqual({ month: 960, days: { '30': 960 } });
  });

  it('allows exactly up to the cap minus the reserve', async () => {
    store.set(DOC, { month: 948, days: { '30': 948 } });

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(true);
    expect(store.get(DOC)?.days?.['30']).toBe(950);
  });

  it('refuses when the month would go past its cap minus the reserve', async () => {
    store.set(DOC, { month: 29950, days: { '30': 0 } });

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(false);
  });

  it('starts a new day field on a new UTC day, keeping earlier days', async () => {
    store.set(DOC, { month: 500, days: { '29': 500 } });

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(true);
    expect(store.get(DOC)).toEqual({ month: 502, days: { '29': 500, '30': 2 } });
  });

  it('starts a new document in a new month', async () => {
    store.set(DOC, { month: 29000, days: { '30': 900 } });

    expect(await reserveReedCalls(2, new Date('2026-12-01T00:00:01Z'), db)).toBe(true);
    expect(store.get('provider_usage/reed-2026-12')).toEqual({ month: 2, days: { '01': 2 } });
    expect(store.get(DOC)?.month).toBe(29000);
  });

  it('fails closed and logs when the transaction errors', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    failTransaction = new Error('ABORTED: contention');

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('refusing'),
      'ABORTED: contention'
    );
  });

  it('logs a non-Error rejection as text', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    failTransaction = 'boom' as unknown as Error;

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.any(String), 'boom');
  });

  it('counts nothing under e2e, where Reed is mocked', async () => {
    process.env.E2E = 'true';
    failTransaction = new Error('should not be reached');

    expect(await reserveReedCalls(2, NOV_30, db)).toBe(true);
    expect(store.size).toBe(0);
  });

  it('reads the current usage with the budget', async () => {
    store.set(DOC, { month: 300, days: { '30': 120 } });

    expect(await getReedUsage(NOV_30, db)).toEqual({
      dailyCap: 1000,
      monthlyCap: 30000,
      reserve: 50,
      docId: 'reed-2026-11',
      day: '30',
      today: 120,
      month: 300
    });
  });

  it('reads zero usage before the first call of the month', async () => {
    const usage = await getReedUsage(NOV_30, db);

    expect([usage.today, usage.month]).toEqual([0, 0]);
  });

  it('falls back to the default budget for missing or invalid config', () => {
    expect(reedBudget({ reedDailyCallCap: 'x', reedCallReserve: -1 })).toEqual({
      dailyCap: 1000,
      monthlyCap: 30000,
      reserve: 50
    });
    // a blank env var is unset, not zero
    expect(reedBudget({ reedCallReserve: ' ', reedMonthlyCallCap: '' })).toEqual({
      dailyCap: 1000,
      monthlyCap: 30000,
      reserve: 50
    });
    expect(reedBudget({ reedDailyCallCap: '200', reedCallReserve: 0 })).toEqual({
      dailyCap: 200,
      monthlyCap: 30000,
      reserve: 0
    });
  });

  it.each([
    [undefined, 300],
    ['', 300],
    ['  ', 300],
    ['lots', 300],
    [-5, 300],
    ['120', 120],
    [0, 0]
  ])('reads a pre-warm budget of %j as %i', (value, expected) => {
    expect(prewarmCallBudget({ reedPrewarmCallBudget: value })).toBe(expected);
  });
});

describe('reserveVisitorSearch', () => {
  const NOON = new Date('2026-11-30T12:00:00Z');

  beforeEach(() => {
    mockConfig = {};
    redisCounters.clear();
    redisUp = true;
    delete process.env.E2E;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows a visitor 25 fresh searches a UTC day, then refuses', async () => {
    for (let i = 0; i < 25; i++) {
      expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(true);
    }
    expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(false);
    // another visitor has their own share, and the next UTC day starts afresh
    expect(await reserveVisitorSearch('5.6.7.8', NOON)).toBe(true);
    expect(await reserveVisitorSearch('1.2.3.4', new Date('2026-12-01T00:00:01Z'))).toBe(true);
  });

  it('lets every visitor through while Redis is down (the shared cap still holds)', async () => {
    redisUp = false;
    mockConfig = { reedVisitorDailySearches: 1 };

    expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(true);
    expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(true);
  });

  it('takes its allowance from runtimeConfig', async () => {
    mockConfig = { reedVisitorDailySearches: 1 };

    expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(true);
    expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(false);
  });

  it('counts nothing under e2e, where Reed is mocked', async () => {
    process.env.E2E = 'true';
    mockConfig = { reedVisitorDailySearches: 1 };

    expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(true);
    expect(await reserveVisitorSearch('1.2.3.4', NOON)).toBe(true);
  });

  it.each([
    [undefined, 25],
    ['', 25],
    ['  ', 25],
    [0, 25],
    ['10', 10],
    [3, 3]
  ])('reads an allowance of %j as %i', (value, expected) => {
    expect(reedVisitorDailySearches({ reedVisitorDailySearches: value })).toBe(expected);
  });
});
