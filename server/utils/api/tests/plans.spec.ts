import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('../../firebase', () => ({ useAdminFirestore: vi.fn() }));

const {
  baselineFor,
  bonusFor,
  createAccount,
  forgetAccount,
  getAccount,
  isOverdue,
  isPaidLevel,
  isPlanLevel,
  PLAN_LEVELS,
  PLANS,
  SAFETY_CEILING_MULTIPLE,
  usedSince
} = await import('../plans');

const get = vi.fn();
const create = vi.fn();
const doc = vi.fn(() => ({ get, create }));
const collection = vi.fn(() => ({ doc }));
const db = { collection } as unknown as Firestore;

describe('PLANS', () => {
  it('holds the levels the user decided on 2026-11-30', () => {
    const summary = Object.fromEntries(
      PLAN_LEVELS.map((level) => [
        level,
        [
          PLANS[level].priceGbp,
          PLANS[level].monthlyIncluded,
          PLANS[level].maxKeys,
          PLANS[level].rps
        ]
      ])
    );
    expect(summary).toEqual({
      free: [0, 500, 1, 2],
      hobby_5k: [5, 5000, 1, 5],
      hobby_15k: [10, 15000, 1, 5],
      hobby_30k: [15, 30000, 1, 5],
      team_50k: [20, 50000, 5, 20],
      team_100k: [30, 100000, 5, 20],
      team_250k: [50, 250000, 5, 20],
      enterprise: [null, null, 20, 50]
    });
  });

  it('gives every paid level a base price lookup key and no other level one', () => {
    for (const level of PLAN_LEVELS) {
      expect(PLANS[level].stripeBasePriceLookupKey).toBe(
        isPaidLevel(level) ? `bmr_api_${level}` : null
      );
    }
  });

  it('keeps overage dearer than every level’s own rate', () => {
    for (const level of PLAN_LEVELS.filter(isPaidLevel)) {
      const { priceGbp, monthlyIncluded } = PLANS[level];
      expect(((priceGbp ?? 0) / (monthlyIncluded ?? 1)) * 1000).toBeLessThanOrEqual(1);
    }
    expect(SAFETY_CEILING_MULTIPLE).toBe(20);
  });

  it.each([
    ['team_50k', true],
    ['enterprise', true],
    ['starter', false],
    [undefined, false]
  ])('isPlanLevel(%s) is %s', (value, expected) => {
    expect(isPlanLevel(value)).toBe(expected);
  });

  it('only Hobby and Team are paid self-serve levels', () => {
    expect(PLAN_LEVELS.filter(isPaidLevel)).toEqual([
      'hobby_5k',
      'hobby_15k',
      'hobby_30k',
      'team_50k',
      'team_100k',
      'team_250k'
    ]);
  });
});

describe('isOverdue', () => {
  it.each([
    ['hobby_5k', 'past_due', true],
    ['team_50k', 'past_due', true],
    ['hobby_5k', 'active', false],
    ['hobby_5k', 'unpaid', false],
    ['hobby_5k', null, false],
    // a level with no allowance to cap at, whatever status was left behind
    ['enterprise', 'past_due', false],
    ['free', 'past_due', false]
  ] as const)('%s %s → %s', (plan, status, overdue) => {
    expect(isOverdue({ plan, status })).toBe(overdue);
  });
});

describe('baselineFor and usedSince', () => {
  it.each([
    [{ '2026-12': { used: 250, reported: 30 } }, { used: 250, reported: 30 }],
    [{ '2026-12': { used: 250 } }, { used: 250, reported: 0 }],
    [{ '2026-12': { used: 250, reported: -4 } }, { used: 250, reported: 0 }],
    [{ '2026-12': { used: 0, reported: 3 } }, null],
    [{ '2026-12': { used: 'x' } }, null],
    [{ '2026-12': 250 }, null],
    [{ '2026-11': { used: 250 } }, null],
    [undefined, null]
  ])('%o → %o', (raw, baseline) => {
    expect(baselineFor(raw, '2026-12')).toEqual(baseline);
  });

  it('counts usage after the baseline, never below zero', () => {
    expect(usedSince(1_200, 1_000)).toBe(200);
    expect(usedSince(900, 1_000)).toBe(0);
    expect(usedSince(900, undefined)).toBe(900);
  });
});

describe('bonusFor', () => {
  it("reads a month's bonus calls, 0 when missing, non-numeric or negative", () => {
    expect(bonusFor({ '2026-12': 500 }, '2026-12')).toBe(500);
    expect(bonusFor({ '2026-12': 500 }, '2026-11')).toBe(0);
    expect(bonusFor(undefined, '2026-12')).toBe(0);
    expect(bonusFor({ '2026-12': '500' }, '2026-12')).toBe(0);
    expect(bonusFor({ '2026-12': Number.NaN }, '2026-12')).toBe(0);
    expect(bonusFor({ '2026-12': -20 }, '2026-12')).toBe(0);
  });
});

describe('getAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    forgetAccount();
  });

  it("reads each month's usage baseline, skipping any that isn't one", async () => {
    get.mockResolvedValue({
      exists: true,
      data: () => ({
        plan: 'hobby_5k',
        usageBaseline: { '2026-11': { used: 900, reported: 0 }, '2026-12': 'broken' }
      })
    });
    expect((await getAccount('u9', { db, now: 0, fresh: true }))?.usageBaseline).toEqual({
      '2026-11': 900
    });
  });

  it('reads the account and caches it for 60 seconds', async () => {
    get.mockResolvedValue({
      exists: true,
      data: () => ({
        plan: 'hobby_15k',
        activeKeyCount: 1,
        stripeCustomerId: 'cus_1',
        subscriptionId: 'sub_1',
        status: 'active'
      })
    });
    const account = await getAccount('u1', { db, now: 0 });
    expect(collection).toHaveBeenCalledWith('api_accounts');
    expect(doc).toHaveBeenCalledWith('u1');
    expect(account).toEqual({
      uid: 'u1',
      plan: 'hobby_15k',
      activeKeyCount: 1,
      stripeCustomerId: 'cus_1',
      subscriptionId: 'sub_1',
      status: 'active',
      monthlyAllowance: {},
      bonusCalls: {},
      usageBaseline: {}
    });

    await getAccount('u1', { db, now: 59_999 });
    expect(get).toHaveBeenCalledTimes(1);
    await getAccount('u1', { db, now: 60_000 });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('treats an unknown plan and missing fields as a fresh free account', async () => {
    get.mockResolvedValue({ exists: true, data: () => ({ plan: 'starter' }) });
    expect(await getAccount('u2', { db })).toEqual({
      uid: 'u2',
      plan: 'free',
      activeKeyCount: 0,
      stripeCustomerId: null,
      subscriptionId: null,
      status: null,
      monthlyAllowance: {},
      bonusCalls: {},
      usageBaseline: {}
    });
  });

  it('keeps only the numeric months of the bonus calls', async () => {
    get.mockResolvedValue({
      exists: true,
      data: () => ({ bonusCalls: { '2026-12': 500, '2026-11': 'some', '2026-10': Infinity } })
    });
    expect((await getAccount('u6', { db, fresh: true }))?.bonusCalls).toEqual({ '2026-12': 500 });
  });

  it('keeps only the numeric months of the paid-for allowance', async () => {
    get.mockResolvedValue({
      exists: true,
      data: () => ({
        plan: 'hobby_15k',
        monthlyAllowance: { '2026-12': 7740, '2026-11': 'lots', '2026-10': null }
      })
    });
    expect((await getAccount('u4', { db, fresh: true }))?.monthlyAllowance).toEqual({
      '2026-12': 7740
    });
    get.mockResolvedValue({ exists: true, data: () => ({ monthlyAllowance: 'broken' }) });
    expect((await getAccount('u5', { db, fresh: true }))?.monthlyAllowance).toEqual({});
  });

  it('returns and caches null for a missing account', async () => {
    get.mockResolvedValue({ exists: false, data: () => undefined });
    expect(await getAccount('u3', { db, now: 0 })).toBeNull();
    expect(await getAccount('u3', { db, now: 1 })).toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('reads past the cache when asked for a fresh account, and caches what it read', async () => {
    get
      .mockResolvedValueOnce({ exists: true, data: () => ({ plan: 'free' }) })
      .mockResolvedValueOnce({ exists: true, data: () => ({ plan: 'hobby_5k' }) });
    await getAccount('u5', { db, now: 0 });
    expect((await getAccount('u5', { db, now: 1, fresh: true }))?.plan).toBe('hobby_5k');
    expect((await getAccount('u5', { db, now: 2 }))?.plan).toBe('hobby_5k');
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('forgets one account on demand', async () => {
    get.mockResolvedValue({ exists: false, data: () => undefined });
    await getAccount('u4', { db, now: 0 });
    forgetAccount('u4');
    await getAccount('u4', { db, now: 1 });
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('stays bounded, evicting the oldest entry', async () => {
    get.mockResolvedValue({ exists: false, data: () => undefined });
    for (let i = 0; i < 5001; i++) {
      await getAccount(`flood-${i}`, { db, now: 0 });
    }
    get.mockClear();
    await getAccount('flood-0', { db, now: 0 });
    expect(get).toHaveBeenCalledTimes(1);
    await getAccount('flood-5000', { db, now: 0 });
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('uses the admin Firestore by default', async () => {
    const { useAdminFirestore } = await import('../../firebase');
    vi.mocked(useAdminFirestore).mockReturnValue(db);
    get.mockResolvedValue({ exists: false, data: () => undefined });
    await getAccount('u5');
    expect(useAdminFirestore).toHaveBeenCalled();
  });
});

describe('createAccount', () => {
  const NOW = Date.UTC(2026, 10, 30, 12);

  beforeEach(() => {
    vi.clearAllMocks();
    forgetAccount();
  });

  it('creates a free account with no keys', async () => {
    create.mockResolvedValue(undefined);
    expect(await createAccount('u1', { db, now: NOW })).toEqual({
      created: true,
      account: {
        uid: 'u1',
        plan: 'free',
        activeKeyCount: 0,
        stripeCustomerId: null,
        subscriptionId: null,
        status: null,
        monthlyAllowance: {},
        bonusCalls: {},
        usageBaseline: {}
      }
    });
    expect(collection).toHaveBeenCalledWith('api_accounts');
    expect(doc).toHaveBeenCalledWith('u1');
    expect(create).toHaveBeenCalledWith({
      plan: 'free',
      createdAt: '2026-11-30T12:00:00.000Z',
      activeKeyCount: 0,
      stripeCustomerId: null,
      subscriptionId: null,
      status: null
    });
  });

  it('returns an existing account unchanged, never resetting its plan', async () => {
    create.mockRejectedValue(Object.assign(new Error('exists'), { code: 6 }));
    get.mockResolvedValue({ exists: true, data: () => ({ plan: 'team_50k', activeKeyCount: 3 }) });
    expect(await createAccount('u1', { db, now: NOW })).toMatchObject({
      created: false,
      account: { plan: 'team_50k', activeKeyCount: 3 }
    });
  });

  it('falls back to a fresh free account if the existing one vanished', async () => {
    create.mockRejectedValue(Object.assign(new Error('exists'), { code: 6 }));
    get.mockResolvedValue({ exists: false });
    expect(await createAccount('u1', { db, now: NOW })).toMatchObject({
      created: false,
      account: { plan: 'free' }
    });
  });

  it('propagates any other Firestore error', async () => {
    create.mockRejectedValue(Object.assign(new Error('unavailable'), { code: 14 }));
    await expect(createAccount('u1', { db, now: NOW })).rejects.toThrow('unavailable');
  });
});
