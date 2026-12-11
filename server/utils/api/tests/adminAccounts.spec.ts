import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Auth } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import type { Redis } from '@upstash/redis';

vi.stubGlobal('createError', (err: { statusCode?: number; statusMessage?: string }) =>
  Object.assign(new Error(err.statusMessage), err)
);
vi.mock('../../firebase', () => ({ useAdminFirestore: vi.fn() }));
vi.mock('../redis', () => ({ getRedis: vi.fn(() => null) }));

const {
  adjustBonusCalls,
  buildAdminAccountsReport,
  isValidBonusChange,
  MAX_BONUS_CHANGE,
  reportMonth
} = await import('../adminAccounts');
const { forgetAccount, getAccount } = await import('../plans');

// 2026-12-15T10:00:00Z
const NOW = Date.UTC(2026, 11, 15, 10);

// --- an in-memory Firestore ---------------------------------------------------------------------
type Doc = Record<string, unknown>;
const store = new Map<string, Doc>();
let autoId = 0;

const snap = (path: string): Record<string, unknown> => ({
  id: path.split('/').pop(),
  exists: store.has(path),
  data: (): Doc | undefined => (store.has(path) ? structuredClone(store.get(path)) : undefined)
});

const docRef = (path: string): Record<string, unknown> => ({
  path,
  get: async (): Promise<unknown> => snap(path),
  collection: (name: string): unknown => collectionRef(`${path}/${name}`)
});

// direct children of `prefix` only, as a Firestore collection query returns
const children = (prefix: string): string[] =>
  [...store.keys()].filter(
    (path) => path.startsWith(`${prefix}/`) && !path.slice(prefix.length + 1).includes('/')
  );

const collectionRef = (prefix: string): Record<string, unknown> => ({
  doc: (id?: string): unknown => docRef(`${prefix}/${id ?? `auto${++autoId}`}`),
  get: async (): Promise<unknown> => ({ docs: children(prefix).map(snap) }),
  where: (field: string, _op: string, value: unknown): unknown => ({
    get: async (): Promise<unknown> => ({
      docs: children(prefix)
        .filter((path) => store.get(path)![field] === value)
        .map(snap)
    })
  })
});

const applyUpdate = (path: string, patch: Doc): void => {
  const doc = structuredClone(store.get(path)!);
  for (const [field, value] of Object.entries(patch)) {
    const [map, key] = field.split('.') as [string, string | undefined];
    if (key === undefined) {
      doc[map] = value;
    } else {
      doc[map] = { ...((doc[map] as Doc | undefined) ?? {}), [key]: value };
    }
  }
  store.set(path, doc);
};

const runTransaction = vi.fn(async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => {
  const writes: (() => void)[] = [];
  const tx = {
    get: async (ref: { path: string }): Promise<unknown> => snap(ref.path),
    update: (ref: { path: string }, patch: Doc): void => {
      writes.push(() => applyUpdate(ref.path, patch));
    },
    create: (ref: { path: string }, data: Doc): void => {
      writes.push(() => store.set(ref.path, data));
    }
  };
  const result = await fn(tx);
  writes.forEach((write) => write());
  return result;
});

const getAll = vi.fn(async (...refs: { path: string }[]) => refs.map((ref) => snap(ref.path)));
const db = {
  collection: (name: string): unknown => collectionRef(name),
  getAll,
  runTransaction
} as unknown as Firestore;

// --- Redis and Auth fakes -----------------------------------------------------------------------
const counters = new Map<string, number | string>();
const mget = vi.fn(async (...keys: string[]) => keys.map((key) => counters.get(key) ?? null));
const redis = { mget } as unknown as Redis;

const authUsers = new Map<string, string | undefined>();
const getUsers = vi.fn(async (ids: { uid: string }[]) => ({
  users: ids
    .filter(({ uid }) => authUsers.has(uid))
    .map(({ uid }) => ({ uid, email: authUsers.get(uid) })),
  notFound: ids.filter(({ uid }) => !authUsers.has(uid))
}));
const auth = { getUsers } as unknown as Auth;

const account = (
  uid: string,
  data: Doc,
  email: string | undefined = `${uid}@example.com`
): void => {
  store.set(`api_accounts/${uid}`, { createdAt: '2026-11-01T00:00:00.000Z', ...data });
  authUsers.set(uid, email);
};
const key = (id: string, data: Doc): void => {
  store.set(`api_keys/${id}`, { revokedAt: null, lastUsedAt: null, ...data });
};

const report = (
  month = '2026-12',
  r: Redis | null = redis
): ReturnType<typeof buildAdminAccountsReport> =>
  buildAdminAccountsReport({ db, redis: r, auth, month });

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  counters.clear();
  authUsers.clear();
  forgetAccount();
});

describe('reportMonth', () => {
  it('names the current and the previous UTC month', () => {
    expect(reportMonth('current', NOW)).toBe('2026-12');
    expect(reportMonth('previous', NOW)).toBe('2026-11');
    expect(reportMonth('previous', Date.UTC(2027, 0, 1))).toBe('2026-12');
  });
});

describe('buildAdminAccountsReport', () => {
  it('shows a paid account over allowance + bonus (spec: Paid account over its allowance)', async () => {
    account('u1', {
      plan: 'hobby_5k',
      status: 'active',
      monthlyAllowance: { '2026-12': 5000 },
      bonusCalls: { '2026-12': 500 },
      reportedOverage: { '2026-12': 600 }
    });
    counters.set('usage:u1:2026-12', 6000);
    store.set('api_usage_fallback/u1_2026-12', { count: 200 });

    const result = await report();
    expect(result.complete).toBe(true);
    expect(result.accounts).toEqual([
      {
        uid: 'u1',
        email: 'u1@example.com',
        createdAt: '2026-11-01T00:00:00.000Z',
        plan: 'hobby_5k',
        family: 'hobby',
        status: 'active',
        used: 6200,
        paidFor: 5000,
        bonus: 500,
        allowance: 5500,
        overage: 700,
        reportedOverage: 600,
        activeKeys: 0,
        lastUsedAt: null
      }
    ]);
  });

  it("reads the previous month's usage, allowance and bonus", async () => {
    account('u1', {
      plan: 'hobby_15k',
      monthlyAllowance: { '2026-11': 7740, '2026-12': 15000 },
      bonusCalls: { '2026-11': 260, '2026-12': 999 }
    });
    counters.set('usage:u1:2026-11', 9000);
    counters.set('usage:u1:2026-12', 1);
    const [row] = (await report('2026-11')).accounts;
    expect(row).toMatchObject({
      used: 9000,
      paidFor: 7740,
      bonus: 260,
      allowance: 8000,
      overage: 1000
    });
    expect(row?.reportedOverage).toBe(0);
  });

  it('counts overage billed against a plan that ended in the month', async () => {
    // hobby_5k ended with 2,000 overage billed; a new one raised December to 7,580
    account('u1', {
      plan: 'hobby_5k',
      monthlyAllowance: { '2026-12': 7580 },
      reportedOverage: { '2026-12': 2000 },
      carriedOverage: { '2026-12': 2000 }
    });
    counters.set('usage:u1:2026-12', 7000);
    expect((await report()).accounts[0]).toMatchObject({ overage: 2000, reportedOverage: 2000 });
    counters.set('usage:u1:2026-12', 10000);
    expect((await report()).accounts[0]).toMatchObject({ overage: 2420 });
  });

  it("uses a paid level's own allowance for a month with none recorded", async () => {
    account('u1', { plan: 'team_50k', monthlyAllowance: { '2026-12': 'broken' } });
    expect((await report()).accounts[0]).toMatchObject({ paidFor: 50000, allowance: 50000 });
  });

  it('reports Enterprise as unlimited, with no bonus or overage', async () => {
    account('u1', { plan: 'enterprise', bonusCalls: { '2026-12': 100 } });
    counters.set('usage:u1:2026-12', 1_000_000);
    expect((await report()).accounts[0]).toMatchObject({
      family: 'enterprise',
      used: 1_000_000,
      paidFor: null,
      bonus: 0,
      allowance: null,
      overage: null,
      reportedOverage: null
    });
  });

  it('gives Free its fixed allowance plus bonus, and no overage', async () => {
    // a paid month recorded before a downgrade doesn't change Free's 500
    account('u1', {
      plan: 'free',
      monthlyAllowance: { '2026-12': 7740 },
      bonusCalls: { '2026-12': 500 }
    });
    counters.set('usage:u1:2026-12', 900);
    expect((await report()).accounts[0]).toMatchObject({
      paidFor: 500,
      bonus: 500,
      allowance: 1000,
      overage: null,
      reportedOverage: null
    });
  });

  it('reports an unknown plan as free, and missing fields as empty', async () => {
    store.set('api_accounts/u1', { plan: 'starter', status: 7 });
    expect((await report()).accounts[0]).toMatchObject({
      plan: 'free',
      family: 'free',
      email: null,
      createdAt: null,
      status: null,
      used: 0
    });
  });

  it('shows no email for a uid with no Auth user or no email', async () => {
    account('u1', { plan: 'free' });
    // an Auth user without an email (e.g. phone sign-in)
    authUsers.set('u1', undefined);
    store.set('api_accounts/u2', { plan: 'free' });
    const result = await report();
    expect(result.accounts.map((row) => row.email)).toEqual([null, null]);
  });

  it('reads emails in batches of 100', async () => {
    for (let i = 0; i < 101; i++) {
      account(`u${i}`, { plan: 'free' });
    }
    const result = await report();
    expect(getUsers).toHaveBeenCalledTimes(2);
    expect(getUsers.mock.calls[0]![0]).toHaveLength(100);
    expect(getUsers.mock.calls[1]![0]).toHaveLength(1);
    expect(result.accounts.every((row) => row.email === `${row.uid}@example.com`)).toBe(true);
  });

  it('falls back to the durable counts when Redis fails, and says so', async () => {
    account('u1', { plan: 'free' });
    counters.set('usage:u1:2026-12', 300);
    store.set('api_usage_fallback/u1_2026-12', { count: 20 });
    mget.mockRejectedValueOnce(new Error('timeout'));
    const result = await report();
    expect(result.complete).toBe(false);
    expect(result.accounts[0]?.used).toBe(20);
  });

  it('treats a Redis that is not configured as an incomplete read', async () => {
    account('u1', { plan: 'free' });
    store.set('api_usage_fallback/u1_2026-12', { count: 'x' });
    const result = await report('2026-12', null);
    expect(result).toMatchObject({ complete: false });
    expect(result.accounts[0]?.used).toBe(0);
  });

  it('counts active keys only, with the latest use of any of them', async () => {
    account('u1', { plan: 'team_50k' });
    key('k1', { uid: 'u1', lastUsedAt: '2026-12-10T09:00:00.000Z' });
    key('k2', { uid: 'u1', lastUsedAt: '2026-12-14T09:00:00.000Z' });
    key('k3', { uid: 'u1', lastUsedAt: null });
    key('k4', {
      uid: 'u1',
      lastUsedAt: '2026-12-15T09:00:00.000Z',
      revokedAt: '2026-12-15T09:30:00.000Z'
    });
    key('k5', { uid: 42 });
    expect((await report()).accounts[0]).toMatchObject({
      activeKeys: 3,
      lastUsedAt: '2026-12-14T09:00:00.000Z'
    });
  });

  it('sorts newest sign-up first and totals each plan held', async () => {
    account('old', { plan: 'free', createdAt: '2026-10-01T00:00:00.000Z' });
    account('new', { plan: 'free', createdAt: '2026-12-01T00:00:00.000Z' });
    account('paid', {
      plan: 'hobby_5k',
      createdAt: '2026-11-15T00:00:00.000Z',
      monthlyAllowance: { '2026-12': 5000 }
    });
    store.set('api_accounts/undated', { plan: 'free' });
    counters.set('usage:old:2026-12', 100);
    counters.set('usage:new:2026-12', 50);
    counters.set('usage:paid:2026-12', 5400);

    const result = await report();
    expect(result.accounts.map((row) => row.uid)).toEqual(['new', 'paid', 'old', 'undated']);
    expect(result.totals).toEqual([
      { plan: 'free', accounts: 3, used: 150, overage: 0 },
      { plan: 'hobby_5k', accounts: 1, used: 5400, overage: 400 }
    ]);
  });

  it('reads nothing per account when there are no accounts', async () => {
    expect(await report()).toEqual({ month: '2026-12', complete: true, totals: [], accounts: [] });
    expect(getAll).not.toHaveBeenCalled();
    expect(mget).not.toHaveBeenCalled();
  });
});

describe('isValidBonusChange', () => {
  it('accepts whole, non-zero numbers up to the maximum either way', () => {
    for (const change of [1, -1, 500, -300, MAX_BONUS_CHANGE, -MAX_BONUS_CHANGE]) {
      expect(isValidBonusChange(change)).toBe(true);
    }
  });

  it('rejects zero, fractions, too much, and anything not a number (spec: Invalid amount)', () => {
    for (const change of [
      0,
      2.5,
      100_001,
      -100_001,
      Number.NaN,
      Infinity,
      '500',
      null,
      undefined
    ]) {
      expect(isValidBonusChange(change)).toBe(false);
    }
  });
});

describe('adjustBonusCalls', () => {
  const adjust = (uid: string, change: number, now = NOW): ReturnType<typeof adjustBonusCalls> =>
    adjustBonusCalls({ db, uid, change, adminUid: 'admin-1', now });
  const adjustments = (uid: string): Doc[] =>
    children(`api_accounts/${uid}/bonus_adjustments`).map((path) => store.get(path)!);

  it('adds calls to the current month and records who did it', async () => {
    account('u1', { plan: 'free' });
    expect(await adjust('u1', 500)).toEqual({ month: '2026-12', bonus: 500 });
    expect(store.get('api_accounts/u1')).toMatchObject({ bonusCalls: { '2026-12': 500 } });
    expect(adjustments('u1')).toEqual([
      {
        month: '2026-12',
        change: 500,
        balance: 500,
        adminUid: 'admin-1',
        at: new Date(NOW).toISOString()
      }
    ]);
  });

  it('combines adjustments (spec: Adjustments combine)', async () => {
    account('u1', { plan: 'hobby_5k' });
    await adjust('u1', 1000);
    expect(await adjust('u1', -300)).toEqual({ month: '2026-12', bonus: 700 });
    expect(adjustments('u1').map((doc) => doc.change)).toEqual([1000, -300]);
  });

  it('refuses to take the bonus below zero (spec: Removing more than the bonus)', async () => {
    account('u1', { plan: 'free', bonusCalls: { '2026-12': 200 } });
    await expect(adjust('u1', -500)).rejects.toMatchObject({ statusCode: 400 });
    expect(store.get('api_accounts/u1')).toMatchObject({ bonusCalls: { '2026-12': 200 } });
    expect(adjustments('u1')).toEqual([]);
  });

  it('refuses Enterprise (spec: Enterprise account)', async () => {
    account('u1', { plan: 'enterprise' });
    await expect(adjust('u1', 100)).rejects.toMatchObject({ statusCode: 400 });
    expect(store.get('api_accounts/u1')).not.toHaveProperty('bonusCalls');
  });

  it('404s an account that does not exist', async () => {
    await expect(adjust('ghost', 100)).rejects.toMatchObject({ statusCode: 404 });
    expect(store.size).toBe(0);
  });

  it('only ever writes the current month, leaving other months alone', async () => {
    account('u1', { plan: 'free', bonusCalls: { '2026-11': 900 } });
    await adjust('u1', 100, Date.UTC(2027, 0, 1, 0, 0, 1));
    expect(store.get('api_accounts/u1')).toMatchObject({
      bonusCalls: { '2026-11': 900, '2027-01': 100 }
    });
  });

  it("treats a corrupt month's bonus as none", async () => {
    account('u1', { plan: 'free', bonusCalls: { '2026-12': 'lots' } });
    expect(await adjust('u1', 100)).toEqual({ month: '2026-12', bonus: 100 });
  });

  it('changes nothing but the bonus, and drops the cached account', async () => {
    const before = {
      plan: 'hobby_5k',
      status: 'active',
      subscriptionId: 'sub_1',
      stripeCustomerId: 'cus_1',
      monthlyAllowance: { '2026-12': 2580 }
    };
    account('u1', before);
    await getAccount('u1', { db, now: NOW });
    await adjust('u1', 100);
    expect(store.get('api_accounts/u1')).toMatchObject({
      ...before,
      bonusCalls: { '2026-12': 100 }
    });
    expect((await getAccount('u1', { db, now: NOW }))?.bonusCalls).toEqual({ '2026-12': 100 });
  });
});
