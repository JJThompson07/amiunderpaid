import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Data } from '../../../../shared/utils/tests/fixtures/fakeFirestore';
import { DEFAULT_TOOL_COSTS } from '../../../../shared/utils/credits';
import type { Firestore } from 'firebase-admin/firestore';
import { fakeDb } from '../../../../shared/utils/tests/fixtures/fakeFirestore';

vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);
const { fallbackDb } = vi.hoisted(() => ({ fallbackDb: { current: null as unknown } }));
vi.mock('../../firebase', () => ({ useAdminFirestore: (): unknown => fallbackDb.current }));

const {
  CREDIT_PRICES_CACHE_TTL_MS,
  clearToolCreditPricesCache,
  getCreditPricesDoc,
  getToolCreditCost,
  getToolCreditPrices,
  getUpcomingToolCreditPrices,
  listCreditPriceHistory,
  updateToolCreditPrices
} = await import('../creditPrices');

const DOC = 'consumer_tool_settings/credit_prices';
const ADMIN = { uid: 'admin_1', email: 'admin@example.com' };
// 15:00 on 31 Dec 2026, UK winter time: the next midnight is 00:00 UTC on 1 Jan
const NOW = new Date('2026-12-31T15:00:00Z');
const MIDNIGHT = '2027-01-01T00:00:00.000Z';
const AFTER = new Date('2027-01-01T00:00:01Z');

const history = (docs: Map<string, Data>): Data[] =>
  [...docs.entries()]
    .filter(([path]) => path.startsWith(`${DOC}/history/`))
    .map(([, data]) => data);

beforeEach(() => {
  clearToolCreditPricesCache();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('reading the prices', () => {
  it("doesn't cache a read that started before the cache was cleared", async () => {
    const { promise: gate, resolve: release } = Promise.withResolvers<undefined>();
    const docs = [{ prices: { define_your_path: { costs: 2 } } }, { prices: {} }];
    const get = vi.fn(async () => {
      const data = docs.shift();
      if (get.mock.calls.length === 1) {
        await gate;
      }
      return { exists: true, data: (): unknown => data };
    });
    const db = {
      collection: (): unknown => ({ doc: (): unknown => ({ get }) })
    } as unknown as Firestore;
    // a read in flight while an admin saves and clears the cache
    const before = getToolCreditPrices({ db, now: NOW });
    clearToolCreditPricesCache();
    release(undefined);
    expect((await before).define_your_path).toBe(2);
    // the next read goes back to the store rather than the old doc
    expect((await getToolCreditPrices({ db, now: NOW })).define_your_path).toBe(1);
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('uses the defaults when nothing is saved', async () => {
    const { db } = fakeDb();
    expect(await getToolCreditPrices({ db, now: NOW })).toEqual(DEFAULT_TOOL_COSTS);
    expect(await getToolCreditCost('cv_reread', 'deepest', { db, now: NOW })).toBe(3);
    expect(await getUpcomingToolCreditPrices({ db, now: NOW })).toEqual({});
  });

  it('fills a tool or depth that is missing or broken from the defaults', async () => {
    const { db } = fakeDb(
      new Map([
        [DOC, { prices: { define_your_path: { costs: 2 }, cv_reread: { costs: { base: 2 } } } }]
      ])
    );
    const prices = await getToolCreditPrices({ db, now: NOW });
    expect(prices.define_your_path).toBe(2);
    expect(prices.cv_reread).toEqual({ base: 1, deeper: 2, deepest: 3 });
  });

  it('caches the doc for 60 seconds and switches a pending price at midnight from the cache', async () => {
    const docs = new Map<string, Data>([
      [DOC, { prices: { define_your_path: { costs: 1, pending: { costs: 3, from: MIDNIGHT } } } }]
    ]);
    const { db } = fakeDb(docs);
    const before = new Date('2026-12-31T23:59:30Z');
    expect(await getToolCreditCost('define_your_path', null, { db, now: before })).toBe(1);
    docs.delete(DOC);
    // still cached 31 s later, and the pending price has started
    expect(
      await getToolCreditCost('define_your_path', null, {
        db,
        now: new Date(before.getTime() + 31_000)
      })
    ).toBe(3);
    // expired: the doc is read again (and is now gone)
    expect(
      await getToolCreditCost('define_your_path', null, {
        db,
        now: new Date(before.getTime() + CREDIT_PRICES_CACHE_TTL_MS)
      })
    ).toBe(1);
  });

  it('fails with an opaque 503 when the doc cannot be read, and never caches the failure', async () => {
    const { db } = fakeDb();
    const broken = {
      collection: (): object => ({
        doc: (): object => ({ get: () => Promise.reject(new Error('deadline exceeded')) })
      })
    } as unknown as Firestore;
    await expect(getToolCreditPrices({ db: broken, now: NOW })).rejects.toMatchObject({
      statusCode: 503,
      statusMessage: 'Credits are temporarily unavailable.'
    });
    expect(await getToolCreditPrices({ db, now: NOW })).toEqual(DEFAULT_TOOL_COSTS);
  });

  it('reads the default database when given none', async () => {
    fallbackDb.current = fakeDb(
      new Map([[DOC, { prices: { define_your_path: { costs: 4 } } }]])
    ).db;
    expect(await getCreditPricesDoc()).toEqual({ prices: { define_your_path: { costs: 4 } } });
  });
});

describe('updateToolCreditPrices', () => {
  it('saves a price from the next UK midnight, keeping the current one until then', async () => {
    const { db, docs } = fakeDb();
    const result = await updateToolCreditPrices(
      {
        prices: { cv_reread: { base: 1, deeper: 3, deepest: 4 }, define_your_path: 2 },
        cancel: []
      },
      ADMIN,
      { db, now: NOW }
    );
    expect(result).toEqual({ effectiveFrom: MIDNIGHT });
    expect(await getToolCreditCost('cv_reread', 'deeper', { db, now: NOW })).toBe(2);
    expect(await getToolCreditCost('cv_reread', 'deeper', { db, now: AFTER })).toBe(3);
    expect(await getToolCreditCost('define_your_path', null, { db, now: AFTER })).toBe(2);
    expect(await getUpcomingToolCreditPrices({ db, now: NOW })).toEqual({
      cv_reread: { costs: { base: 1, deeper: 3, deepest: 4 }, from: MIDNIGHT },
      define_your_path: { costs: 2, from: MIDNIGHT }
    });
    expect(docs.get(DOC)).toMatchObject({ updatedByUid: 'admin_1' });
    expect(history(docs)).toEqual([
      {
        changedAt: NOW.toISOString(),
        adminUid: 'admin_1',
        adminEmail: 'admin@example.com',
        effectiveFrom: MIDNIGHT,
        kind: 'scheduled',
        changes: [
          { toolId: 'cv_reread', depth: 'deeper', previousCost: 2, newCost: 3 },
          { toolId: 'cv_reread', depth: 'deepest', previousCost: 3, newCost: 4 },
          { toolId: 'define_your_path', depth: null, previousCost: 1, newCost: 2 }
        ]
      }
    ]);
  });

  it('saves a path plan price by length, each changed part in the history (paths-dive-length)', async () => {
    const { db, docs } = fakeDb();
    expect(await getToolCreditCost('define_your_path_dive', 12, { db, now: NOW })).toBe(4);
    await updateToolCreditPrices(
      {
        prices: { define_your_path_dive: { base: 3, baseMoves: 5, stepMoves: 5, step: 2 } },
        cancel: []
      },
      ADMIN,
      { db, now: NOW }
    );
    expect(await getToolCreditCost('define_your_path_dive', 12, { db, now: NOW })).toBe(4);
    expect(await getToolCreditCost('define_your_path_dive', 12, { db, now: AFTER })).toBe(7);
    expect(history(docs)[0]!.changes).toEqual([
      { toolId: 'define_your_path_dive', depth: null, part: 'base', previousCost: 2, newCost: 3 },
      { toolId: 'define_your_path_dive', depth: null, part: 'step', previousCost: 1, newCost: 2 }
    ]);
    clearToolCreditPricesCache();
    // only the step changes: one entry
    await updateToolCreditPrices(
      {
        prices: { define_your_path_dive: { base: 2, baseMoves: 5, stepMoves: 5, step: 3 } },
        cancel: []
      },
      ADMIN,
      { db, now: NOW }
    );
    expect(history(docs).map((entry) => entry.changes)).toContainEqual([
      { toolId: 'define_your_path_dive', depth: null, part: 'step', previousCost: 1, newCost: 3 }
    ]);
  });

  it('starts a summer save at 23:00 UTC, midnight UK time', async () => {
    const { db } = fakeDb();
    const result = await updateToolCreditPrices(
      { prices: { define_your_path: 2 }, cancel: [] },
      ADMIN,
      { db, now: new Date('2027-07-10T12:00:00Z') }
    );
    expect(result.effectiveFrom).toBe('2027-07-10T23:00:00.000Z');
  });

  it('folds a started price into the saved one, keeps an offer price, and replaces a pending edit', async () => {
    const { db, docs } = fakeDb(
      new Map([
        [
          DOC,
          {
            prices: {
              define_your_path: {
                costs: 1,
                pending: { costs: 2, from: '2026-12-31T00:00:00.000Z' },
                promo: { costs: 1, endsAt: '2027-02-01T00:00:00.000Z' }
              },
              make_your_case: {
                pending: { costs: { base: 9, deeper: 9, deepest: 9 }, from: MIDNIGHT }
              }
            }
          }
        ]
      ])
    );
    await updateToolCreditPrices(
      { prices: { make_your_case: { base: 11, deeper: 12, deepest: 15 } }, cancel: [] },
      ADMIN,
      { db, now: NOW }
    );
    const prices = (docs.get(DOC) as { prices: Record<string, Data> }).prices;
    expect(prices.define_your_path).toEqual({
      costs: 2,
      pending: null,
      promo: { costs: 1, endsAt: '2027-02-01T00:00:00.000Z' }
    });
    expect(prices.make_your_case).toEqual({
      pending: { costs: { base: 11, deeper: 12, deepest: 15 }, from: MIDNIGHT }
    });
  });

  it('cancels a pending price, and saving the price in force cancels one too', async () => {
    const { db, docs } = fakeDb(
      new Map([
        [
          DOC,
          {
            prices: {
              define_your_path: { pending: { costs: 3, from: MIDNIGHT } },
              cv_reread: { pending: { costs: { base: 2, deeper: 2, deepest: 3 }, from: MIDNIGHT } }
            }
          }
        ]
      ])
    );
    const result = await updateToolCreditPrices(
      {
        prices: { cv_reread: { base: 1, deeper: 2, deepest: 3 } },
        cancel: ['define_your_path', 'make_your_case']
      },
      ADMIN,
      { db, now: NOW }
    );
    expect(result).toEqual({ effectiveFrom: null });
    expect(await getUpcomingToolCreditPrices({ db, now: NOW })).toEqual({});
    expect(await getToolCreditCost('define_your_path', null, { db, now: AFTER })).toBe(1);
    expect(history(docs)).toEqual([
      expect.objectContaining({
        kind: 'cancelled',
        effectiveFrom: null,
        changes: [
          // the price set back to the one in force is a cancel, recorded with the Cancel button's
          { toolId: 'cv_reread', depth: 'base', previousCost: 1, newCost: 2 },
          { toolId: 'define_your_path', depth: null, previousCost: 1, newCost: 3 }
        ]
      })
    ]);
  });

  it('writes to the default database when given none', async () => {
    const store = fakeDb();
    fallbackDb.current = store.db;
    await updateToolCreditPrices({ prices: { define_your_path: 5 }, cancel: [] }, ADMIN);
    expect(store.docs.has(DOC)).toBe(true);
  });
});

describe('listCreditPriceHistory', () => {
  it('lists the latest changes first, without the admin uid', async () => {
    const { db } = fakeDb(
      new Map<string, Data>([
        [
          `${DOC}/history/a`,
          {
            changedAt: '2026-12-30T10:00:00.000Z',
            adminUid: 'admin_1',
            adminEmail: 'admin@example.com',
            effectiveFrom: '2026-12-31T00:00:00.000Z',
            kind: 'scheduled',
            changes: [{ toolId: 'define_your_path', depth: null, previousCost: 1, newCost: 2 }]
          }
        ],
        [`${DOC}/history/b`, { changedAt: '2026-12-31T10:00:00.000Z', kind: 'cancelled' }]
      ])
    );
    const entries = await listCreditPriceHistory({ db });
    expect(entries.map((entry) => entry.id)).toEqual(['b', 'a']);
    expect(entries[0]).toEqual({
      id: 'b',
      changedAt: '2026-12-31T10:00:00.000Z',
      adminEmail: null,
      effectiveFrom: null,
      kind: 'cancelled',
      changes: []
    });
    expect(entries[1]).not.toHaveProperty('adminUid');
    expect(entries[1]?.kind).toBe('scheduled');
  });

  it('reads the default database when given none, with a doc missing its time', async () => {
    fallbackDb.current = fakeDb(new Map([[`${DOC}/history/x`, {}]])).db;
    expect((await listCreditPriceHistory())[0]?.changedAt).toBe('');
  });
});
