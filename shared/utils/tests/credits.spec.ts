import {
  bundleSavingPercent,
  computeCreditGauge,
  CREDIT_BUNDLES,
  creditBundleById,
  isPurchaseRefundable,
  parseLedgerEntry,
  refundableUntilOf,
  sortLedgerEntries,
  toCreditHistoryEntry,
  TOOL_CREDIT_COSTS
} from '../credits';
import { describe, expect, it } from 'vitest';
import type { CreditLedgerEntry } from '../credits';

const entry = (over: Partial<CreditLedgerEntry> & { id: string }): CreditLedgerEntry => ({
  kind: 'goodwill',
  amount: 5,
  balanceAfter: 5,
  createdAt: '2026-12-20T10:00:00.000Z',
  actorType: 'system',
  actorUid: null,
  reason: null,
  bundleId: null,
  pricePence: null,
  stripeCheckoutSessionId: null,
  stripePaymentIntentId: null,
  stripeRefundId: null,
  refundableUntil: null,
  remainingCredits: null,
  refundedAt: null,
  refundedPurchaseId: null,
  ...over
});

const welcome = entry({
  id: 'welcome',
  kind: 'welcome',
  amount: 10,
  balanceAfter: 10,
  createdAt: '2026-12-15T09:00:00.000Z'
});
const purchase = (over: Partial<CreditLedgerEntry> = {}): CreditLedgerEntry =>
  entry({
    id: 'purchase_cs_1',
    kind: 'purchase',
    amount: 100,
    balanceAfter: 110,
    createdAt: '2026-12-22T12:00:00.000Z',
    actorType: 'stripe',
    bundleId: 'bundle_100',
    pricePence: 1000,
    refundableUntil: '2027-01-05T12:00:00.000Z',
    remainingCredits: 100,
    ...over
  });

describe('bundles', () => {
  it('works out the larger bundle saving from the two prices', () => {
    expect(bundleSavingPercent(CREDIT_BUNDLES[0]!, CREDIT_BUNDLES[1]!)).toBe(40);
    expect(
      bundleSavingPercent(
        { ...CREDIT_BUNDLES[0]!, pricePence: 1000 },
        { ...CREDIT_BUNDLES[1]!, pricePence: 1000 }
      )
    ).toBe(70);
  });

  it('only knows its own bundle ids', () => {
    expect(creditBundleById('bundle_100')?.credits).toBe(100);
    expect(creditBundleById('bundle_5')).toBeNull();
    expect(creditBundleById(undefined)).toBeNull();
  });
});

describe('TOOL_CREDIT_COSTS', () => {
  it('lists every tool at its agreed price per depth', () => {
    expect(TOOL_CREDIT_COSTS.map((tool) => [tool.id, tool.costs, tool.comingSoon])).toEqual([
      ['cv_reread', { base: 1, deeper: 2, deepest: 3 }, false],
      ['define_your_path', { base: 1, deeper: 2, deepest: 3 }, true],
      ['climb_job_title', { base: 1, deeper: 2, deepest: 3 }, true],
      ['climb_job_advert', { base: 3, deeper: 4, deepest: 5 }, true],
      ['climb_interview_prep', { base: 3, deeper: 4, deepest: 5 }, true],
      ['make_your_case', { base: 10, deeper: 12, deepest: 15 }, true]
    ]);
  });
});

describe('parseLedgerEntry', () => {
  it('reads a stored purchase', () => {
    const stored = { ...purchase(), id: undefined, extra: 'ignored' };
    expect(parseLedgerEntry('purchase_cs_1', stored)).toEqual(purchase());
  });

  it('keeps a later kind such as a referral or a spend as it is', () => {
    expect(
      parseLedgerEntry('r1', {
        kind: 'referral',
        amount: 5,
        balanceAfter: 15,
        createdAt: '2027-02-01T00:00:00.000Z'
      })
    ).toMatchObject({ kind: 'referral', amount: 5, actorType: 'system', bundleId: null });
    expect(
      parseLedgerEntry('s1', {
        kind: 'spend',
        amount: -3,
        balanceAfter: 12,
        createdAt: '2027-02-02T00:00:00.000Z',
        actorType: 'user'
      })
    ).toMatchObject({ kind: 'spend', amount: -3, actorType: 'system' });
  });

  it('drops a damaged entry rather than guessing', () => {
    expect(parseLedgerEntry('x', null)).toBeNull();
    expect(parseLedgerEntry('x', 'text')).toBeNull();
    expect(
      parseLedgerEntry('x', { kind: '', amount: 1, balanceAfter: 1, createdAt: welcome.createdAt })
    ).toBeNull();
    expect(
      parseLedgerEntry('x', {
        kind: 'goodwill',
        amount: 1.5,
        balanceAfter: 1,
        createdAt: welcome.createdAt
      })
    ).toBeNull();
    expect(
      parseLedgerEntry('x', {
        kind: 'goodwill',
        amount: 1,
        balanceAfter: '1',
        createdAt: welcome.createdAt
      })
    ).toBeNull();
    expect(
      parseLedgerEntry('x', { kind: 'goodwill', amount: 1, balanceAfter: 1, createdAt: 'soon' })
    ).toBeNull();
    expect(parseLedgerEntry('x', { kind: 'goodwill', amount: 1, balanceAfter: 1 })).toBeNull();
  });

  it('reads an admin entry and treats an unknown bundle as none', () => {
    expect(
      parseLedgerEntry('g1', {
        kind: 'goodwill',
        amount: 5,
        balanceAfter: 5,
        createdAt: welcome.createdAt,
        actorType: 'admin',
        actorUid: 'admin-1',
        reason: 'Sorry',
        bundleId: 'bundle_999',
        pricePence: 'free'
      })
    ).toMatchObject({
      actorType: 'admin',
      actorUid: 'admin-1',
      reason: 'Sorry',
      bundleId: null,
      pricePence: null
    });
  });
});

describe('sortLedgerEntries', () => {
  it('puts the newest first, and ties in a stable order', () => {
    const a = entry({ id: 'a', createdAt: '2026-12-20T00:00:00.000Z' });
    const b = entry({ id: 'b', createdAt: '2026-12-21T00:00:00.000Z' });
    const c = entry({ id: 'c', createdAt: '2026-12-21T00:00:00.000Z' });
    expect(sortLedgerEntries([a, b, c]).map((e) => e.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('refunds', () => {
  const now = Date.parse('2026-12-23T00:00:00.000Z');

  it('sets the window 14 days on', () => {
    expect(refundableUntilOf('2026-12-22T12:00:00.000Z')).toBe('2027-01-05T12:00:00.000Z');
  });

  it('allows an unspent purchase inside the window', () => {
    expect(isPurchaseRefundable(purchase(), 110, now)).toBe(true);
  });

  it('refuses one that is spent, too old, already refunded, or not a purchase', () => {
    expect(isPurchaseRefundable(purchase({ remainingCredits: 90 }), 100, now)).toBe(false);
    expect(isPurchaseRefundable(purchase(), 90, now)).toBe(false);
    expect(isPurchaseRefundable(purchase(), 110, Date.parse('2027-01-06T00:00:00.000Z'))).toBe(
      false
    );
    expect(
      isPurchaseRefundable(purchase({ refundedAt: '2026-12-23T00:00:00.000Z' }), 110, now)
    ).toBe(false);
    expect(isPurchaseRefundable(purchase({ refundableUntil: null }), 110, now)).toBe(false);
    expect(isPurchaseRefundable(welcome, 110, now)).toBe(false);
  });

  it('shows the refund date in history only while it applies', () => {
    expect(toCreditHistoryEntry(purchase(), 110, now)).toEqual({
      id: 'purchase_cs_1',
      kind: 'purchase',
      amount: 100,
      createdAt: '2026-12-22T12:00:00.000Z',
      bundleId: 'bundle_100',
      pricePence: 1000,
      refundableUntil: '2027-01-05T12:00:00.000Z',
      refundedAt: null
    });
    expect(toCreditHistoryEntry(purchase(), 50, now).refundableUntil).toBeNull();
  });
});

describe('computeCreditGauge', () => {
  it('keeps an untouched welcome grant full and not low', () => {
    expect(computeCreditGauge(10, [welcome])).toEqual({
      balance: 10,
      full: 10,
      percent: 100,
      lowZonePercent: 100,
      isLow: false,
      note: 'welcome',
      lastTopUpAt: welcome.createdAt
    });
  });

  it('is low once the welcome credits are partly spent', () => {
    const spend = entry({
      id: 's',
      kind: 'spend',
      amount: -4,
      balanceAfter: 6,
      createdAt: '2026-12-16T00:00:00.000Z'
    });
    expect(computeCreditGauge(6, [welcome, spend])).toMatchObject({
      full: 10,
      percent: 60,
      isLow: true,
      note: 'remaining'
    });
  });

  it('fills to the balance after a top-up', () => {
    expect(computeCreditGauge(110, [welcome, purchase()])).toMatchObject({
      full: 110,
      percent: 100,
      lowZonePercent: 9.1,
      isLow: false,
      note: 'full',
      lastTopUpAt: '2026-12-22T12:00:00.000Z'
    });
  });

  it('runs low after spending a top-up down to 10 or fewer', () => {
    expect(computeCreditGauge(6, [welcome, purchase()])).toMatchObject({
      full: 110,
      percent: 5,
      isLow: true
    });
    expect(computeCreditGauge(1, [welcome, purchase({ balanceAfter: 1000 })]).percent).toBe(2);
  });

  it('goes back to the previous top-up when a purchase is refunded', () => {
    const refunded = purchase({ refundedAt: '2026-12-23T00:00:00.000Z' });
    const refund = entry({
      id: 'refund_re_1',
      kind: 'refund',
      amount: -100,
      balanceAfter: 10,
      createdAt: '2026-12-23T00:00:00.000Z'
    });
    expect(computeCreditGauge(10, [welcome, refunded, refund])).toMatchObject({
      full: 10,
      note: 'welcome',
      isLow: false
    });
  });

  it('is empty with nothing granted', () => {
    expect(computeCreditGauge(0, [])).toEqual({
      balance: 0,
      full: 0,
      percent: 0,
      lowZonePercent: 100,
      isLow: true,
      note: 'empty',
      lastTopUpAt: null
    });
  });

  it('never shows a full mark below the balance', () => {
    expect(computeCreditGauge(20, [welcome]).full).toBe(20);
  });
});
