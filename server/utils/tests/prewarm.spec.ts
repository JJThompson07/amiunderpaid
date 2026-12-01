import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type * as LiveSearchModule from '../liveSearch';

vi.mock('../firebase', () => ({ useAdminFirestore: vi.fn() }));
vi.mock('../reed', () => ({ fetchReedData: vi.fn() }));
vi.mock('../jooble', () => ({ fetchJoobleData: vi.fn() }));
vi.mock('../providerQuota', () => ({ reserveReedCalls: vi.fn() }));
const refreshLiveEntry = vi.fn();
vi.mock('../liveSearch', async (importOriginal) => ({
  ...(await importOriginal<typeof LiveSearchModule>()),
  refreshLiveEntry
}));

const { useAdminFirestore } = await import('../firebase');
const { liveCacheKey, LiveQuotaExhaustedError: quotaExhaustedError } =
  await import('../liveSearch');
const { prewarm, rankDemand } = await import('../prewarm');

const NOW = Date.UTC(2026, 10, 30, 2);
const DAY = 86_400_000;

type History = Record<string, unknown>;
let history: History[];
let caches: Map<string, Record<string, unknown>>;
let query: { where?: unknown[]; select?: string[] };
// when set, cache reads for any search but the first one read wait on it, to interleave workers
let cacheReadGate: Promise<void> | null = null;
let firstReadKey: string | null = null;

const db = {
  collection: (name: string): unknown => ({
    where: (...where: unknown[]): unknown => {
      query.where = where;
      return {
        select: (...fields: string[]): unknown => {
          query.select = fields;
          return {
            get: async (): Promise<unknown> => ({
              docs: history.map((data) => ({ data: (): History => data }))
            })
          };
        }
      };
    },
    doc: (key: string): unknown => ({
      get: async (): Promise<unknown> => {
        firstReadKey ??= key;
        if (key !== firstReadKey) {
          await cacheReadGate;
        }
        const data = caches.get(`${name}/${key}`);
        return { exists: data !== undefined, data: () => data };
      }
    })
  })
} as unknown as Firestore;

const uk = (title: string, extra: History = {}): History => ({
  title,
  country: 'UK',
  location: null,
  schedule: null,
  contract: null,
  ...extra
});

const cachedFor = (title: string, expiresIn: number): void => {
  const key = liveCacheKey({
    country: 'gb',
    title,
    location: '',
    jobType: 'full-time',
    contract: 'permanent',
    category: ''
  });
  caches.set(`market_jobs_cache/${key}`, {
    data: { histogram: {}, mean: 1, count: 1, provider: 'reed' },
    expiresAt: { toMillis: (): number => NOW + expiresIn }
  });
};

const times = (n: number, doc: History): History[] => Array.from({ length: n }, () => doc);

describe('rankDemand', () => {
  beforeEach(() => {
    history = [];
    caches = new Map();
    query = {};
  });

  it('reads only the fields it uses from the last 30 days', async () => {
    await rankDemand(db, 30, NOW);

    expect(query.where).toEqual(['timestamp', '>=', new Date(NOW - 30 * DAY)]);
    expect(query.select).toEqual([
      'title',
      'location',
      'schedule',
      'contract',
      'category',
      'country',
      'timestamp'
    ]);
  });

  it('ranks UK searches by count, normalising defaults, and drops other countries', async () => {
    history = [
      uk('nurse'),
      uk('Nurse ', { schedule: 'full-time', contract: 'permanent' }),
      uk('nurse', { location: 'leeds' }),
      uk('actuary'),
      uk('nurse'),
      { title: 'nurse', country: 'USA' },
      uk('')
    ];

    const ranked = await rankDemand(db, 30, NOW);

    expect(ranked.map((r) => [r.search.title, r.search.location, r.searches])).toEqual([
      ['nurse', '', 3],
      ['nurse', 'leeds', 1],
      ['actuary', '', 1]
    ]);
    expect(ranked[0]!.search).toMatchObject({
      country: 'gb',
      jobType: 'full-time',
      contract: 'permanent'
    });
  });

  it('counts searches that share a cache document as one entry', async () => {
    history = [uk('nurse', { location: 'London' }), uk('nurse', { location: ' london ' })];

    const ranked = await rankDemand(db, 30, NOW);

    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.searches).toBe(2);
  });

  it('keeps a search with a category apart from one without', async () => {
    history = [uk('nurse'), uk('nurse', { category: 'healthcare' })];

    expect((await rankDemand(db, 30, NOW)).map((r) => r.search.category)).toEqual([
      '',
      'healthcare'
    ]);
  });
});

describe('prewarm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    history = [];
    caches = new Map();
    query = {};
    refreshLiveEntry.mockResolvedValue({});
    cacheReadGate = null;
    firstReadKey = null;
  });

  it('refreshes missing and soon-expiring entries, most-searched first, skipping fresh ones', async () => {
    history = [...times(3, uk('nurse')), ...times(2, uk('actuary')), uk('baker'), uk('chef')];
    cachedFor('actuary', 3 * DAY); // fresh past tomorrow
    cachedFor('baker', 12 * 3_600_000); // expires within 24h

    const summary = await prewarm(300, { db, now: NOW });

    expect(summary).toEqual({
      ranked: 4,
      refreshed: 3,
      skippedFresh: 1,
      failed: 0,
      callsSpent: 6,
      stopped: 'done',
      failures: []
    });
    expect(refreshLiveEntry.mock.calls.map(([, search]) => search.title)).toEqual([
      'nurse',
      'baker',
      'chef'
    ]);
    expect(refreshLiveEntry.mock.calls[0]![0]).toBe(db);
  });

  it('stops at the budget: 200 keys and 300 calls refresh at most 150', async () => {
    history = Array.from({ length: 200 }, (_, i) => uk(`role ${i}`));

    const summary = await prewarm(300, { db, now: NOW });

    expect(summary).toMatchObject({ refreshed: 150, callsSpent: 300, stopped: 'budget' });
    expect(refreshLiveEntry).toHaveBeenCalledTimes(150);
  });

  it('stops when the Reed budget refuses, without counting the refused search', async () => {
    history = [...times(2, uk('nurse')), uk('actuary'), uk('baker')];
    refreshLiveEntry.mockResolvedValueOnce({}).mockRejectedValue(new quotaExhaustedError());

    const summary = await prewarm(300, { db, now: NOW });

    expect(summary.stopped).toBe('quota');
    expect(summary.refreshed).toBe(1);
    expect(summary.callsSpent).toBe(2);
  });

  // The first worker's refresh is refused while the other two are still reading the cache
  const refusedWhileOthersRead = (onRefusal: () => void = () => undefined): void => {
    let openGate!: () => void;
    cacheReadGate = new Promise((resolve) => (openGate = resolve));
    refreshLiveEntry.mockImplementation(async () => {
      onRefusal();
      // the other reads finish only after this refusal has been handled
      setTimeout(openGate, 0);
      throw new quotaExhaustedError();
    });
  };

  it('refreshes nothing more once another worker hits the quota mid-read', async () => {
    history = [uk('nurse'), uk('actuary'), uk('baker')];
    refusedWhileOthersRead();

    const summary = await prewarm(300, { db, now: NOW });

    expect(refreshLiveEntry).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({ stopped: 'quota', callsSpent: 0 });
  });

  it('keeps the first stop reason when a later worker runs into the time limit', async () => {
    history = [uk('nurse'), uk('actuary'), uk('baker')];
    let t = NOW;
    // time runs out right after the first refusal
    refusedWhileOthersRead(() => (t += 10 * 60_000));

    const summary = await prewarm(300, { db, now: NOW, clock: () => t, timeLimitMs: 60_000 });

    expect(summary.stopped).toBe('quota');
  });

  it('carries on past a provider error, listing it redacted', async () => {
    history = [...times(2, uk('nurse')), uk('actuary')];
    refreshLiveEntry
      .mockRejectedValueOnce(new Error('GET https://x/search?api_key=hunter2 500'))
      .mockResolvedValue({});

    const summary = await prewarm(300, { db, now: NOW });

    expect(summary).toMatchObject({ refreshed: 1, failed: 1, callsSpent: 4, stopped: 'done' });
    expect(summary.failures).toHaveLength(1);
    expect(summary.failures[0]).toMatch(/^nurse \/ UK: /);
    expect(summary.failures[0]).not.toContain('hunter2');
  });

  it('lists at most 10 failures, including non-Error values', async () => {
    history = Array.from({ length: 12 }, (_, i) => uk(`role ${i}`, { location: 'leeds' }));
    refreshLiveEntry.mockRejectedValue('boom');

    const summary = await prewarm(300, { db, now: NOW });

    expect(summary.failed).toBe(12);
    expect(summary.failures).toHaveLength(10);
    expect(summary.failures[0]).toMatch(/ \/ leeds: boom$/);
  });

  it('stops itself at the time limit', async () => {
    history = Array.from({ length: 20 }, (_, i) => uk(`role ${i}`));
    let t = NOW;
    const clock = (): number => (t += 30_000);

    const summary = await prewarm(300, { db, now: NOW, clock, timeLimitMs: 240_000 });

    expect(summary.stopped).toBe('time');
    expect(summary.refreshed).toBeLessThan(20);
  });

  it('defaults to the admin Firestore and the wall clock', async () => {
    vi.mocked(useAdminFirestore).mockReturnValue(db);

    await expect(prewarm(300)).resolves.toMatchObject({ ranked: 0, stopped: 'done' });
  });
});
