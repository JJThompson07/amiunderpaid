import { describe, expect, it } from 'vitest';
import type { MoneyAndPlaceSummary, PayVsPrices } from '../../../shared/utils/moneyAndPlace';
import {
  formatMoney,
  formatPctOne,
  formatPensionPct,
  formatRatio,
  formatShare,
  formatSignedPct,
  formatYearMonth,
  missingPriceMonths,
  previousMoneyStep,
  pricesChange,
  summaryText
} from '../moneyAndPlaceView';

// a fake t that shows the key and its params, so each test reads which wording was chosen
const t = (key: string, params?: Record<string, unknown>): string =>
  params
    ? `${key}(${Object.entries(params)
        .map(([k, v]) => `${k}=${String(v)}`)
        .join(',')})`
    : key;

const summary = (overrides: Partial<MoneyAndPlaceSummary> = {}): MoneyAndPlaceSummary => ({
  pay: { comparison: 'below', national: false, workRegion: 'London' },
  rent: { share: 0.4418, withinGuide: false },
  connector: 'and',
  trailing: { kind: 'inflation', verdict: 'beat' },
  tone: 'warning',
  ...overrides
});

describe('formatting for display only', () => {
  it('writes a month short or long, and nothing for a bad one', () => {
    expect(formatYearMonth('2025-03', 'en-GB')).toBe('Mar 2025');
    expect(formatYearMonth('2025-03', 'en-GB', 'long')).toBe('March 2025');
    expect(formatYearMonth('2025-13', 'en-GB')).toBe('');
  });

  it('rounds pounds to the step, never -£0', () => {
    expect(formatMoney(3350.42)).toBe('£3,350');
    expect(formatMoney(56092.84, previousMoneyStep(56092.84))).toBe('£56,100');
    expect(formatMoney(818.18, previousMoneyStep(818.18))).toBe('£818');
    expect(formatMoney(-0.2)).toBe('£0');
  });

  it('signs a change and keeps one decimal, never -0.0%', () => {
    expect(formatSignedPct(1.986988, 'en-GB')).toBe('+2.0%');
    expect(formatSignedPct(-1.24, 'en-GB')).toBe('-1.2%');
    expect(formatSignedPct(-0.0002, 'en-GB')).toBe('0.0%');
    expect(formatPctOne(3.4000001, 'en-GB')).toBe('3.4');
  });

  it('shows a pension percentage as entered, up to 3 decimals', () => {
    expect(formatPensionPct(5, 'en-GB')).toBe('5');
    expect(formatPensionPct(7.456, 'en-GB')).toBe('7.456');
    expect(formatPensionPct(7.5, 'en-GB')).toBe('7.5');
    expect(formatPensionPct(2.00049, 'en-GB')).toBe('2');
  });

  it('says whether prices rose or fell by the figure shown', () => {
    expect(pricesChange(2.2471910112, 'en-GB')).toEqual({ fell: false, pct: '2.2' });
    expect(pricesChange(-0.31, 'en-GB')).toEqual({ fell: true, pct: '0.3' });
    // shows as 0.0%: a rise of nothing, not a fall of nothing
    expect(pricesChange(-0.04, 'en-GB')).toEqual({ fell: false, pct: '0.0' });
    expect(pricesChange(0, 'en-GB')).toEqual({ fell: false, pct: '0.0' });
  });

  it('shows a share as a whole percentage and a ratio to one decimal', () => {
    expect(formatShare(0.4418)).toBe('44');
    expect(formatShare(0.3004)).toBe('30');
    expect(formatRatio(388000 / 58000, 'en-GB')).toBe('6.7');
    expect(formatRatio(4.5, 'en-GB')).toBe('4.5');
  });
});

describe('US readings (openspec us-take-home-living)', () => {
  it('formats money in dollars when asked', () => {
    expect(formatMoney(7731.4, 1, 'USD')).toBe('$7,731');
    expect(formatMoney(770700, 1000, 'USD')).toBe('$771,000');
    expect(formatMoney(3350.2)).toBe('£3,350');
  });

  it('says "across the US" and words a home value without a lender guide', () => {
    expect(
      summaryText(
        summary({
          pay: { comparison: 'below', national: true, workRegion: 'California' },
          rent: null,
          trailing: { kind: 'house', ratio: 5.43, withinGuide: null }
        }),
        t,
        'en-US',
        'usa'
      )
    ).toBe(
      'account.money.summary.pay-only(pay=account.money.summary.pay.below(where=account.money.summary.across-us)) account.money.summary.house.home-value(ratio=5.4)'
    );
  });

  describe('missingPriceMonths', () => {
    const ready = (overrides: Partial<Extract<PayVsPrices, { status: 'ready' }>>): PayVsPrices => ({
      status: 'ready',
      previous: { amount: 135000, month: '2025-10' },
      latest: { amount: 142000, month: '2026-10' },
      cpihStartMonth: '2025-09',
      cpihEndMonth: '2026-10',
      endMonthLag: false,
      startMonthSubstituted: true,
      endMonthSubstituted: false,
      nominalChangePct: 5.2,
      cpihChangePct: 2.9,
      realChangePct: 2.2,
      latestInPreviousMoney: 138000,
      verdict: 'beat',
      ...overrides
    });

    it('names each salary month that had no prices, and the month used (spec scenario)', () => {
      expect(missingPriceMonths(ready({}))).toEqual([{ requested: '2025-10', used: '2025-09' }]);
      expect(
        missingPriceMonths(
          ready({
            previous: { amount: 135000, month: '2025-09' },
            latest: { amount: 142000, month: '2025-10' },
            cpihStartMonth: '2025-09',
            cpihEndMonth: '2025-11',
            startMonthSubstituted: false,
            endMonthSubstituted: true
          })
        )
      ).toEqual([{ requested: '2025-10', used: '2025-11' }]);
      expect(missingPriceMonths(ready({ startMonthSubstituted: false }))).toEqual([]);
    });

    it('covers an unchanged salary, and says nothing for the other states', () => {
      const noRise: PayVsPrices = {
        status: 'no_rise',
        amount: 142000,
        sinceMonth: '2025-10',
        cpihStartMonth: '2025-09',
        sinceMonthSubstituted: true,
        cpihEndMonth: '2026-10',
        cpihChangePct: 2.9,
        realChangePct: -2.8,
        verdict: 'behind'
      };
      expect(missingPriceMonths(noRise)).toEqual([{ requested: '2025-10', used: '2025-09' }]);
      expect(missingPriceMonths({ ...noRise, sinceMonthSubstituted: false })).toEqual([]);
      expect(missingPriceMonths({ status: 'needs_previous' })).toEqual([]);
    });
  });
});

describe('summaryText', () => {
  it("words the mock-up's line", () => {
    expect(summaryText(summary(), t, 'en-GB')).toBe(
      'account.money.summary.both-and(pay=account.money.summary.pay.below(where=account.money.summary.in-region(region=London)),rent=account.money.summary.rent.over(pct=44)) account.money.summary.inflation.beat'
    );
  });

  it('uses "though", across the UK, and rent within the guide', () => {
    expect(
      summaryText(
        summary({
          pay: { comparison: 'below', national: true, workRegion: 'Northern Ireland' },
          rent: { share: 0.25, withinGuide: true },
          connector: 'though',
          trailing: null
        }),
        t,
        'en-GB'
      )
    ).toBe(
      'account.money.summary.both-though(pay=account.money.summary.pay.below(where=account.money.summary.across-uk),rent=account.money.summary.rent.within(pct=25))'
    );
  });

  it('has pay only or rent only', () => {
    expect(summaryText(summary({ rent: null, connector: null, trailing: null }), t, 'en-GB')).toBe(
      'account.money.summary.pay-only(pay=account.money.summary.pay.below(where=account.money.summary.in-region(region=London)))'
    );
    expect(summaryText(summary({ pay: null, connector: null, trailing: null }), t, 'en-GB')).toBe(
      'account.money.summary.rent-only.over(pct=44)'
    );
    expect(
      summaryText(
        summary({
          pay: null,
          rent: { share: 0.2, withinGuide: true },
          connector: null,
          trailing: null
        }),
        t,
        'en-GB'
      )
    ).toBe('account.money.summary.rent-only.within(pct=20)');
  });

  it('adds no rise since, or house prices', () => {
    expect(
      summaryText(
        summary({
          pay: null,
          rent: null,
          connector: null,
          trailing: { kind: 'no_rise', sinceMonth: '2025-03', cpihChangePct: 5.04 }
        }),
        t,
        'en-GB'
      )
    ).toBe('account.money.summary.no-rise(month=March 2025,pct=5.0)');
    for (const [withinGuide, word] of [
      [true, 'within'],
      [false, 'over']
    ] as const) {
      expect(
        summaryText(
          summary({
            pay: null,
            rent: null,
            connector: null,
            trailing: { kind: 'house', ratio: 4.04, withinGuide }
          }),
          t,
          'en-GB'
        )
      ).toBe(`account.money.summary.house.${word}(ratio=4.0)`);
    }
  });

  it('is null with nothing to say', () => {
    expect(
      summaryText(summary({ pay: null, rent: null, connector: null, trailing: null }), t, 'en-GB')
    ).toBeNull();
  });
});
