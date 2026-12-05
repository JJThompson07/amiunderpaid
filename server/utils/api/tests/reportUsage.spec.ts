import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { Redis } from '@upstash/redis';
import type Stripe from 'stripe';

const DELETE = Symbol('delete');
vi.mock('firebase-admin/firestore', () => ({ FieldValue: { delete: (): symbol => DELETE } }));

const {
  CLAIM_TTL_MS,
  closedMonth,
  isDuplicateMeterEvent,
  monthsToReport,
  reportEndedMonth,
  reportUsage
} = await import('../reportUsage');

// 2026-12-15T10:05Z: mid-month, no tail
const MID = Date.UTC(2026, 11, 15, 10, 5);
// 2027-01-01T10:05Z: inside December's 48-hour tail
const TAIL = Date.UTC(2027, 0, 1, 10, 5);
// 2027-01-03T00:05Z: after the tail
const AFTER_TAIL = Date.UTC(2027, 0, 3, 0, 5);

// --- an in-memory Firestore -----------------------------------------------------------------
type Doc = Record<string, unknown>;
const store = new Map<string, Doc>();
const failUpdatesFor = new Set<string>();
let failGetAll = false;
let failFallbackQuery = false;

const snap = (path: string): Record<string, unknown> => ({
  id: path.split('/')[1],
  ref: { path },
  exists: store.has(path),
  data: (): Doc | undefined => store.get(path)
});

const applyPatch = (path: string, patch: Doc): void => {
  if (failUpdatesFor.has(path)) {
    throw new Error('firestore write failed');
  }
  let doc = structuredClone(store.get(path) ?? {});
  for (const [field, value] of Object.entries(patch)) {
    if (!field.includes('.')) {
      // a top-level field: set it, or drop it for FieldValue.delete()
      doc = Object.fromEntries([
        ...Object.entries(doc).filter(([k]) => k !== field),
        ...(value === DELETE ? [] : [[field, value]])
      ]);
      continue;
    }
    const [map, key] = field.split('.') as [string, string];
    const inner = Object.entries((doc[map] as Doc | undefined) ?? {}).filter(([k]) => k !== key);
    doc[map] = Object.fromEntries(value === DELETE ? inner : [...inner, [key, value]]);
  }
  store.set(path, doc);
};

const deleted: string[] = [];
const batchSizes: number[] = [];
const db = {
  collection: (name: string): unknown => ({
    doc: (id: string): unknown => ({
      path: `${name}/${id}`,
      get: async (): Promise<unknown> => snap(`${name}/${id}`),
      update: async (patch: Doc): Promise<void> => applyPatch(`${name}/${id}`, patch)
    }),
    where: (field: string, op: string, value: unknown): unknown => ({
      get: async (): Promise<Record<string, unknown>> => {
        if (name === 'api_usage_fallback' && failFallbackQuery) {
          throw new Error('query failed');
        }
        const docs = [...store.keys()]
          .filter((path) => path.startsWith(`${name}/`))
          .filter((path) => {
            const actual = store.get(path)![field];
            if (op === 'in') {
              return (value as unknown[]).includes(actual);
            }
            if (op === '==') {
              return actual === value;
            }
            return actual !== undefined && String(actual) <= String(value);
          })
          .map(snap);
        return { docs, empty: docs.length === 0, size: docs.length };
      }
    })
  }),
  // reads see the store as it is; updates land when the function resolves
  runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
    const staged: [string, Doc][] = [];
    const result = await fn({
      get: async ({ path }: { path: string }): Promise<unknown> => snap(path),
      update: ({ path }: { path: string }, patch: Doc): void => {
        staged.push([path, patch]);
      }
    });
    for (const [path, patch] of staged) {
      applyPatch(path, patch);
    }
    return result;
  },
  getAll: async (...refs: { path: string }[]): Promise<unknown[]> => {
    if (failGetAll) {
      throw new Error('getAll failed');
    }
    return refs.map(({ path }) => snap(path));
  },
  batch: () => {
    const paths: string[] = [];
    const updates: [string, Doc][] = [];
    return {
      delete: (ref: { path: string }): void => {
        paths.push(ref.path);
      },
      update: (ref: { path: string }, patch: Doc): void => {
        updates.push([ref.path, patch]);
      },
      commit: async (): Promise<void> => {
        batchSizes.push(paths.length + updates.length);
        // all or nothing, like a real batch
        for (const [path] of updates) {
          if (failUpdatesFor.has(path)) {
            throw new Error('firestore write failed');
          }
        }
        for (const path of paths) {
          store.delete(path);
          deleted.push(path);
        }
        for (const [path, patch] of updates) {
          applyPatch(path, patch);
        }
      }
    };
  }
} as unknown as Firestore;

// --- Redis and Stripe fakes ---------------------------------------------------------------------
const counters = new Map<string, number>();
const mget = vi.fn(async (...keys: string[]) => keys.map((key) => counters.get(key) ?? null));
const redis = { mget } as unknown as Redis;

const meterEventsCreate = vi.fn();
const stripe = { billing: { meterEvents: { create: meterEventsCreate } } } as unknown as Stripe;

const account = (uid: string, data: Doc): void => {
  store.set(`api_accounts/${uid}`, { stripeCustomerId: `cus_${uid}`, ...data });
};
const run = (now = MID, overrides: { redis?: Redis | null } = {}): ReturnType<typeof reportUsage> =>
  reportUsage({ db, redis: overrides.redis === undefined ? redis : overrides.redis, stripe, now });

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  counters.clear();
  failUpdatesFor.clear();
  deleted.length = 0;
  batchSizes.length = 0;
  failGetAll = false;
  failFallbackQuery = false;
  meterEventsCreate.mockResolvedValue({});
});

describe('months', () => {
  it('reports the previous month during its 48-hour tail only', () => {
    expect(monthsToReport(MID)).toEqual(['2026-12']);
    expect(monthsToReport(TAIL)).toEqual(['2026-12', '2027-01']);
    expect(monthsToReport(AFTER_TAIL)).toEqual(['2027-01']);
    expect(closedMonth(TAIL)).toBeNull();
    expect(closedMonth(AFTER_TAIL)).toBe('2026-12');
  });

  it('recognises a duplicate meter event by code or message', () => {
    expect(isDuplicateMeterEvent({ code: 'resource_already_exists' })).toBe(true);
    expect(
      isDuplicateMeterEvent(new Error('An event already exists with identifier u1-2026-12-5.'))
    ).toBe(true);
    expect(isDuplicateMeterEvent(new Error('rate limited'))).toBe(false);
    expect(isDuplicateMeterEvent(null)).toBe(false);
  });
});

describe('reportUsage', () => {
  it('sends nothing for an account under its allowance', async () => {
    account('u1', { plan: 'hobby_5k' });
    counters.set('usage:u1:2026-12', 4_999);
    expect(await run()).toMatchObject({ accounts: 1, sent: 0, failures: [] });
    expect(meterEventsCreate).not.toHaveBeenCalled();
  });

  it('sends the overage with an identifier fixed by the cumulative figure', async () => {
    account('u1', { plan: 'hobby_5k' });
    counters.set('usage:u1:2026-12', 5_250);
    expect(await run()).toMatchObject({ sent: 1, failures: [] });
    expect(meterEventsCreate).toHaveBeenCalledWith({
      event_name: 'bmr_api_request',
      payload: { stripe_customer_id: 'cus_u1', value: '250' },
      identifier: 'u1-2026-12-250',
      timestamp: Math.floor(MID / 1000)
    });
    expect(store.get('api_accounts/u1')).toMatchObject({
      reportedOverage: { '2026-12': 250 },
      pendingOverage: {},
      pendingClaimedAt: {},
      monthlyAllowance: { '2026-12': 5_000 }
    });
  });

  it('sends only the delta on the next run, and nothing when the count is unchanged', async () => {
    account('u1', { plan: 'hobby_5k' });
    counters.set('usage:u1:2026-12', 5_250);
    await run();
    await run();
    expect(meterEventsCreate).toHaveBeenCalledTimes(1);

    counters.set('usage:u1:2026-12', 5_400);
    await run();
    expect(meterEventsCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({
        payload: { stripe_customer_id: 'cus_u1', value: '150' },
        identifier: 'u1-2026-12-400'
      })
    );
  });

  it('counts a duplicate rejection as delivered', async () => {
    account('u1', { plan: 'hobby_5k' });
    counters.set('usage:u1:2026-12', 5_100);
    meterEventsCreate.mockRejectedValue(
      Object.assign(new Error('An event already exists with identifier u1-2026-12-100.'), {
        type: 'StripeInvalidRequestError'
      })
    );
    expect(await run()).toMatchObject({ sent: 1, failures: [] });
    expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 100 } });
  });

  it('re-sends the same event after a run died between Stripe and the reported write', async () => {
    account('u1', {
      plan: 'hobby_5k',
      reportedOverage: { '2026-12': 100 },
      pendingOverage: { '2026-12': 300 }
    });
    counters.set('usage:u1:2026-12', 5_300);
    expect(await run()).toMatchObject({ sent: 1, failures: [] });
    expect(meterEventsCreate).toHaveBeenCalledTimes(1);
    expect(meterEventsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        identifier: 'u1-2026-12-300',
        payload: { stripe_customer_id: 'cus_u1', value: '200' }
      })
    );
    expect(store.get('api_accounts/u1')).toMatchObject({
      reportedOverage: { '2026-12': 300 },
      pendingOverage: {}
    });
  });

  it('clears a stale pending figure that was already reported', async () => {
    account('u1', {
      plan: 'hobby_5k',
      reportedOverage: { '2026-12': 300 },
      pendingOverage: { '2026-12': 300 }
    });
    counters.set('usage:u1:2026-12', 5_300);
    await run();
    expect(meterEventsCreate).not.toHaveBeenCalled();
    expect(store.get('api_accounts/u1')).toMatchObject({ pendingOverage: {} });
  });

  it('sends nothing, and credits nothing, after an upgrade lowers the overage', async () => {
    account('u1', { plan: 'hobby_15k', reportedOverage: { '2026-12': 2_000 } });
    counters.set('usage:u1:2026-12', 7_000);
    expect(await run()).toMatchObject({ sent: 0, failures: [] });
    expect(meterEventsCreate).not.toHaveBeenCalled();
    expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 2_000 } });
  });

  it('reports the previous month within its 48-hour tail and not after', async () => {
    account('u1', { plan: 'hobby_5k' });
    counters.set('usage:u1:2026-12', 5_010);
    counters.set('usage:u1:2027-01', 10);
    await run(TAIL);
    expect(meterEventsCreate).toHaveBeenCalledTimes(1);
    expect(meterEventsCreate.mock.calls[0]![0].identifier).toBe('u1-2026-12-10');

    counters.set('usage:u1:2026-12', 5_020);
    await run(AFTER_TAIL);
    expect(meterEventsCreate).toHaveBeenCalledTimes(1);
  });

  describe('overlapping runs', () => {
    it('skips an account-month another run has claimed', async () => {
      account('u1', {
        plan: 'hobby_5k',
        reportedOverage: { '2026-12': 100 },
        pendingOverage: { '2026-12': 250 },
        pendingClaimedAt: { '2026-12': MID - 60_000 }
      });
      counters.set('usage:u1:2026-12', 5_300);
      expect(await run()).toMatchObject({ sent: 0, failures: [] });
      expect(meterEventsCreate).not.toHaveBeenCalled();
      expect(store.get('api_accounts/u1')).toMatchObject({
        reportedOverage: { '2026-12': 100 },
        pendingOverage: { '2026-12': 250 }
      });
    });

    it("re-sends an expired claim's figure, then the newer overage", async () => {
      account('u1', {
        plan: 'hobby_5k',
        reportedOverage: { '2026-12': 100 },
        pendingOverage: { '2026-12': 250 },
        pendingClaimedAt: { '2026-12': MID - CLAIM_TTL_MS }
      });
      counters.set('usage:u1:2026-12', 5_300);
      expect(await run()).toMatchObject({ sent: 2, failures: [] });
      expect(meterEventsCreate.mock.calls.map(([e]) => [e.identifier, e.payload.value])).toEqual([
        ['u1-2026-12-250', '150'],
        ['u1-2026-12-300', '50']
      ]);
      expect(store.get('api_accounts/u1')).toMatchObject({
        reportedOverage: { '2026-12': 300 },
        pendingOverage: {}
      });
    });

    it('never lowers the reported figure when a slower run settles last', async () => {
      account('u1', { plan: 'hobby_5k' });
      counters.set('usage:u1:2026-12', 5_250);
      // another run reports 300 while this one is talking to Stripe
      meterEventsCreate.mockImplementationOnce(async () => {
        const doc = store.get('api_accounts/u1')!;
        store.set('api_accounts/u1', { ...doc, reportedOverage: { '2026-12': 300 } });
        return {};
      });
      await run();
      expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 300 } });
    });

    it('leaves the account alone when a faster run already settled a higher figure', async () => {
      account('u1', { plan: 'hobby_5k' });
      counters.set('usage:u1:2026-12', 5_250);
      let settled: Doc | undefined;
      // another run reports 300 and clears its claim while this one is talking to Stripe
      meterEventsCreate.mockImplementationOnce(async () => {
        const doc = store.get('api_accounts/u1')!;
        settled = {
          ...doc,
          reportedOverage: { '2026-12': 300 },
          pendingOverage: {},
          pendingClaimedAt: {}
        };
        store.set('api_accounts/u1', settled);
        return {};
      });
      await run();
      expect(store.get('api_accounts/u1')).toBe(settled);
    });
  });

  describe("the previous month's tail", () => {
    it("bills it against that month's allowance after a downgrade on the 1st", async () => {
      // 40,000 used on Team 50k in December, then a downgrade to Hobby 5k on 1 January
      account('u1', { plan: 'hobby_5k', monthlyAllowance: { '2026-12': 50_000 } });
      counters.set('usage:u1:2026-12', 40_000);
      expect(await run(TAIL)).toMatchObject({ sent: 0 });
      expect(meterEventsCreate).not.toHaveBeenCalled();
      // January is on the new level
      expect(store.get('api_accounts/u1')).toMatchObject({
        monthlyAllowance: { '2026-12': 50_000, '2027-01': 5_000 }
      });
    });

    it("stamps the tail's events inside that month", async () => {
      account('u1', { plan: 'hobby_5k', monthlyAllowance: { '2026-12': 5_000 } });
      counters.set('usage:u1:2026-12', 5_010);
      await run(TAIL);
      expect(meterEventsCreate.mock.calls[0]![0].timestamp).toBe(
        Math.floor(Date.UTC(2027, 0, 1) / 1000) - 1
      );
    });
  });

  describe('the allowance paid for', () => {
    it("bills against the month's recorded allowance and never overwrites it", async () => {
      // started on 16 December: 7,740 requests paid for, not Hobby 15k's full 15,000
      account('u1', { plan: 'hobby_15k', monthlyAllowance: { '2026-12': 7_740 } });
      counters.set('usage:u1:2026-12', 8_000);
      expect(await run()).toMatchObject({ sent: 1 });
      expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('260');
      expect(store.get('api_accounts/u1')).toMatchObject({
        monthlyAllowance: { '2026-12': 7_740 }
      });
    });

    it('treats an allowance that is not a number as nothing recorded, and replaces it', async () => {
      account('u1', { plan: 'hobby_5k', monthlyAllowance: { '2026-12': null } });
      counters.set('usage:u1:2026-12', 5_010);
      await run();
      // billed against Hobby 5k's 5,000, not against 0
      expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('10');
      expect(store.get('api_accounts/u1')).toMatchObject({
        monthlyAllowance: { '2026-12': 5_000 }
      });
    });

    it('treats an allowance below zero as none', async () => {
      account('u1', { plan: 'hobby_15k', monthlyAllowance: { '2026-12': -500 } });
      counters.set('usage:u1:2026-12', 10);
      await run();
      expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('10');
    });

    it("records a full month's allowance for a month with none yet", async () => {
      account('u1', { plan: 'hobby_15k' });
      await run();
      expect(store.get('api_accounts/u1')).toMatchObject({
        monthlyAllowance: { '2026-12': 15_000 }
      });
    });
  });

  describe('bonus calls', () => {
    it('reports nothing until usage passes allowance + bonus (spec: before overage is reported)', async () => {
      account('u1', { plan: 'hobby_5k', bonusCalls: { '2026-12': 1_000 } });
      counters.set('usage:u1:2026-12', 5_800);
      expect(await run()).toMatchObject({ sent: 0, failures: [] });
      counters.set('usage:u1:2026-12', 6_001);
      expect(await run()).toMatchObject({ sent: 1 });
      expect(meterEventsCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          payload: { stripe_customer_id: 'cus_u1', value: '1' },
          identifier: 'u1-2026-12-1'
        })
      );
    });

    it('never credits back overage reported before the bonus (spec: after overage is reported)', async () => {
      account('u1', { plan: 'hobby_5k' });
      counters.set('usage:u1:2026-12', 5_800);
      await run();
      expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 800 } });

      store.set('api_accounts/u1', {
        ...store.get('api_accounts/u1'),
        bonusCalls: { '2026-12': 1_000 }
      });
      meterEventsCreate.mockClear();
      counters.set('usage:u1:2026-12', 6_800);
      expect(await run()).toMatchObject({ sent: 0 });
      expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 800 } });

      counters.set('usage:u1:2026-12', 6_850);
      await run();
      expect(meterEventsCreate).toHaveBeenCalledTimes(1);
      expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('50');
    });

    it("uses only the reported month's bonus", async () => {
      account('u1', { plan: 'hobby_5k', bonusCalls: { '2026-11': 1_000, '2026-12': 'lots' } });
      counters.set('usage:u1:2026-12', 5_100);
      await run();
      expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('100');
    });
  });

  describe('a subscription that ended', () => {
    const ended = (extra: Doc = {}): void =>
      account('u1', {
        plan: 'free',
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12',
        monthlyAllowance: { '2026-12': 5_000 },
        reportedOverage: { '2026-12': 500 },
        ...extra
      });

    it('reports the rest of its last month during the tail, stamped inside that month', async () => {
      ended();
      counters.set('usage:u1:2026-12', 5_600);
      expect(await run(TAIL)).toMatchObject({ accounts: 1, sent: 1, failures: [] });
      const [call] = meterEventsCreate.mock.calls[0]!;
      expect(call.identifier).toBe('u1-2026-12-600');
      expect(call.payload.value).toBe('100');
      expect(call.timestamp).toBe(Math.floor(Date.UTC(2027, 0, 1) / 1000) - 1);
    });

    it('is not looked for outside a tail', async () => {
      ended();
      counters.set('usage:u1:2026-12', 5_600);
      expect(await run(MID)).toMatchObject({ accounts: 0, sent: 0 });
    });

    it('is reported once when the account has subscribed again', async () => {
      ended({ plan: 'hobby_5k' });
      counters.set('usage:u1:2026-12', 5_600);
      expect(await run(TAIL)).toMatchObject({ accounts: 1, sent: 1 });
    });

    it('skips an ended plan that was not paid, or an account with no customer', async () => {
      ended({ endedPlan: 'free' });
      account('u2', {
        plan: 'free',
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12',
        stripeCustomerId: null
      });
      counters.set('usage:u1:2026-12', 5_600);
      counters.set('usage:u2:2026-12', 5_600);
      expect(await run(TAIL)).toMatchObject({ accounts: 0, sent: 0 });
    });

    it('names an account whose final report fails, and carries on', async () => {
      ended();
      counters.set('usage:u1:2026-12', 5_600);
      meterEventsCreate.mockRejectedValueOnce(new Error('stripe down'));
      expect(await run(TAIL)).toMatchObject({
        sent: 0,
        failures: [{ uid: 'u1', month: '2026-12', error: 'stripe down' }]
      });
    });

    it("makes a paying account's outstanding final report first, against the ended plan's own figure", async () => {
      // the old plan's event came late: the hourly run catches up within the hour
      account('u1', {
        plan: 'hobby_5k',
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12',
        endedAllowance: 5_000,
        monthlyAllowance: { '2026-12': 7_580 }
      });
      counters.set('usage:u1:2026-12', 7_000);
      expect(await run(MID)).toMatchObject({ sent: 1, failures: [] });
      expect(store.get('api_accounts/u1')).toMatchObject({
        reportedOverage: { '2026-12': 2000 },
        endedOverage: { '2026-12': 2000 }
      });
      // the next run bills only the new plan's usage beyond 7,580 + 2,000
      counters.set('usage:u1:2026-12', 9_580);
      expect(await run(MID)).toMatchObject({ sent: 0 });
      counters.set('usage:u1:2026-12', 9_600);
      expect(await run(MID)).toMatchObject({ sent: 1 });
      expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 2020 } });
    });

    it("skips a paying account's month when its outstanding final report fails", async () => {
      account('u1', {
        plan: 'hobby_5k',
        endedPlan: 'hobby_5k',
        endedMonth: '2026-12',
        endedAllowance: 5_000,
        monthlyAllowance: { '2026-12': 7_580 }
      });
      counters.set('usage:u1:2026-12', 7_000);
      meterEventsCreate.mockRejectedValueOnce(new Error('stripe down'));
      expect(await run(MID)).toMatchObject({
        sent: 0,
        failures: [{ uid: 'u1', month: '2026-12', error: 'stripe down' }]
      });
      expect(meterEventsCreate).toHaveBeenCalledTimes(1);
    });

    it('clears the lapsed fields even when clearing the ended ones fails', async () => {
      ended();
      account('u3', { plan: 'free', lapsedPlan: 'team_50k', lapsedMonth: '2026-12' });
      failUpdatesFor.add('api_accounts/u1');
      expect((await run(AFTER_TAIL)).failures).toHaveLength(1);
      expect(store.get('api_accounts/u3')).not.toHaveProperty('lapsedPlan');
    });

    it('forgets the ended plan once the tail is over', async () => {
      ended();
      account('u2', { plan: 'hobby_5k' });
      await run(AFTER_TAIL);
      expect(store.get('api_accounts/u1')).not.toHaveProperty('endedPlan');
      expect(store.get('api_accounts/u1')).not.toHaveProperty('endedMonth');
      expect(store.get('api_accounts/u2')).not.toHaveProperty('endedPlan');
    });

    it('forgets a lapsed plan once the tail is over, keeping the subscription it names', async () => {
      account('u3', {
        plan: 'free',
        lapsedSubscription: 'sub_old',
        lapsedPlan: 'team_50k',
        lapsedMonth: '2026-12'
      });
      account('u4', { plan: 'free', lapsedPlan: 'team_50k', lapsedMonth: '2027-01' });
      await run(AFTER_TAIL);
      expect(store.get('api_accounts/u3')).not.toHaveProperty('lapsedPlan');
      expect(store.get('api_accounts/u3')).not.toHaveProperty('lapsedMonth');
      expect(store.get('api_accounts/u3')).toMatchObject({ lapsedSubscription: 'sub_old' });
      expect(store.get('api_accounts/u4')).toMatchObject({ lapsedMonth: '2027-01' });
    });

    it('reports a failed clean-up without failing the run', async () => {
      ended();
      failUpdatesFor.add('api_accounts/u1');
      expect((await run(AFTER_TAIL)).failures).toEqual([
        { uid: '*', month: '2026-12', error: 'firestore write failed' }
      ]);
    });

    describe('reportEndedMonth (the webhook calls it as the account downgrades)', () => {
      const deps = (now = TAIL): Parameters<typeof reportEndedMonth>[0] => ({
        db,
        redis,
        stripe,
        now
      });

      it("sends the ended month's remaining overage", async () => {
        ended();
        counters.set('usage:u1:2026-12', 5_600);
        expect(await reportEndedMonth(deps(Date.UTC(2027, 0, 1, 0, 0, 5)), 'u1')).toBe(1);
        expect(meterEventsCreate.mock.calls[0]![0].identifier).toBe('u1-2026-12-600');
        expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 600 } });
      });

      it("bills against the ended plan's own allowance after a carry-over, once", async () => {
        // a new hobby_5k raised December to 7,580 before the old one's final report ran
        ended({
          plan: 'hobby_5k',
          monthlyAllowance: { '2026-12': 7_580 },
          endedAllowance: 5_000,
          reportedOverage: {}
        });
        counters.set('usage:u1:2026-12', 7_000);
        expect(await reportEndedMonth(deps(MID), 'u1')).toBe(1);
        expect(meterEventsCreate.mock.calls[0]![0].identifier).toBe('u1-2026-12-2000');
        expect(store.get('api_accounts/u1')).toMatchObject({
          reportedOverage: { '2026-12': 2000 },
          endedOverage: { '2026-12': 2000 }
        });
        // done: the new plan's later requests aren't billed against the old plan's figure
        counters.set('usage:u1:2026-12', 8_000);
        expect(await reportEndedMonth(deps(MID), 'u1')).toBe(0);
        expect(store.get('api_accounts/u1')).toMatchObject({ endedOverage: { '2026-12': 2000 } });
      });

      it('records the overage billed even when the final report has nothing to send', async () => {
        ended();
        counters.set('usage:u1:2026-12', 5_200);
        expect(await reportEndedMonth(deps(MID), 'u1')).toBe(0);
        expect(store.get('api_accounts/u1')).toMatchObject({ endedOverage: { '2026-12': 500 } });
      });

      it('sends nothing for an account that has not ended, or does not exist', async () => {
        account('u1', { plan: 'hobby_5k' });
        expect(await reportEndedMonth(deps(), 'u1')).toBe(0);
        expect(await reportEndedMonth(deps(), 'missing')).toBe(0);
        expect(meterEventsCreate).not.toHaveBeenCalled();
      });

      it("is retried by the :05 run when the webhook's send fails", async () => {
        ended();
        counters.set('usage:u1:2026-12', 5_600);
        meterEventsCreate.mockRejectedValueOnce(new Error('stripe down'));
        await expect(reportEndedMonth(deps(Date.UTC(2027, 0, 1, 0, 0, 5)), 'u1')).rejects.toThrow(
          'stripe down'
        );
        // the claim is released, the figure kept
        expect(store.get('api_accounts/u1')).toMatchObject({
          pendingOverage: { '2026-12': 600 },
          pendingClaimedAt: {}
        });
        // five minutes later, well inside the 10-minute claim it would otherwise have held
        expect(await run(Date.UTC(2027, 0, 1, 0, 5))).toMatchObject({ sent: 1, failures: [] });
        expect(meterEventsCreate.mock.calls.map(([call]) => call.identifier)).toEqual([
          'u1-2026-12-600',
          'u1-2026-12-600'
        ]);
        expect(store.get('api_accounts/u1')).toMatchObject({ reportedOverage: { '2026-12': 600 } });
      });

      it("leaves a newer run's claim alone when its own send fails", async () => {
        ended();
        counters.set('usage:u1:2026-12', 5_600);
        const now = Date.UTC(2027, 0, 1, 0, 0, 5);
        meterEventsCreate.mockImplementationOnce(async () => {
          // another run claimed the month meanwhile
          const doc = store.get('api_accounts/u1')!;
          store.set('api_accounts/u1', { ...doc, pendingClaimedAt: { '2026-12': now + 1 } });
          throw new Error('stripe down');
        });
        await expect(reportEndedMonth(deps(now), 'u1')).rejects.toThrow('stripe down');
        expect(store.get('api_accounts/u1')).toMatchObject({
          pendingClaimedAt: { '2026-12': now + 1 }
        });
      });

      it('then leaves nothing for the tail to send', async () => {
        ended();
        counters.set('usage:u1:2026-12', 5_600);
        await reportEndedMonth(deps(), 'u1');
        expect(await run(TAIL)).toMatchObject({ sent: 0 });
        expect(meterEventsCreate).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('skips Free, Enterprise and accounts without a Stripe customer', async () => {
    account('free', { plan: 'free' });
    account('ent', { plan: 'enterprise' });
    account('no-customer', { plan: 'hobby_5k', stripeCustomerId: null });
    for (const uid of ['free', 'ent', 'no-customer']) {
      counters.set(`usage:${uid}:2026-12`, 1_000_000);
    }
    expect(await run()).toMatchObject({ accounts: 0, sent: 0 });
    expect(meterEventsCreate).not.toHaveBeenCalled();
  });

  it('keeps going when one account fails, naming it', async () => {
    account('bad', { plan: 'hobby_5k' });
    account('good', { plan: 'team_50k' });
    counters.set('usage:bad:2026-12', 6_000);
    counters.set('usage:good:2026-12', 50_001);
    meterEventsCreate.mockImplementation(async ({ identifier }: { identifier: string }) => {
      if (identifier.startsWith('bad')) {
        throw new Error('Stripe down GET https://x.test/?api_key=SECRET');
      }
      return {};
    });
    const summary = await run();
    expect(summary.sent).toBe(1);
    expect(summary.failures).toEqual([
      { uid: 'bad', month: '2026-12', error: expect.not.stringContaining('SECRET') }
    ]);
    // the failed send left pending in place, so the next run re-sends the same identifier
    expect(store.get('api_accounts/bad')).toMatchObject({ pendingOverage: { '2026-12': 1_000 } });
    meterEventsCreate.mockResolvedValue({});
    // the next hourly run finds the claim expired and re-sends it
    await run(MID + 60 * 60 * 1000);
    expect(meterEventsCreate).toHaveBeenLastCalledWith(
      expect.objectContaining({ identifier: 'bad-2026-12-1000' })
    );
  });

  it('includes usage recorded in the Firestore fallback', async () => {
    account('u1', { plan: 'hobby_5k' });
    counters.set('usage:u1:2026-12', 4_900);
    store.set('api_usage_fallback/u1_2026-12', { uid: 'u1', month: '2026-12', count: 150 });
    await run();
    expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('50');
  });

  it('counts from the fallback alone when Redis is not configured', async () => {
    account('u1', { plan: 'hobby_5k' });
    store.set('api_usage_fallback/u1_2026-12', { uid: 'u1', month: '2026-12', count: 5_001 });
    await run(MID, { redis: null });
    expect(mget).not.toHaveBeenCalled();
    expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('1');
  });

  it('reads all counts with one MGET', async () => {
    account('a', { plan: 'hobby_5k' });
    account('b', { plan: 'team_50k' });
    await run(TAIL);
    expect(mget).toHaveBeenCalledTimes(1);
    expect(mget.mock.calls[0]).toHaveLength(4);
  });

  it('reports nothing, as one failure, when the counts cannot be read', async () => {
    account('u1', { plan: 'hobby_5k' });
    failGetAll = true;
    expect(await run()).toMatchObject({
      sent: 0,
      failures: [{ uid: '*', month: null, error: 'getAll failed' }]
    });
    expect(meterEventsCreate).not.toHaveBeenCalled();
  });

  it('does no reads with no paid accounts', async () => {
    expect(await run()).toMatchObject({ accounts: 0, sent: 0, failures: [] });
    expect(mget).not.toHaveBeenCalled();
  });

  describe('fallback docs', () => {
    beforeEach(() => {
      store.set('api_usage_fallback/u1_2026-11', { month: '2026-11', count: 1 });
      store.set('api_usage_fallback/u1_2026-12', { month: '2026-12', count: 1 });
      store.set('api_usage_fallback/u1_2027-01', { month: '2027-01', count: 1 });
    });

    it('keeps them during the tail', async () => {
      expect(await run(TAIL)).toMatchObject({ fallbackDocsDeleted: 0 });
      expect(deleted).toEqual([]);
    });

    it('deletes closed months once the tail is over, keeping the current month', async () => {
      expect(await run(AFTER_TAIL)).toMatchObject({ fallbackDocsDeleted: 2 });
      expect(deleted.sort()).toEqual([
        'api_usage_fallback/u1_2026-11',
        'api_usage_fallback/u1_2026-12'
      ]);
      expect(store.has('api_usage_fallback/u1_2027-01')).toBe(true);
    });

    it('reports a failed clean-up without failing the run', async () => {
      failFallbackQuery = true;
      expect(await run(AFTER_TAIL)).toMatchObject({
        failures: [{ uid: '*', month: '2026-12', error: 'query failed' }]
      });
    });

    it('deletes more than 500 in batches of at most 500', async () => {
      for (let i = 0; i < 1_001; i++) {
        store.set(`api_usage_fallback/x${i}_2026-12`, { month: '2026-12', count: 1 });
      }
      expect(await run(AFTER_TAIL)).toMatchObject({ fallbackDocsDeleted: 1_003 });
      expect(batchSizes).toEqual([500, 500, 3]);
    });

    it('does nothing when there is nothing to delete', async () => {
      store.clear();
      expect(await run(AFTER_TAIL)).toMatchObject({ fallbackDocsDeleted: 0 });
    });
  });

  it('treats unreadable stored figures as zero', async () => {
    account('u1', { plan: 'hobby_5k', reportedOverage: 'corrupt', pendingOverage: null });
    counters.set('usage:u1:2026-12', 5_001);
    store.set('api_usage_fallback/u1_2026-12', { count: 'NaN' });
    await run();
    expect(meterEventsCreate.mock.calls[0]![0].payload.value).toBe('1');
  });

  it('fails an account whose reported write fails, leaving pending for a retry', async () => {
    account('u1', { plan: 'hobby_5k' });
    counters.set('usage:u1:2026-12', 5_001);
    failUpdatesFor.add('api_accounts/u1');
    expect((await run()).failures).toHaveLength(1);
    expect(meterEventsCreate).not.toHaveBeenCalled();
  });
});
