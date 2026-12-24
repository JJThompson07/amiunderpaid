import { describe, expect, it } from 'vitest';
import {
  buildMoneyAndPlaceSummary,
  computeMoneyAndPlace,
  computePayVsPrices,
  MORTGAGE_SALARY_MULTIPLE,
  placeContextOf,
  RENT_GUIDE_SHARE,
  taxRegionForGss
} from '../moneyAndPlace';
import type {
  CpihPointLike,
  HousePriceSummary,
  MoneyAndPlaceInputs,
  MoneyAndPlaceProfile,
  MoneyAndPlaceReady,
  PayVsPrices,
  RentSummary
} from '../moneyAndPlace';
import { calculateTakeHome } from '../takeHomePay';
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

const ready = (result: ReturnType<typeof computeMoneyAndPlace>): MoneyAndPlaceReady => {
  if (result.status !== 'ready') {
    throw new Error(`expected ready, got ${result.status}`);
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

  it("works out Sam's figures as in the mock-up", () => {
    const result = ready(computeMoneyAndPlace(inputs()));
    expect(result.place.placeMode).toBe('both');
    expect(result.takeHome).toMatchObject({
      monthly: 3350,
      taxRegion: 'rUK',
      studentLoan: 'plan2',
      pensionPct: 5,
      pensionMethod: 'salary_sacrifice',
      assumedNone: false,
      pensionReliefClaimable: 0
    });
    expect(result.takeHome.atTypicalMonthly).toBe(
      Math.round(
        calculateTakeHome({
          gross: 64000,
          taxRegion: 'rUK',
          studentLoans: ['plan2'],
          pensionPct: 5,
          pensionMethod: 'salary_sacrifice'
        }).netMonthly
      )
    );
    expect(result.rent).toEqual({
      average: 1480,
      month: '2026-10',
      share: 0.442,
      withinGuide: false,
      leftAfterRent: 1870,
      atTypicalShare: expect.any(Number)
    });
    expect(result.housePrice).toEqual({
      average: 388000,
      month: '2026-09',
      ratio: 6.7,
      withinGuide: false,
      lenderMax: 261000,
      atTypicalRatio: 6.1
    });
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
      Math.round(calculateTakeHome({ gross: 58000, taxRegion: 'rUK' }).netMonthly)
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
      expect(result.takeHome.monthly).toBe(Math.round(expected.netMonthly));
      expect(result.takeHome.pensionReliefClaimable).toBe(
        Math.round(expected.pensionReliefClaimable)
      );
    }
  );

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
      nominalChangePct: 5.5,
      cpihChangePct: Math.round((prices - 1) * 1000) / 10,
      realChangePct: Math.round((58000 / 55000 / prices - 1) * 1000) / 10,
      latestInPreviousMoney: Math.round(58000 / prices / 100) * 100,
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

  it('keeps small salaries to the pound in previous money', () => {
    const flat = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 110 }
    ];
    const result = computePayVsPrices(
      [entry(500, '2025-03-01T00:00:00.000Z'), entry(900, '2026-03-01T00:00:00.000Z')],
      flat,
      flat[1]!
    );
    expect(result).toMatchObject({ latestInPreviousMoney: 818 });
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

  it('is unavailable when a month is missing from the series', () => {
    const gappy = publishedSeries.filter((p) => p.month !== '2025-03');
    expect(
      computePayVsPrices(
        [entry(55000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
        gappy,
        latestPoint
      )
    ).toEqual({ status: 'unavailable' });
    const noEnd = publishedSeries.filter((p) => p.month !== '2026-03');
    expect(
      computePayVsPrices(
        [entry(55000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
        noEnd,
        latestPoint
      )
    ).toEqual({ status: 'unavailable' });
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
        cpihEndMonth: '2026-11',
        cpihChangePct: Math.round((prices - 1) * 1000) / 10,
        realChangePct: Math.round((1 / prices - 1) * 1000) / 10,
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
      ).toEqual({ status: 'unavailable' });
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
      rent: { pct: 44, withinGuide: false },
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
    // 58,000 ÷ 55,000 = 1.05455 (+5.5%); ÷ 1.034 = 1.01987 (+2.0% real);
    // 58,000 ÷ 1.034 = £56,093, so £56,100 in March 2025 money
    const cpih = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 103.4 }
    ];
    expect(
      computePayVsPrices(
        [entry(55000, '2025-03-01T00:00:00.000Z'), entry(58000, '2026-03-01T00:00:00.000Z')],
        cpih,
        cpih[1]!
      )
    ).toMatchObject({
      nominalChangePct: 5.5,
      cpihChangePct: 3.4,
      realChangePct: 2,
      latestInPreviousMoney: 56100,
      verdict: 'beat'
    });
  });

  it('reads a tiny fall that rounds to 0.0% as kept pace, never -0', () => {
    const cpih = [
      { month: '2025-03', index: 100 },
      { month: '2026-03', index: 100.04 }
    ];
    const result = computePayVsPrices(
      [entry(50000, '2025-03-01T00:00:00.000Z'), entry(50001, '2026-03-01T00:00:00.000Z')],
      cpih,
      cpih[1]!
    );
    expect(result).toMatchObject({ realChangePct: 0, verdict: 'in_line' });
    expect(Object.is((result as { realChangePct: number }).realChangePct, -0)).toBe(false);
  });

  it('judges rent against the guide as shown: 30.04% shows as 30% and is within it', () => {
    const result = ready(
      computeMoneyAndPlace(inputs({ rent: { average: 1006.34, month: '2026-10' } }))
    );
    // 1006.34 ÷ 3350 = 0.30040
    expect(result.rent?.share).toBe(0.3);
    expect(result.rent?.withinGuide).toBe(true);
    const over = ready(computeMoneyAndPlace(inputs({ rent: { average: 1020, month: '2026-10' } })));
    // 1020 ÷ 3350 = 0.3045, shown as 30%... rounds to 30 too, so within
    expect(over.rent?.withinGuide).toBe(true);
    const clearlyOver = ready(
      computeMoneyAndPlace(inputs({ rent: { average: 1030, month: '2026-10' } }))
    );
    // 1030 ÷ 3350 = 0.3075, shown as 31%
    expect(clearlyOver.rent?.withinGuide).toBe(false);
  });

  it('judges house prices against 4.5× as shown: 4.54× shows as 4.5× and is within it', () => {
    const within = ready(
      computeMoneyAndPlace(inputs({ housePrice: { average: 263320, month: '2026-09' } }))
    );
    // 263,320 ÷ 58,000 = 4.54
    expect(within.housePrice).toMatchObject({ ratio: 4.5, withinGuide: true });
    const above = ready(
      computeMoneyAndPlace(inputs({ housePrice: { average: 266800, month: '2026-09' } }))
    );
    // 266,800 ÷ 58,000 = 4.6
    expect(above.housePrice).toMatchObject({ ratio: 4.6, withinGuide: false });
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
