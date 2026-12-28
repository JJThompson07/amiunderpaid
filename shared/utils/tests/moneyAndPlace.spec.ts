import { describe, expect, it } from 'vitest';
import {
  buildMoneyAndPlaceSummary,
  computeMoneyAndPlace,
  computePayVsPrices,
  computeUsMoneyAndPlace,
  displayNumber,
  displayPct,
  displayPounds,
  MORTGAGE_SALARY_MULTIPLE,
  placeContextOf,
  RENT_GUIDE_SHARE,
  takeHomeSettingsFor,
  taxRegionForGss
} from '../moneyAndPlace';
import type {
  CpihPointLike,
  HousePriceSummary,
  MoneyAndPlaceInputs,
  MoneyAndPlaceProfile,
  PayVsPrices,
  RentSummary,
  TakeHomeSettingsProfile,
  UkMoneyAndPlaceReady,
  UsMoneyAndPlaceInputs,
  UsMoneyAndPlaceProfile,
  UsMoneyAndPlaceReady
} from '../moneyAndPlace';
import { calculateTakeHome } from '../takeHomePay';
import { calculateUsTakeHome } from '../usTakeHomePay';
import type { SalaryHistoryEntry } from '../salaryHistory';

const LONDON = { gss: 'E12000007', name: 'London' };
const SOUTH_EAST = { gss: 'E12000008', name: 'South East' };
const SCOTLAND = { gss: 'S92000003', name: 'Scotland' };

const sam: MoneyAndPlaceProfile = {
  salary: 58000,
  location: LONDON.name,
  locationGss: LONDON.gss,
  homeLocation: SOUTH_EAST.name,
  homeLocationGss: SOUTH_EAST.gss,
  liveWhereYouWork: false,
  studentLoan: 'plan2',
  pensionPct: 5,
  pensionMethod: 'salary_sacrifice'
};

let entryId = 0;
const entry = (
  amount: number,
  date: string,
  source: SalaryHistoryEntry['source'] = 'settings'
): SalaryHistoryEntry => ({ id: `e${++entryId}`, amount, date, source, roleTitle: null });

// A flat 0.25% a month from 2024-01, so any two months have a known ratio
const series: CpihPointLike[] = Array.from({ length: 36 }, (_, i) => {
  const year = 2024 + Math.floor(i / 12);
  const month = String((i % 12) + 1).padStart(2, '0');
  return { month: `${year}-${month}`, index: Math.round(100 * 1.0025 ** i * 1000) / 1000 };
});
const indexAt = (month: string): number => series.find((p) => p.month === month)!.index;
const latestPoint = series.find((p) => p.month === '2026-11')!;
const publishedSeries = series.filter((p) => p.month <= '2026-11');

const inputs = (overrides: Partial<MoneyAndPlaceInputs> = {}): MoneyAndPlaceInputs => ({
  profile: sam,
  typicalPay: { annualPay: 64000, national: false },
  rent: { average: 1480, month: '2026-10' },
  housePrice: { average: 388000, month: '2026-09' },
  cpih: { series: publishedSeries, latest: latestPoint },
  entries: [entry(55000, '2025-03-10T00:00:00.000Z'), entry(58000, '2026-03-10T00:00:00.000Z')],
  ...overrides
});

const ready = (result: ReturnType<typeof computeMoneyAndPlace>): UkMoneyAndPlaceReady => {
  if (result.status !== 'ready' || result.country !== 'uk') {
    throw new Error(`expected a UK result, got ${result.status}`);
  }
  return result;
};

describe('placeContextOf', () => {
  it('uses the home region when one is set', () => {
    expect(placeContextOf(sam)).toEqual({ work: LONDON, living: SOUTH_EAST, placeMode: 'both' });
  });

  it('uses the work region for "I live where I work"', () => {
    expect(placeContextOf({ ...sam, liveWhereYouWork: true })).toEqual({
      work: LONDON,
      living: LONDON,
      placeMode: 'same'
    });
  });

  it('falls back to the work region with no home region', () => {
    expect(placeContextOf({ ...sam, homeLocation: null, homeLocationGss: null })).toEqual({
      work: LONDON,
      living: LONDON,
      placeMode: 'fallback'
    });
  });

  it('is null with no work region', () => {
    expect(placeContextOf({ ...sam, location: null, locationGss: null })).toBeNull();
  });
});

describe('taxRegionForGss', () => {
  it('gives Scottish bands for Scotland only', () => {
    expect(taxRegionForGss(SCOTLAND.gss)).toBe('scotland');
    expect(taxRegionForGss(LONDON.gss)).toBe('rUK');
    expect(taxRegionForGss(null)).toBe('rUK');
  });
});

describe('computeMoneyAndPlace', () => {
  it('asks for a salary first, then a place', () => {
    expect(computeMoneyAndPlace(inputs({ profile: { ...sam, salary: null } }))).toEqual({
      status: 'missing_salary'
    });
    expect(
      computeMoneyAndPlace(inputs({ profile: { ...sam, location: null, locationGss: null } }))
    ).toEqual({ status: 'missing_place' });
  });

  it("works out Sam's figures exactly, and they show as in the mock-up", () => {
    const result = ready(computeMoneyAndPlace(inputs()));
    const settings = {
      taxRegion: 'rUK' as const,
      studentLoans: ['plan2' as const],
      pensionPct: 5,
      pensionMethod: 'salary_sacrifice' as const
    };
    const own = calculateTakeHome({ gross: 58000, ...settings }).netMonthly;
    const typical = calculateTakeHome({ gross: 64000, ...settings }).netMonthly;
    expect(result.place.placeMode).toBe('both');
    expect(result.takeHome).toEqual({
      monthly: own,
      taxRegion: 'rUK',
      studentLoan: 'plan2',
      pensionPct: 5,
      pensionMethod: 'salary_sacrifice',
      assumedNone: false,
      pensionReliefClaimable: 0,
      atTypicalMonthly: typical
    });
    expect(result.rent).toEqual({
      average: 1480,
      month: '2026-10',
      share: 1480 / own,
      withinGuide: false,
      leftAfterRent: own - 1480,
      atTypicalShare: 1480 / typical
    });
    expect(result.housePrice).toEqual({
      average: 388000,
      month: '2026-09',
      ratio: 388000 / 58000,
      withinGuide: false,
      lenderMax: 261000,
      atTypicalRatio: 388000 / 64000
    });
    // what the card shows
    expect(displayPounds(result.takeHome.monthly)).toBe(3350);
    expect(displayPct(result.rent!.share)).toBe(44);
    expect(displayPounds(result.rent!.leftAfterRent)).toBe(1870);
    expect(displayNumber(result.housePrice!.ratio, 1)).toBe(6.7);
    expect(displayNumber(result.housePrice!.atTypicalRatio!, 1)).toBe(6.1);
    expect(result.payVsPrices.status).toBe('ready');
    expect(result.summary.tone).toBe('warning');
  });

  it('assumes no loan or pension when none are saved, and says so', () => {
    const result = ready(
      computeMoneyAndPlace(
        inputs({ profile: { ...sam, studentLoan: null, pensionPct: null, pensionMethod: null } })
      )
    );
    expect(result.takeHome.assumedNone).toBe(true);
    expect(result.takeHome.pensionPct).toBe(0);
    expect(result.takeHome.pensionMethod).toBe('salary_sacrifice');
    expect(result.takeHome.monthly).toBe(
      calculateTakeHome({ gross: 58000, taxRegion: 'rUK' }).netMonthly
    );
  });

  it.each(['salary_sacrifice', 'net_pay', 'relief_at_source'] as const)(
    'uses the saved pension method (%s)',
    (pensionMethod) => {
      const result = ready(computeMoneyAndPlace(inputs({ profile: { ...sam, pensionMethod } })));
      const expected = calculateTakeHome({
        gross: 58000,
        taxRegion: 'rUK',
        studentLoans: ['plan2'],
        pensionPct: 5,
        pensionMethod
      });
      expect(result.takeHome.monthly).toBe(expected.netMonthly);
      expect(result.takeHome.pensionReliefClaimable).toBe(expected.pensionReliefClaimable);
    }
  );

  it('uses a saved pension % exactly, with no rounding', () => {
    const result = ready(computeMoneyAndPlace(inputs({ profile: { ...sam, pensionPct: 7.456 } })));
    expect(result.takeHome.pensionPct).toBe(7.456);
    expect(result.takeHome.monthly).toBe(
      calculateTakeHome({
        gross: 58000,
        taxRegion: 'rUK',
        studentLoans: ['plan2'],
        pensionPct: 7.456,
        pensionMethod: 'salary_sacrifice'
      }).netMonthly
    );
  });

  it('applies Scottish bands when they live in Scotland, whatever their work region', () => {
    const scotsHome = ready(
      computeMoneyAndPlace(
        inputs({ profile: { ...sam, homeLocation: SCOTLAND.name, homeLocationGss: SCOTLAND.gss } })
      )
    );
    expect(scotsHome.takeHome.taxRegion).toBe('scotland');

    const worksInScotland = ready(
      computeMoneyAndPlace(
        inputs({
          profile: {
            ...sam,
            location: SCOTLAND.name,
            locationGss: SCOTLAND.gss,
            homeLocation: null,
            homeLocationGss: null
          }
        })
      )
    );
    expect(worksInScotland.place.placeMode).toBe('fallback');
    expect(worksInScotland.takeHome.taxRegion).toBe('scotland');

    const worksInScotlandLivesNorthEast = ready(
      computeMoneyAndPlace(
        inputs({
          profile: {
            ...sam,
            location: SCOTLAND.name,
            locationGss: SCOTLAND.gss,
            homeLocation: 'North East',
            homeLocationGss: 'E12000001'
          }
        })
      )
    );
    expect(worksInScotlandLivesNorthEast.takeHome.taxRegion).toBe('rUK');
  });

  it('leaves out rent, house price and typical-pay figures that are missing', () => {
    const result = ready(
      computeMoneyAndPlace(inputs({ rent: null, housePrice: null, typicalPay: null }))
    );
    expect(result.rent).toBeNull();
    expect(result.housePrice).toBeNull();
    expect(result.takeHome.atTypicalMonthly).toBeNull();
    expect(result.summary.pay).toBeNull();
    expect(result.summary.rent).toBeNull();
  });

  it('ignores a typical pay of nothing', () => {
    const result = ready(
      computeMoneyAndPlace(inputs({ typicalPay: { annualPay: 0, national: true } }))
    );
    expect(result.rent?.atTypicalShare).toBeNull();
  });

  it('marks rent and house prices within the guides', () => {
    const result = ready(
      computeMoneyAndPlace(
        inputs({
          rent: { average: 900, month: '2026-10' },
          housePrice: { average: 200000, month: '2026-09' }
        })
      )
    );
    expect(result.rent?.withinGuide).toBe(true);
    expect(result.housePrice?.withinGuide).toBe(true);
  });

  it('exports the yardsticks', () => {
    expect(RENT_GUIDE_SHARE).toBe(0.3);
    expect(MORTGAGE_SALARY_MULTIPLE).toBe(4.5);
  });
});

describe('computePayVsPrices', () => {
  const ratio = (to: string, from: string): number => indexAt(to) / indexAt(from);

  it('needs two salaries', () => {
    expect(computePayVsPrices([], publishedSeries, latestPoint)).toEqual({
      status: 'needs_previous'
    });
    expect(
      computePayVsPrices([entry(58000, '2026-03-01T00:00:00.000Z')], publishedSeries, latestPoint)
    ).toEqual({ status: 'needs_previous' });
  });

  it('compares the two newest salaries with prices over the same months', () => {
    const result = computePayVsPrices(
      [
        entry(50000, '2024-06-01T00:00:00.000Z'),
        entry(55000, '2025-03-10T00:00:00.000Z'),
        entry(58000, '2026-03-10T00:00:00.000Z')
      ],
      publishedSeries,
      latestPoint
    );
    const prices = ratio('2026-03', '2025-03');
    expect(result).toEqual({
      status: 'ready',
      previous: { amount: 55000, month: '2025-03' },
      latest: { amount: 58000, month: '2026-03' },
      cpihStartMonth: '2025-03',
      cpihEndMonth: '2026-03',
      endMonthLag: false,
      startMonthSubstituted: false,
      endMonthSubstituted: false,
      nominalChangePct: (58000 / 55000 - 1) * 100,
      cpihChangePct: (prices - 1) * 100,
      realChangePct: (58000 / 55000 / prices - 1) * 100,
      latestInPreviousMoney: 58000 / prices,
      verdict: 'beat'
    });
  });

  it('says a rise fell behind or kept pace', () => {
    const behind = computePayVsPrices(
      [entry(55000, '2025-03-01T00:00:00.000Z'), entry(55100, '2026-03-01T00:00:00.000Z')],
      publishedSeries,
      latestPoint
    );
    expect(behind).toMatchObject({ status: 'ready', verdict: 'behind' });

    const flat = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 110 }
    ];
    const kept = computePayVsPrices(
      [entry(50000, '2025-03-01T00:00:00.000Z'), entry(55000, '2026-03-01T00:00:00.000Z')],
      flat,
      flat[1]!
    );
    expect(kept).toMatchObject({ status: 'ready', realChangePct: 0, verdict: 'in_line' });
  });

  it('keeps previous money exact, rounding only for display', () => {
    const flat = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 110 }
    ];
    const result = computePayVsPrices(
      [entry(500, '2025-03-01T00:00:00.000Z'), entry(900, '2026-03-01T00:00:00.000Z')],
      flat,
      flat[1]!
    );
    const exact = (result as { latestInPreviousMoney: number }).latestInPreviousMoney;
    expect(exact).toBeCloseTo(900 / 1.1, 10);
    expect(displayPounds(exact)).toBe(818);
    expect(displayPounds(58000 / 1.034, 100)).toBe(56100);
  });

  it('explains two salaries in the same month', () => {
    expect(
      computePayVsPrices(
        [entry(55000, '2026-03-01T00:00:00.000Z'), entry(58000, '2026-03-20T00:00:00.000Z')],
        publishedSeries,
        latestPoint
      )
    ).toEqual({ status: 'same_month' });
  });

  it('explains a previous salary older than the stored prices', () => {
    expect(
      computePayVsPrices(
        [entry(40000, '2019-01-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
        publishedSeries,
        latestPoint
      )
    ).toEqual({ status: 'too_old', seriesStart: '2024-01' });
    expect(
      computePayVsPrices(
        [entry(40000, '2025-01-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
        [],
        null
      )
    ).toEqual({ status: 'too_old', seriesStart: null });
  });

  it('runs prices to the latest published month when the newest salary is newer', () => {
    const result = computePayVsPrices(
      [entry(55000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-12-05T00:00:00.000Z')],
      publishedSeries,
      latestPoint
    );
    expect(result).toMatchObject({
      status: 'ready',
      latest: { amount: 58000, month: '2026-12' },
      cpihEndMonth: '2026-11',
      endMonthLag: true
    });
  });

  it("waits when neither salary's month is published yet", () => {
    expect(
      computePayVsPrices(
        [entry(55000, '2026-11-01T00:00:00.000Z'), entry(58000, '2026-12-05T00:00:00.000Z')],
        publishedSeries,
        latestPoint
      )
    ).toEqual({ status: 'not_published_yet' });
  });

  it('uses the nearest published month for one missing inside the series, the earlier on a tie', () => {
    const salaries = [
      entry(55000, '2025-03-01T00:00:00.000Z'),
      entry(58000, '2026-03-01T00:00:00.000Z')
    ];
    const gappy = publishedSeries.filter((p) => p.month !== '2025-03');
    expect(computePayVsPrices(salaries, gappy, latestPoint)).toMatchObject({
      status: 'ready',
      previous: { month: '2025-03' },
      cpihStartMonth: '2025-02',
      startMonthSubstituted: true,
      endMonthSubstituted: false,
      cpihChangePct: (ratio('2026-03', '2025-02') - 1) * 100
    });
    const noEnd = publishedSeries.filter((p) => p.month !== '2026-03');
    expect(computePayVsPrices(salaries, noEnd, latestPoint)).toMatchObject({
      cpihStartMonth: '2025-03',
      cpihEndMonth: '2026-02',
      startMonthSubstituted: false,
      endMonthSubstituted: true
    });
    // two months gone: the nearer one either side wins
    const wide = publishedSeries.filter((p) => p.month !== '2025-03' && p.month !== '2025-02');
    expect(computePayVsPrices(salaries, wide, latestPoint)).toMatchObject({
      cpihStartMonth: '2025-04'
    });
  });

  it('never makes both ends the same month when filling a gap', () => {
    // salaries a month apart with the earlier one's month missing: its nearest months are the
    // month before and the later salary's own month, which is the other end, so the earlier wins
    const gappy = publishedSeries.filter((p) => p.month !== '2025-10');
    expect(
      computePayVsPrices(
        [entry(55000, '2025-10-01T00:00:00.000Z'), entry(58000, '2025-11-01T00:00:00.000Z')],
        gappy,
        latestPoint
      )
    ).toMatchObject({ cpihStartMonth: '2025-09', cpihEndMonth: '2025-11' });
    // the later salary's month missing, with the earlier salary in the month before it
    expect(
      computePayVsPrices(
        [entry(55000, '2025-09-01T00:00:00.000Z'), entry(58000, '2025-10-01T00:00:00.000Z')],
        gappy,
        latestPoint
      )
    ).toMatchObject({
      cpihStartMonth: '2025-09',
      cpihEndMonth: '2025-11',
      endMonthSubstituted: true
    });
  });

  it('is unavailable with no published month to use', () => {
    expect(
      computePayVsPrices(
        [entry(55000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-12-01T00:00:00.000Z')],
        publishedSeries,
        null
      )
    ).toEqual({ status: 'unavailable' });
  });

  describe('no rise', () => {
    it('says how long since the salary changed and how far prices rose since', () => {
      const result = computePayVsPrices(
        [
          entry(55000, '2024-03-01T00:00:00.000Z'),
          entry(58000, '2025-03-01T00:00:00.000Z', 'settings'),
          entry(58000, '2026-03-01T00:00:00.000Z', 'unchanged')
        ],
        publishedSeries,
        latestPoint
      );
      const prices = ratio('2026-11', '2025-03');
      expect(result).toEqual({
        status: 'no_rise',
        amount: 58000,
        sinceMonth: '2025-03',
        cpihStartMonth: '2025-03',
        sinceMonthSubstituted: false,
        cpihEndMonth: '2026-11',
        cpihChangePct: (prices - 1) * 100,
        realChangePct: (1 / prices - 1) * 100,
        verdict: 'behind'
      });
    });

    it('walks back through every matching entry, even when all match', () => {
      const result = computePayVsPrices(
        [
          entry(58000, '2024-02-01T00:00:00.000Z', 'onboarding'),
          entry(58000, '2025-02-01T00:00:00.000Z', 'unchanged'),
          entry(58000, '2026-02-01T00:00:00.000Z', 'unchanged')
        ],
        publishedSeries,
        latestPoint
      );
      expect(result).toMatchObject({ status: 'no_rise', sinceMonth: '2024-02' });
    });

    it('is too old, unpublished or unavailable like a rise', () => {
      expect(
        computePayVsPrices(
          [entry(58000, '2019-01-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
          publishedSeries,
          latestPoint
        )
      ).toEqual({ status: 'too_old', seriesStart: '2024-01' });
      expect(
        computePayVsPrices(
          [entry(58000, '2026-11-01T00:00:00.000Z'), entry(58000, '2026-12-01T00:00:00.000Z')],
          publishedSeries,
          latestPoint
        )
      ).toEqual({ status: 'not_published_yet' });
      expect(
        computePayVsPrices(
          [entry(58000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
          publishedSeries.filter((p) => p.month !== '2025-03'),
          latestPoint
        )
      ).toMatchObject({
        status: 'no_rise',
        sinceMonth: '2025-03',
        cpihStartMonth: '2025-02',
        sinceMonthSubstituted: true
      });
      // the latest month itself is the only point: nothing to compare from
      expect(
        computePayVsPrices(
          [entry(58000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
          [{ month: '2024-01', index: 100 }, latestPoint].filter((p) => p.month !== '2024-01'),
          latestPoint
        )
      ).toEqual({ status: 'too_old', seriesStart: '2026-11' });
    });

    it('keeps pace when prices did not move', () => {
      const flat = [
        { month: '2025-03', index: 100 },
        { month: '2026-03', index: 100 }
      ];
      expect(
        computePayVsPrices(
          [entry(58000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
          flat,
          flat[1]!
        )
      ).toMatchObject({ status: 'no_rise', cpihChangePct: 0, verdict: 'in_line' });
    });
  });
});

describe('buildMoneyAndPlaceSummary', () => {
  const rent = (share: number): RentSummary => ({
    average: 1000,
    month: '2026-10',
    share,
    withinGuide: share <= 0.3,
    leftAfterRent: 1000,
    atTypicalShare: null
  });
  const house = (ratio: number): HousePriceSummary => ({
    average: 300000,
    month: '2026-09',
    ratio,
    withinGuide: ratio <= 4.5,
    lenderMax: 200000,
    atTypicalRatio: null
  });
  const beat: PayVsPrices = {
    status: 'ready',
    previous: { amount: 55000, month: '2025-03' },
    latest: { amount: 58000, month: '2026-03' },
    cpihStartMonth: '2025-03',
    cpihEndMonth: '2026-03',
    endMonthLag: false,
    startMonthSubstituted: false,
    endMonthSubstituted: false,
    nominalChangePct: 5.5,
    cpihChangePct: 3.4,
    realChangePct: 2,
    latestInPreviousMoney: 56100,
    verdict: 'beat'
  };
  const base = {
    salary: 58000,
    typicalPay: { annualPay: 64000, national: false },
    workRegion: 'London',
    rent: rent(0.44),
    housePrice: house(6.7),
    payVsPrices: beat
  };

  it("builds the mock-up's line: below typical, and rent over the guide, beat inflation", () => {
    expect(buildMoneyAndPlaceSummary(base)).toEqual({
      pay: { comparison: 'below', national: false, workRegion: 'London' },
      rent: { share: 0.44, withinGuide: false },
      connector: 'and',
      trailing: { kind: 'inflation', verdict: 'beat' },
      tone: 'warning'
    });
  });

  it('uses "though" when pay and rent point different ways', () => {
    const summary = buildMoneyAndPlaceSummary({
      ...base,
      typicalPay: { annualPay: 50000, national: false }
    });
    expect(summary.pay?.comparison).toBe('above');
    expect(summary.connector).toBe('though');
  });

  it('is positive when nothing is stretched, and says in line at typical pay', () => {
    const summary = buildMoneyAndPlaceSummary({
      ...base,
      typicalPay: { annualPay: 58000, national: true },
      rent: rent(0.25)
    });
    expect(summary.pay).toEqual({ comparison: 'in_line', national: true, workRegion: 'London' });
    expect(summary.connector).toBe('and');
    expect(summary.tone).toBe('positive');
  });

  it('has no connector with only pay or only rent', () => {
    expect(buildMoneyAndPlaceSummary({ ...base, rent: null }).connector).toBeNull();
    expect(buildMoneyAndPlaceSummary({ ...base, typicalPay: null }).connector).toBeNull();
  });

  it('warns when pay fell behind inflation', () => {
    const summary = buildMoneyAndPlaceSummary({
      ...base,
      typicalPay: { annualPay: 50000, national: false },
      rent: rent(0.2),
      payVsPrices: { ...beat, realChangePct: -1, verdict: 'behind' }
    });
    expect(summary.trailing).toEqual({ kind: 'inflation', verdict: 'behind' });
    expect(summary.tone).toBe('warning');
  });

  it('says there has been no rise when the salary is unchanged and prices rose', () => {
    const summary = buildMoneyAndPlaceSummary({
      ...base,
      typicalPay: { annualPay: 50000, national: false },
      rent: rent(0.2),
      payVsPrices: {
        status: 'no_rise',
        amount: 58000,
        sinceMonth: '2025-03',
        cpihStartMonth: '2025-03',
        sinceMonthSubstituted: false,
        cpihEndMonth: '2026-11',
        cpihChangePct: 5.2,
        realChangePct: -4.9,
        verdict: 'behind'
      }
    });
    expect(summary.trailing).toEqual({
      kind: 'no_rise',
      sinceMonth: '2025-03',
      cpihChangePct: 5.2
    });
    expect(summary.tone).toBe('warning');
  });

  it('falls back to house prices when there is no inflation comparison', () => {
    const above = buildMoneyAndPlaceSummary({ ...base, payVsPrices: { status: 'needs_previous' } });
    expect(above.trailing).toEqual({ kind: 'house', ratio: 6.7, withinGuide: false });
    const flatNoRise = buildMoneyAndPlaceSummary({
      ...base,
      payVsPrices: {
        status: 'no_rise',
        amount: 58000,
        sinceMonth: '2025-03',
        cpihStartMonth: '2025-03',
        sinceMonthSubstituted: false,
        cpihEndMonth: '2026-11',
        cpihChangePct: 0,
        realChangePct: 0,
        verdict: 'in_line'
      }
    });
    expect(flatNoRise.trailing?.kind).toBe('house');
    expect(
      buildMoneyAndPlaceSummary({
        ...base,
        housePrice: null,
        payVsPrices: { status: 'same_month' }
      }).trailing
    ).toBeNull();
  });

  it('is positive on house prices alone within the guide, else neutral', () => {
    const only = {
      ...base,
      typicalPay: null,
      rent: null,
      payVsPrices: { status: 'needs_previous' } as const
    };
    expect(buildMoneyAndPlaceSummary({ ...only, housePrice: house(4) }).tone).toBe('positive');
    expect(buildMoneyAndPlaceSummary({ ...only, housePrice: house(6) }).tone).toBe('neutral');
    expect(buildMoneyAndPlaceSummary({ ...only, housePrice: null }).tone).toBe('neutral');
  });
});

describe('robustness', () => {
  it("matches the mock-up's hand-worked rise: £55,000 → £58,000 while prices rose 3.4%", () => {
    // 58,000 ÷ 55,000 = 1.054545 (+5.45%, shown 5.5%); ÷ 1.034 = 58,000 ÷ 56,870 = 1.0198699 (+1.99%, shown 2.0%);
    // 58,000 ÷ 1.034 = £56,092.84, shown as £56,100 in March 2025 money
    const cpih = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 103.4 }
    ];
    const result = computePayVsPrices(
      [entry(55000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
      cpih,
      cpih[1]!
    );
    if (result.status !== 'ready') {
      throw new Error('expected ready');
    }
    expect(result.nominalChangePct).toBeCloseTo(5.454545, 5);
    expect(result.cpihChangePct).toBeCloseTo(3.4, 10);
    expect(result.realChangePct).toBeCloseTo(1.986988, 5);
    expect(result.latestInPreviousMoney).toBeCloseTo(56092.843, 2);
    expect(result.verdict).toBe('beat');
    expect(displayNumber(result.nominalChangePct, 1)).toBe(5.5);
    expect(displayNumber(result.realChangePct, 1)).toBe(2);
    expect(displayPounds(result.latestInPreviousMoney, 100)).toBe(56100);
  });

  it('judges a tiny fall as behind on the exact figure, and shows it as 0.0%, never -0.0%', () => {
    const cpih = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 100.04 }
    ];
    const result = computePayVsPrices(
      [entry(50000, '2025-03-01T00:00:00.000Z'), entry(50001, '2026-03-01T00:00:00.000Z')],
      cpih,
      cpih[1]!
    );
    const real = (result as { realChangePct: number }).realChangePct;
    expect(real).toBeLessThan(0);
    expect(result).toMatchObject({ verdict: 'behind' });
    expect(Object.is(displayNumber(real, 1), -0)).toBe(false);
    expect(displayNumber(real, 1)).toBe(0);
  });

  it('reads equal pay and price rises as kept pace despite floating-point noise', () => {
    const cpih = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 110.00000000000001 }
    ];
    expect(
      computePayVsPrices(
        [entry(50000, '2025-03-01T00:00:00.000Z'), entry(55000, '2026-03-01T00:00:00.000Z')],
        cpih,
        cpih[1]!
      )
    ).toMatchObject({ verdict: 'in_line' });
  });

  it('judges rent and house prices against the guides on the exact figures', () => {
    const own = ready(computeMoneyAndPlace(inputs())).takeHome.monthly;
    const atGuide = ready(
      computeMoneyAndPlace(inputs({ rent: { average: own * 0.3, month: '2026-10' } }))
    );
    expect(atGuide.rent?.withinGuide).toBe(true);
    const justOver = ready(
      computeMoneyAndPlace(inputs({ rent: { average: own * 0.3 + 1, month: '2026-10' } }))
    );
    expect(justOver.rent?.withinGuide).toBe(false);
    expect(
      ready(computeMoneyAndPlace(inputs({ housePrice: { average: 261000, month: '2026-09' } })))
        .housePrice?.withinGuide
    ).toBe(true);
    expect(
      ready(computeMoneyAndPlace(inputs({ housePrice: { average: 261001, month: '2026-09' } })))
        .housePrice?.withinGuide
    ).toBe(false);
  });

  it('rounds for display only, to the step asked for', () => {
    expect(displayPct(0.44179)).toBe(44);
    expect(displayPct(0.44179, 1)).toBe(44.2);
    expect(displayPounds(3350.42)).toBe(3350);
    expect(displayPounds(261049, 1000)).toBe(261000);
    expect(Object.is(displayPounds(-0.2), -0)).toBe(false);
    expect(Object.is(displayPct(-0.000001, 1), -0)).toBe(false);
  });

  it('drops damaged stored figures instead of dividing by zero', () => {
    const result = ready(
      computeMoneyAndPlace(
        inputs({
          typicalPay: { annualPay: Number.NaN, national: false },
          rent: { average: 0, month: '2026-10' },
          housePrice: { average: -5, month: '2026-09' }
        })
      )
    );
    expect(result.typicalPay).toBeNull();
    expect(result.rent).toBeNull();
    expect(result.housePrice).toBeNull();
  });

  it('skips damaged CPIH points and salary entries', () => {
    const cpih = [
      { month: '2025-03', index: 0 },
      { month: '2025-04', index: 100 },
      { month: 'bad', index: 101 },
      { month: '2026-03', index: 103 }
    ];
    expect(
      computePayVsPrices(
        [entry(55000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
        cpih,
        cpih[3]!
      )
    ).toEqual({ status: 'too_old', seriesStart: '2025-04' });
    expect(
      computePayVsPrices(
        [
          entry(0, '2025-03-01T00:00:00.000Z'),
          entry(58000, 'not a date'),
          entry(58000, '2026-03-01T00:00:00.000Z')
        ],
        cpih,
        cpih[3]!
      )
    ).toEqual({ status: 'needs_previous' });
    expect(
      computePayVsPrices(
        [entry(55000, '2025-04-01T00:00:00.000Z'), entry(58000, '2026-12-01T00:00:00.000Z')],
        cpih,
        { month: '2026-11', index: Number.POSITIVE_INFINITY }
      )
    ).toEqual({ status: 'unavailable' });
  });

  it('gives no rent share when a 100% pension leaves no take-home', () => {
    const result = ready(
      computeMoneyAndPlace(inputs({ profile: { ...sam, studentLoan: null, pensionPct: 100 } }))
    );
    expect(result.takeHome.monthly).toBe(0);
    expect(result.rent).toBeNull();
  });
});

describe('computeUsMoneyAndPlace (openspec us-take-home-living)', () => {
  // Maya: lives and works in California, single, 5% 401(k) (spec scenario)
  const maya: UsMoneyAndPlaceProfile = {
    salary: 142000,
    location: 'California',
    locationGss: 'US-CA',
    homeLocation: null,
    homeLocationGss: null,
    liveWhereYouWork: true,
    filingStatus: 'single',
    retirement401kPct: 5
  };
  // a division series from Dec 2017 with October 2025 missing, like the real one
  const division: CpihPointLike[] = Array.from({ length: 108 }, (_, i) => {
    const total = 2017 * 12 + 11 + i;
    const month = `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
    return { month, index: Math.round(250 * 1.003 ** i * 1000) / 1000 };
  }).filter((p) => p.month !== '2025-10' && p.month <= '2026-11');
  const usLatest = division.at(-1)!;
  const usInputs = (overrides: Partial<UsMoneyAndPlaceInputs> = {}): UsMoneyAndPlaceInputs => ({
    profile: maya,
    typicalPay: { annualPay: 155000, national: false },
    rent: { average: 2160, year: 2025 },
    homeValue: { average: 770700, year: 2025 },
    cpi: { series: division, latest: usLatest },
    cpiScope: {
      divisionId: 'CUUR0490SA0',
      divisionName: 'Pacific',
      states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA']
    },
    entries: [entry(135000, '2025-03-01T00:00:00.000Z'), entry(142000, '2026-03-01T00:00:00.000Z')],
    ...overrides
  });
  const ready = (overrides: Partial<UsMoneyAndPlaceInputs> = {}): UsMoneyAndPlaceReady =>
    computeUsMoneyAndPlace(usInputs(overrides)) as UsMoneyAndPlaceReady;

  it('works out California take-home, rent, home value and division prices in dollars', () => {
    const result = ready();
    const own = calculateUsTakeHome({
      gross: 142000,
      state: 'US-CA',
      filingStatus: 'single',
      retirement401kPct: 5
    });
    const atTypical = calculateUsTakeHome({
      gross: 155000,
      state: 'US-CA',
      filingStatus: 'single',
      retirement401kPct: 5
    });
    expect(result).toMatchObject({
      status: 'ready',
      country: 'usa',
      currency: 'USD',
      salary: 142000,
      takeHome: {
        monthly: own.netMonthly,
        taxYear: '2026',
        stateCode: 'US-CA',
        stateName: 'California',
        filingStatus: 'single',
        retirement401kPct: 5,
        assumedDefaults: false,
        taxes401k: false,
        hasLocalIncomeTax: false,
        hasStateIncomeTax: true,
        payrollTaxes: ['caSdi'],
        atTypicalMonthly: atTypical.netMonthly
      },
      rent: {
        average: 2160,
        year: 2025,
        share: 2160 / own.netMonthly,
        withinGuide: 2160 / own.netMonthly <= RENT_GUIDE_SHARE,
        leftAfterRent: own.netMonthly - 2160,
        atTypicalShare: 2160 / atTypical.netMonthly
      },
      homeValue: {
        average: 770700,
        year: 2025,
        ratio: 770700 / 142000,
        atTypicalRatio: 770700 / 155000
      },
      payVsPrices: { status: 'ready', cpihStartMonth: '2025-03', cpihEndMonth: '2026-03' },
      cpiScope: { divisionName: 'Pacific' }
    });
  });

  it('carries no UK field', () => {
    const result = ready() as unknown as Record<string, Record<string, unknown>>;
    expect(result).not.toHaveProperty('housePrice');
    expect(result.takeHome).not.toHaveProperty('taxRegion');
    expect(result.takeHome).not.toHaveProperty('pensionPct');
    expect(result.takeHome).not.toHaveProperty('studentLoan');
    expect(result.homeValue).not.toHaveProperty('lenderMax');
    expect(result.homeValue).not.toHaveProperty('withinGuide');
  });

  it('says it assumed single and no 401(k) when nothing is saved', () => {
    const result = ready({ profile: { ...maya, filingStatus: null, retirement401kPct: null } });
    expect(result.takeHome).toMatchObject({
      filingStatus: 'single',
      retirement401kPct: 0,
      assumedDefaults: true
    });
    expect(
      ready({ profile: { ...maya, filingStatus: null, retirement401kPct: 3 } }).takeHome
        .assumedDefaults
    ).toBe(false);
  });

  it('says when no state income tax is taken, as in Texas', () => {
    const tx = { ...maya, location: 'Texas', locationGss: 'US-TX' };
    expect(ready({ profile: tx }).takeHome).toMatchObject({
      hasStateIncomeTax: false,
      payrollTaxes: []
    });
  });

  it('flags local income tax and a state that taxes the 401(k)', () => {
    const pa = { ...maya, location: 'Pennsylvania', locationGss: 'US-PA' };
    expect(ready({ profile: pa }).takeHome).toMatchObject({
      taxes401k: true,
      hasLocalIncomeTax: true,
      payrollTaxes: ['paUi']
    });
  });

  it('uses where they live, with no typical pay when they work in the UK', () => {
    const result = ready({
      profile: {
        ...maya,
        salary: 102000,
        location: 'London',
        locationGss: 'E12000007',
        liveWhereYouWork: false,
        homeLocation: 'New York',
        homeLocationGss: 'US-NY'
      },
      typicalPay: null
    });
    expect(result.takeHome).toMatchObject({
      stateCode: 'US-NY',
      payrollTaxes: ['nyPfl', 'nyDbl'],
      atTypicalMonthly: null
    });
    expect(result.typicalPay).toBeNull();
    expect(result.rent?.atTypicalShare).toBeNull();
    expect(result.homeValue?.atTypicalRatio).toBeNull();
    expect(result.summary.pay).toBeNull();
  });

  it('fills the missing October 2025 with September (spec scenario)', () => {
    const result = ready({
      entries: [
        entry(135000, '2025-10-01T00:00:00.000Z'),
        entry(142000, '2026-10-01T00:00:00.000Z')
      ]
    });
    expect(result.payVsPrices).toMatchObject({
      status: 'ready',
      previous: { month: '2025-10' },
      cpihStartMonth: '2025-09',
      startMonthSubstituted: true,
      cpihEndMonth: '2026-10'
    });
  });

  it('is too old before December 2017 (spec scenario)', () => {
    expect(
      ready({
        entries: [
          entry(90000, '2017-10-01T00:00:00.000Z'),
          entry(142000, '2026-10-01T00:00:00.000Z')
        ]
      }).payVsPrices
    ).toEqual({ status: 'too_old', seriesStart: '2017-12' });
  });

  it('ends the summary on home value with no lender guide when prices are unavailable', () => {
    const result = ready({ entries: [entry(142000, '2026-03-01T00:00:00.000Z')] });
    expect(result.payVsPrices).toEqual({ status: 'needs_previous' });
    expect(result.summary.trailing).toEqual({
      kind: 'house',
      ratio: 770700 / 142000,
      withinGuide: null
    });
  });

  it('shows "no figure" states rather than failing when nothing is stored yet', () => {
    const result = ready({
      rent: null,
      homeValue: { average: 0, year: 2025 },
      cpi: { series: [], latest: null },
      cpiScope: null,
      typicalPay: { annualPay: Number.NaN, national: false }
    });
    expect(result).toMatchObject({
      rent: null,
      homeValue: null,
      cpiScope: null,
      typicalPay: null,
      payVsPrices: { status: 'too_old', seriesStart: null }
    });
    expect(result.summary).toMatchObject({
      pay: null,
      rent: null,
      trailing: null,
      tone: 'neutral'
    });
  });

  it('needs a salary and a US place to live', () => {
    expect(computeUsMoneyAndPlace(usInputs({ profile: { ...maya, salary: null } }))).toEqual({
      status: 'missing_salary'
    });
    expect(
      computeUsMoneyAndPlace(usInputs({ profile: { ...maya, location: null, locationGss: null } }))
    ).toEqual({ status: 'missing_place' });
    expect(
      computeUsMoneyAndPlace(
        usInputs({ profile: { ...maya, location: 'London', locationGss: 'E12000007' } })
      )
    ).toEqual({ status: 'missing_place' });
  });

  it('gives no rent share on a take-home of nothing', () => {
    expect(ready({ profile: { ...maya, retirement401kPct: 100 } }).rent).toBeNull();
  });
});

describe('takeHomeSettingsFor (openspec us-job-comparisons)', () => {
  const ukResident: TakeHomeSettingsProfile = {
    country: 'uk',
    locationGss: 'E12000007',
    homeLocationGss: null,
    liveWhereYouWork: true,
    studentLoan: 'plan2',
    pensionPct: 5,
    pensionMethod: 'relief_at_source',
    filingStatus: null,
    retirement401kPct: null
  };
  const usResident: TakeHomeSettingsProfile = {
    country: 'usa',
    locationGss: 'US-CA',
    homeLocationGss: null,
    liveWhereYouWork: true,
    studentLoan: null,
    pensionPct: null,
    pensionMethod: null,
    filingStatus: 'head_of_household',
    retirement401kPct: 8
  };

  it('uses the saved settings for the country they live in', () => {
    expect(takeHomeSettingsFor(ukResident, 'uk')).toEqual({
      studentLoan: 'plan2',
      pensionPct: 5,
      pensionMethod: 'relief_at_source'
    });
    expect(takeHomeSettingsFor(usResident, 'usa')).toEqual({
      filingStatus: 'head_of_household',
      retirement401kPct: 8
    });
  });

  it('carries the home retirement percentage into the other country when none is saved there', () => {
    expect(takeHomeSettingsFor(ukResident, 'usa')).toEqual({
      filingStatus: 'single',
      retirement401kPct: 5
    });
    expect(takeHomeSettingsFor(usResident, 'uk')).toEqual({
      studentLoan: null,
      pensionPct: 8,
      pensionMethod: 'salary_sacrifice'
    });
  });

  it("keeps the other country's own saved percentage over the home one", () => {
    expect(takeHomeSettingsFor({ ...ukResident, retirement401kPct: 3 }, 'usa')).toEqual({
      filingStatus: 'single',
      retirement401kPct: 3
    });
    expect(takeHomeSettingsFor({ ...usResident, pensionPct: 0 }, 'uk').pensionPct).toBe(0);
  });

  it('defaults to nothing saved at home when no percentage is set anywhere', () => {
    const bare = { ...ukResident, studentLoan: null, pensionPct: null, pensionMethod: null };
    expect(takeHomeSettingsFor(bare, 'uk')).toEqual({
      studentLoan: null,
      pensionPct: 0,
      pensionMethod: 'salary_sacrifice'
    });
    expect(takeHomeSettingsFor(bare, 'usa')).toEqual({
      filingStatus: 'single',
      retirement401kPct: 0
    });
    const bareUs = { ...usResident, filingStatus: null, retirement401kPct: null };
    expect(takeHomeSettingsFor(bareUs, 'usa')).toEqual({
      filingStatus: 'single',
      retirement401kPct: 0
    });
  });

  it('goes by where they live, not where they work', () => {
    // works in California, lives in London: home is the UK
    const crossBorder = {
      ...ukResident,
      country: 'usa' as const,
      locationGss: 'US-CA',
      homeLocationGss: 'E12000007',
      liveWhereYouWork: false
    };
    expect(takeHomeSettingsFor(crossBorder, 'usa').retirement401kPct).toBe(5);
  });
});
