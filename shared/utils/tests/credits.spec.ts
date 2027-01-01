import {
  bundlePriceFor,
  bundleSavingPercent,
  computeCreditGauge,
  consumerCurrencyOfStripe,
  CREDIT_BUNDLES,
  CREDIT_TOOL_IDS,
  creditBundleById,
  creditCostFor,
  creditTotalMinor,
  creditUnitPrices,
  DEFAULT_TOOL_COSTS,
  depthCostsOf,
  diveLengthOptions,
  extendDiveCostFor,
  formatCreditPrice,
  isLengthCreditCosts,
  isOfferedDiveLength,
  isPurchaseRefundable,
  lengthCostBounds,
  lengthCostFor,
  parseLedgerEntry,
  planCreditSpend,
  PRICED_CREDIT_TOOLS,
  refundableUntilOf,
  regenerationCostFor,
  resolveToolCosts,
  safeConsumerReturnPath,
  sortLedgerEntries,
  spendIncomeOf,
  stripeCurrencyOf,
  toCreditHistoryEntry,
  TOOL_CREDIT_COSTS,
  toolCostAtDepth
} from '../credits';
import { describe, expect, it } from 'vitest';
import type { CreditLedgerEntry, CreditTool, LengthCreditCosts } from '../credits';

const entry = (over: Partial<CreditLedgerEntry> & { id: string }): CreditLedgerEntry => ({
  kind: 'goodwill',
  amount: 5,
  balanceAfter: 5,
  createdAt: '2026-12-20T10:00:00.000Z',
  actorType: 'system',
  actorUid: null,
  reason: null,
  bundleId: null,
  currency: null,
  priceMinor: null,
  taxMinor: null,
  stripeCheckoutSessionId: null,
  stripePaymentIntentId: null,
  stripeRefundId: null,
  refundableUntil: null,
  remainingCredits: null,
  refundedAt: null,
  refundedPurchaseId: null,
  toolId: null,
  depth: null,
  targetId: null,
  targetName: null,
  allocations: null,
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
    currency: 'GBP',
    priceMinor: 1000,
    refundableUntil: '2027-01-05T12:00:00.000Z',
    remainingCredits: 100,
    ...over
  });

describe('bundles', () => {
  it('works out the larger bundle saving from the two prices, in each currency', () => {
    expect(bundleSavingPercent(CREDIT_BUNDLES[0]!, CREDIT_BUNDLES[1]!)).toBe(40);
    expect(bundleSavingPercent(CREDIT_BUNDLES[0]!, CREDIT_BUNDLES[1]!, 'USD')).toBe(44);
    const same = { amountMinor: 1000, stripeLookupKey: 'x' };
    expect(
      bundleSavingPercent(
        { ...CREDIT_BUNDLES[0]!, prices: { GBP: same, USD: same } },
        { ...CREDIT_BUNDLES[1]!, prices: { GBP: same, USD: same } }
      )
    ).toBe(70);
  });

  it('prices each bundle in pounds and in dollars (openspec us-credits)', () => {
    expect(CREDIT_BUNDLES.map((bundle) => bundlePriceFor(bundle, 'GBP'))).toEqual([
      { amountMinor: 500, stripeLookupKey: 'ami_credits_30' },
      { amountMinor: 1000, stripeLookupKey: 'ami_credits_100' }
    ]);
    expect(CREDIT_BUNDLES.map((bundle) => bundlePriceFor(bundle, 'USD'))).toEqual([
      { amountMinor: 699, stripeLookupKey: 'ami_credits_30_usd' },
      { amountMinor: 1299, stripeLookupKey: 'ami_credits_100_usd' }
    ]);
  });

  it('maps currencies to and from Stripe', () => {
    expect(stripeCurrencyOf('GBP')).toBe('gbp');
    expect(stripeCurrencyOf('USD')).toBe('usd');
    expect(consumerCurrencyOfStripe('usd')).toBe('USD');
    expect(consumerCurrencyOfStripe('gbp')).toBe('GBP');
    expect(consumerCurrencyOfStripe('eur')).toBeNull();
    expect(consumerCurrencyOfStripe(null)).toBeNull();
  });

  it('formats a price whole when it is whole, and to the penny otherwise', () => {
    expect(formatCreditPrice(500, 'GBP')).toBe('£5');
    expect(formatCreditPrice(1000, 'GBP')).toBe('£10');
    expect(formatCreditPrice(699, 'USD')).toBe('$6.99');
    expect(formatCreditPrice(757, 'USD')).toBe('$7.57');
  });

  it('totals a purchase with its tax', () => {
    expect(creditTotalMinor({ priceMinor: 699, taxMinor: 58 })).toBe(757);
    expect(creditTotalMinor({ priceMinor: 1000, taxMinor: null })).toBe(1000);
    expect(creditTotalMinor({ priceMinor: null, taxMinor: null })).toBe(0);
  });

  it('only knows its own bundle ids', () => {
    expect(creditBundleById('bundle_100')?.credits).toBe(100);
    expect(creditBundleById('bundle_5')).toBeNull();
    expect(creditBundleById(undefined)).toBeNull();
  });
});

describe('TOOL_CREDIT_COSTS', () => {
  it('lists every tool at its agreed price, flat, per depth or by length', () => {
    expect(
      TOOL_CREDIT_COSTS.map((tool) => [tool.id, tool.costs, tool.comingSoon, tool.usesAi])
    ).toEqual([
      ['cv_reread', { base: 1, deeper: 2, deepest: 3 }, false, true],
      ['cv_score', 0, false, true],
      ['define_your_path', 1, false, false],
      ['define_your_path_dive', { base: 2, baseMoves: 5, stepMoves: 5, step: 1 }, false, true],
      ['define_your_path_compare', 1, false, true],
      ['climb_job_title', { base: 1, deeper: 2, deepest: 3 }, true, true],
      ['climb_job_advert', { base: 3, deeper: 4, deepest: 5 }, true, true],
      ['climb_interview_prep', { base: 3, deeper: 4, deepest: 5 }, true, true],
      ['make_your_case', { base: 10, deeper: 12, deepest: 15 }, true, true]
    ]);
  });

  it('is the one list: every tool id once, each with an admin label, purpose and place', () => {
    expect(TOOL_CREDIT_COSTS.map((tool) => tool.id)).toEqual([...CREDIT_TOOL_IDS]);
    for (const tool of TOOL_CREDIT_COSTS) {
      expect(tool.label.length).toBeGreaterThan(0);
      // the admin page says what each is for and where it's used (Josh, 1 Jan 2027)
      expect(tool.purpose.length).toBeGreaterThan(0);
      expect(tool.where.length).toBeGreaterThan(0);
    }
  });

  it('prices on the credits page everything but the free CV score read', () => {
    expect(PRICED_CREDIT_TOOLS.map((tool) => tool.id)).not.toContain('cv_score');
    expect(PRICED_CREDIT_TOOLS).toHaveLength(8);
    expect(DEFAULT_TOOL_COSTS.cv_reread).toEqual({ base: 1, deeper: 2, deepest: 3 });
  });
});

describe('resolveToolCosts', () => {
  it('starts from the defaults', () => {
    expect(resolveToolCosts()).toEqual(DEFAULT_TOOL_COSTS);
    expect(resolveToolCosts(null)).toEqual(DEFAULT_TOOL_COSTS);
  });

  it('takes a saved price of the right shape and ignores any other', () => {
    const costs = resolveToolCosts({
      cv_reread: { base: 2, deeper: 3, deepest: 4 },
      define_your_path: 2,
      climb_job_title: 5,
      climb_job_advert: { base: 1, deeper: 0, deepest: 2 },
      make_your_case: { base: 1.5, deeper: 2, deepest: 3 },
      define_your_path_dive: { base: 1, deeper: 1, deepest: 1 },
      cv_score: 3
    });
    expect(
      resolveToolCosts({ define_your_path_dive: { base: 3, baseMoves: 5, stepMoves: 5, step: 2 } })
        .define_your_path_dive
    ).toEqual({ base: 3, baseMoves: 5, stepMoves: 5, step: 2 });
    expect(costs.cv_reread).toEqual({ base: 2, deeper: 3, deepest: 4 });
    expect(costs.define_your_path).toBe(2);
    expect(costs.climb_job_title).toEqual({ base: 1, deeper: 2, deepest: 3 });
    expect(costs.climb_job_advert).toEqual({ base: 3, deeper: 4, deepest: 5 });
    expect(costs.make_your_case).toEqual({ base: 10, deeper: 12, deepest: 15 });
    expect(costs.define_your_path_dive).toEqual({ base: 2, baseMoves: 5, stepMoves: 5, step: 1 });
    // a free action stays free
    expect(costs.cv_score).toBe(0);
  });

  it("keeps the moves a length price covers: only its base and step are the admin's", () => {
    const dive = (saved: unknown): unknown =>
      resolveToolCosts({ define_your_path_dive: saved }).define_your_path_dive;
    const fallback = DEFAULT_TOOL_COSTS.define_your_path_dive;
    expect(dive({ base: 3, baseMoves: 3, stepMoves: 5, step: 1 })).toEqual(fallback);
    expect(dive({ base: 3, baseMoves: 5, stepMoves: 2, step: 1 })).toEqual(fallback);
    expect(dive({ base: 0, baseMoves: 5, stepMoves: 5, step: 1 })).toEqual(fallback);
    expect(dive({ base: 2, baseMoves: 5, stepMoves: 5, step: 1.5 })).toEqual(fallback);
    expect(dive(4)).toEqual(fallback);
    // a length price isn't a depth price, though both have a base
    expect(
      resolveToolCosts({
        cv_reread: { base: 1, baseMoves: 3, stepMoves: 2, step: 1, deeper: 2, deepest: 3 }
      }).cv_reread
    ).toEqual({ base: 1, deeper: 2, deepest: 3 });
  });
});

describe('creditUnitPrices', () => {
  it('gives what a credit sells for in the biggest and the smallest bundle', () => {
    expect(creditUnitPrices('GBP')).toEqual({ cheapestMinor: 10, dearestMinor: 500 / 30 });
    expect(creditUnitPrices('USD')).toEqual({ cheapestMinor: 12.99, dearestMinor: 699 / 30 });
  });
});

describe('spendIncomeOf', () => {
  const bought = (
    id: string,
    bundleId: 'bundle_30' | 'bundle_100',
    currency: 'GBP' | 'USD',
    priceMinor: number
  ): CreditLedgerEntry => purchase({ id, bundleId, currency, priceMinor });

  it('earns nothing on free credits and each bought credit at its bundle price', () => {
    const entries = [
      bought('p100', 'bundle_100', 'GBP', 1000),
      bought('p30', 'bundle_30', 'USD', 699)
    ];
    expect(
      spendIncomeOf(
        [
          { sourceId: 'free', kind: 'free', amount: 1 },
          { sourceId: 'p100', kind: 'purchase', amount: 2 },
          { sourceId: 'p30', kind: 'purchase', amount: 3 }
        ],
        entries
      )
    ).toEqual({ creditsFromFree: 1, creditsBought: 5, incomeMinor: { GBP: 20, USD: 69.9 } });
  });

  it('counts a bought credit it cannot price as bought, earning nothing', () => {
    expect(spendIncomeOf([{ sourceId: 'gone', kind: 'purchase', amount: 2 }], [])).toEqual({
      creditsFromFree: 0,
      creditsBought: 2,
      incomeMinor: { GBP: 0, USD: 0 }
    });
    expect(spendIncomeOf([], [])).toEqual({
      creditsFromFree: 0,
      creditsBought: 0,
      incomeMinor: { GBP: 0, USD: 0 }
    });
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
    ).toMatchObject({ kind: 'spend', amount: -3, actorType: 'user' });
  });

  it('reads a spend with what it paid for and where the credits came from', () => {
    expect(
      parseLedgerEntry('spend_1', {
        kind: 'spend',
        amount: -2,
        balanceAfter: 10,
        createdAt: '2026-12-23T10:00:00.000Z',
        actorType: 'user',
        toolId: 'cv_reread',
        depth: 'deeper',
        targetId: 'cv1',
        targetName: 'Sam Taylor CV, June 2026',
        allocations: [
          { sourceId: 'free', kind: 'free', amount: 1 },
          { sourceId: 'purchase_cs_1', kind: 'purchase', amount: 1 },
          { sourceId: 'x', kind: 'other', amount: 1 },
          null
        ]
      })
    ).toMatchObject({
      toolId: 'cv_reread',
      depth: 'deeper',
      targetId: 'cv1',
      targetName: 'Sam Taylor CV, June 2026',
      allocations: [
        { sourceId: 'free', kind: 'free', amount: 1 },
        { sourceId: 'purchase_cs_1', kind: 'purchase', amount: 1 }
      ]
    });
  });

  it('treats an unknown tool, depth or allocation list as none', () => {
    expect(
      parseLedgerEntry('spend_2', {
        kind: 'spend',
        amount: -2,
        balanceAfter: 10,
        createdAt: '2026-12-23T10:00:00.000Z',
        toolId: 'mystery',
        depth: 'deepish',
        allocations: 'free'
      })
    ).toMatchObject({ toolId: null, depth: null, allocations: null });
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
        priceMinor: 'free',
        currency: 'EUR'
      })
    ).toMatchObject({
      actorType: 'admin',
      actorUid: 'admin-1',
      reason: 'Sorry',
      bundleId: null,
      currency: null,
      priceMinor: null,
      taxMinor: null
    });
  });

  it('reads a dollar purchase with its tax, and an older entry in pence (openspec us-credits)', () => {
    expect(
      parseLedgerEntry('purchase_cs_2', {
        ...purchase(),
        currency: 'USD',
        priceMinor: 699,
        taxMinor: 58
      })
    ).toMatchObject({ currency: 'USD', priceMinor: 699, taxMinor: 58 });
    const older = { ...purchase(), currency: undefined, priceMinor: undefined, pricePence: 1000 };
    expect(parseLedgerEntry('purchase_cs_1', older)).toMatchObject({
      currency: 'GBP',
      priceMinor: 1000,
      taxMinor: null
    });
    expect(parseLedgerEntry('purchase_cs_3', { ...purchase(), taxMinor: 0 })?.taxMinor).toBeNull();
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
      currency: 'GBP',
      priceMinor: 1000,
      taxMinor: null,
      refundableUntil: '2027-01-05T12:00:00.000Z',
      refundedAt: null,
      toolId: null,
      depth: null,
      targetName: null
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

describe('creditCostFor and regenerationCostFor', () => {
  it('prices a CV read 1, 2 and 3 by depth', () => {
    expect(creditCostFor('cv_reread', 'base')).toBe(1);
    expect(creditCostFor('cv_reread', 'deeper')).toBe(2);
    expect(creditCostFor('cv_reread', 'deepest')).toBe(3);
    expect(creditCostFor('make_your_case', 'deepest')).toBe(15);
  });

  it('refuses a tool it does not know', () => {
    expect(() => creditCostFor('mystery' as 'cv_reread', 'base')).toThrow();
  });

  it('prices the Define Your Path unlock at one flat credit, whatever the depth', () => {
    expect(creditCostFor('define_your_path')).toBe(1);
    expect(creditCostFor('define_your_path', null)).toBe(1);
    expect(creditCostFor('define_your_path', 'deepest')).toBe(1);
  });

  it('prices a detailed comparison at one flat credit, rewrites included (openspec paths-compare)', () => {
    expect(creditCostFor('define_your_path_compare')).toBe(1);
    expect(creditCostFor('define_your_path_compare', null)).toBe(1);
    expect(creditCostFor('define_your_path_compare', 'deepest')).toBe(1);
    expect(
      creditCostFor('define_your_path_compare', null, {
        ...DEFAULT_TOOL_COSTS,
        define_your_path_compare: 2
      })
    ).toBe(2);
  });

  it('prices a path plan by its moves, and refuses one without a whole number of moves', () => {
    expect(creditCostFor('define_your_path_dive', 3)).toBe(2);
    expect(creditCostFor('define_your_path_dive', 8)).toBe(3);
    expect(creditCostFor('define_your_path_dive', 15)).toBe(4);
    expect(() => creditCostFor('define_your_path_dive')).toThrow('priced by length');
    expect(() => creditCostFor('define_your_path_dive', 'base')).toThrow('priced by length');
    expect(() => creditCostFor('define_your_path_dive', 0)).toThrow('priced by length');
    expect(() => creditCostFor('define_your_path_dive', 2.5)).toThrow('priced by length');
  });

  it('refuses a depth-priced tool without a valid depth', () => {
    expect(() => creditCostFor('cv_reread')).toThrow();
    expect(() => creditCostFor('cv_reread', null)).toThrow();
    expect(() => creditCostFor('cv_reread', 'shallow' as 'base')).toThrow();
  });

  it('shows a flat price on every depth tab, a depth price at its depth, a length price as a range', () => {
    const tool = (id: string): CreditTool => TOOL_CREDIT_COSTS.find((entry) => entry.id === id)!;
    expect(toolCostAtDepth(tool('define_your_path'), 'deeper')).toEqual({ min: 1, max: 1 });
    expect(toolCostAtDepth(tool('make_your_case'), 'deeper')).toEqual({ min: 12, max: 12 });
    const saved = resolveToolCosts({ make_your_case: { base: 9, deeper: 11, deepest: 14 } });
    expect(toolCostAtDepth(tool('make_your_case'), 'deeper', saved)).toEqual({ min: 11, max: 11 });
    expect(
      toolCostAtDepth(tool('define_your_path_dive'), 'deepest', DEFAULT_TOOL_COSTS, 15)
    ).toEqual({ min: 2, max: 4 });
    // without the longest route, the cheapest price only
    expect(toolCostAtDepth(tool('define_your_path_dive'), 'base')).toEqual({ min: 2, max: 2 });
  });

  it('keeps a per-depth price and nothing else for the depth choice', () => {
    expect(depthCostsOf({ base: 1, deeper: 2, deepest: 3 })).toEqual({
      base: 1,
      deeper: 2,
      deepest: 3
    });
    expect(depthCostsOf(1)).toBeNull();
    expect(depthCostsOf({ base: 2, baseMoves: 3, stepMoves: 2, step: 1 })).toBeNull();
  });

  it('charges the current prices when it is given them, and nothing for the free score read', () => {
    const saved = resolveToolCosts({
      cv_reread: { base: 2, deeper: 3, deepest: 4 },
      define_your_path: 2
    });
    expect(creditCostFor('cv_reread', 'deeper', saved)).toBe(3);
    expect(creditCostFor('define_your_path', null, saved)).toBe(2);
    expect(creditCostFor('cv_score')).toBe(0);
    expect(regenerationCostFor('cv_reread', 'base', 'deepest', saved)).toBe(2);
  });

  it('charges nothing at the same or a weaker depth and the difference at a stronger one', () => {
    expect(regenerationCostFor('climb_job_advert', 'base', 'base')).toBe(0);
    expect(regenerationCostFor('climb_job_advert', 'base', 'deepest')).toBe(2);
    expect(regenerationCostFor('climb_job_advert', 'deepest', 'deeper')).toBe(0);
    expect(regenerationCostFor('climb_job_advert', 'deepest', 'base')).toBe(0);
    expect(regenerationCostFor('make_your_case', 'deeper', 'deepest')).toBe(3);
  });
});

describe('planCreditSpend', () => {
  const bundle = (
    id: string,
    createdAt: string,
    amount: number,
    remainingCredits = amount
  ): CreditLedgerEntry =>
    entry({
      id,
      kind: 'purchase',
      amount,
      balanceAfter: amount,
      createdAt,
      bundleId: amount === 30 ? 'bundle_30' : 'bundle_100',
      refundableUntil: refundableUntilOf(createdAt),
      remainingCredits
    });
  const goodwill = entry({ id: 'g1', kind: 'goodwill', amount: 5 });

  it('takes welcome and goodwill credits before a bought bundle, which stays refundable', () => {
    const b = bundle('purchase_a', '2026-12-20T00:00:00.000Z', 30);
    const plan = planCreditSpend(45, [welcome, goodwill, b], 2);
    expect(plan).toEqual({
      balanceAfter: 43,
      allocations: [{ sourceId: 'free', kind: 'free', amount: 2 }],
      bundleUpdates: []
    });
    expect(
      isPurchaseRefundable(b, plan!.balanceAfter, Date.parse('2026-12-23T00:00:00.000Z'))
    ).toBe(true);
  });

  it('then takes from the oldest bundle, which stops being refundable, and leaves newer ones', () => {
    const older = bundle('purchase_old', '2026-12-18T00:00:00.000Z', 30);
    const newer = bundle('purchase_new', '2026-12-20T00:00:00.000Z', 100);
    const plan = planCreditSpend(132, [newer, older], 10);
    expect(plan).toEqual({
      balanceAfter: 122,
      allocations: [
        { sourceId: 'free', kind: 'free', amount: 2 },
        { sourceId: 'purchase_old', kind: 'purchase', amount: 8 }
      ],
      bundleUpdates: [{ id: 'purchase_old', remainingCredits: 22 }]
    });
    const now = Date.parse('2026-12-23T00:00:00.000Z');
    expect(isPurchaseRefundable({ ...older, remainingCredits: 22 }, 122, now)).toBe(false);
    expect(isPurchaseRefundable(newer, 122, now)).toBe(true);
  });

  it('runs across bundles when the oldest has too little left', () => {
    const older = bundle('purchase_old', '2026-12-18T00:00:00.000Z', 30, 1);
    const newer = bundle('purchase_new', '2026-12-20T00:00:00.000Z', 100);
    expect(planCreditSpend(101, [older, newer], 3)).toEqual({
      balanceAfter: 98,
      allocations: [
        { sourceId: 'purchase_old', kind: 'purchase', amount: 1 },
        { sourceId: 'purchase_new', kind: 'purchase', amount: 2 }
      ],
      bundleUpdates: [
        { id: 'purchase_old', remainingCredits: 0 },
        { id: 'purchase_new', remainingCredits: 98 }
      ]
    });
  });

  it('orders bundles bought in the same instant by id, and skips refunded or used-up ones', () => {
    const at = '2026-12-20T00:00:00.000Z';
    const refunded = { ...bundle('purchase_0', at, 30), refundedAt: '2026-12-21T00:00:00.000Z' };
    const empty = bundle('purchase_1', at, 30, 0);
    const b = bundle('purchase_b', at, 30);
    const a = bundle('purchase_a', at, 30);
    expect(planCreditSpend(60, [refunded, empty, b, a], 1)?.allocations).toEqual([
      { sourceId: 'purchase_a', kind: 'purchase', amount: 1 }
    ]);
  });

  it('refuses a spend the balance cannot cover or a cost that is not a positive whole number', () => {
    expect(planCreditSpend(1, [welcome], 3)).toBeNull();
    expect(planCreditSpend(10, [welcome], 0)).toBeNull();
    expect(planCreditSpend(10, [welcome], -1)).toBeNull();
    expect(planCreditSpend(10, [welcome], 1.5)).toBeNull();
  });

  it('never takes more than the balance when a refund left it below the bundles', () => {
    const b = bundle('purchase_a', '2026-12-20T00:00:00.000Z', 30);
    expect(planCreditSpend(5, [b], 2)).toEqual({
      balanceAfter: 3,
      allocations: [{ sourceId: 'purchase_a', kind: 'purchase', amount: 2 }],
      bundleUpdates: [{ id: 'purchase_a', remainingCredits: 28 }]
    });
  });
});

describe('safeConsumerReturnPath', () => {
  it('accepts our own account pages, with their query', () => {
    expect(safeConsumerReturnPath('/account')).toBe('/account');
    expect(safeConsumerReturnPath('/account/cvs?cv=cv1&depth=deepest')).toBe(
      '/account/cvs?cv=cv1&depth=deepest'
    );
    expect(safeConsumerReturnPath('/account?tab=x')).toBe('/account?tab=x');
  });

  it('refuses anything that could leave the site or loop back', () => {
    for (const value of [
      'https://evil.test',
      '//evil.test',
      '/\\evil.test',
      '/account//evil.test',
      '/accounts',
      '/salary/nurse/uk',
      '/account/credits',
      '/account/credits/?x=1',
      '/account/login?redirect=/x',
      '/account/signup',
      '/account/../salary',
      '/account/cvs\nx',
      '/account/settings#ai-depth',
      '',
      `/account/${'a'.repeat(200)}`,
      42,
      null
    ]) {
      expect(safeConsumerReturnPath(value)).toBeNull();
    }
  });
});

describe('path plan prices by length (openspec paths-dive-length)', () => {
  const price: LengthCreditCosts = { base: 2, baseMoves: 5, stepMoves: 5, step: 1 };

  it('charges 2 up to 5 moves, then 1 more for every 5 moves (Josh, 1 Jan 2027)', () => {
    expect(Array.from({ length: 15 }, (_, index) => lengthCostFor(price, index + 1))).toEqual([
      2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4
    ]);
    expect(lengthCostFor({ base: 3, baseMoves: 3, stepMoves: 2, step: 2 }, 6)).toBe(7);
  });

  it('refuses a length that is not a whole number of moves', () => {
    expect(() => lengthCostFor(price, 0)).toThrow();
    expect(() => lengthCostFor(price, 1.5)).toThrow();
  });

  it('tells a length price from a depth price or a broken one', () => {
    expect(isLengthCreditCosts(price)).toBe(true);
    expect(isLengthCreditCosts({ base: 1, deeper: 2, deepest: 3 })).toBe(false);
    expect(isLengthCreditCosts({ ...price, step: 0 })).toBe(false);
    expect(isLengthCreditCosts(null)).toBe(false);
    expect(isLengthCreditCosts(2)).toBe(false);
  });

  it('gives the cheapest and dearest price for the longest route', () => {
    expect(lengthCostBounds(price, 15)).toEqual({ min: 2, max: 4 });
    expect(lengthCostBounds(price, 5)).toEqual({ min: 2, max: 2 });
  });

  it('offers one choice per price step, then the whole route', () => {
    expect(diveLengthOptions(1)).toEqual([{ moves: 1, credits: 2 }]);
    expect(diveLengthOptions(3)).toEqual([{ moves: 3, credits: 2 }]);
    expect(diveLengthOptions(5)).toEqual([{ moves: 5, credits: 2 }]);
    expect(diveLengthOptions(6)).toEqual([
      { moves: 5, credits: 2 },
      { moves: 6, credits: 3 }
    ]);
    expect(diveLengthOptions(12)).toEqual([
      { moves: 5, credits: 2 },
      { moves: 10, credits: 3 },
      { moves: 12, credits: 4 }
    ]);
    expect(diveLengthOptions(15).map((option) => option.moves)).toEqual([5, 10, 15]);
    expect(diveLengthOptions(15).at(-1)).toEqual({ moves: 15, credits: 4 });
  });

  it('prices the choices at the saved prices', () => {
    const saved = resolveToolCosts({ define_your_path_dive: { ...price, base: 3, step: 2 } });
    expect(diveLengthOptions(11, saved)).toEqual([
      { moves: 5, credits: 3 },
      { moves: 10, credits: 5 },
      { moves: 11, credits: 7 }
    ]);
  });

  it('accepts only the lengths it offers', () => {
    expect(
      Array.from({ length: 12 }, (_, index) => index + 1).filter((moves) =>
        isOfferedDiveLength(12, moves)
      )
    ).toEqual([5, 10, 12]);
    expect(isOfferedDiveLength(2, 2)).toBe(true);
    expect(isOfferedDiveLength(2, 1)).toBe(false);
  });

  it('charges the gap to extend a plan, and never less than nothing', () => {
    expect(extendDiveCostFor(5, 15)).toBe(2);
    expect(extendDiveCostFor(10, 15)).toBe(1);
    // a longer plan that costs the same today: nothing more
    expect(extendDiveCostFor(3, 5)).toBe(0);
    const cheaper = resolveToolCosts({ define_your_path_dive: { ...price, base: 1 } });
    expect(extendDiveCostFor(5, 10, cheaper)).toBe(1);
    expect(extendDiveCostFor(8, 3)).toBe(0);
  });

  it('refuses a length choice for a tool not priced by length', () => {
    const broken = { ...DEFAULT_TOOL_COSTS, define_your_path_dive: 1 };
    expect(() => diveLengthOptions(4, broken)).toThrow('not priced by length');
  });
});
