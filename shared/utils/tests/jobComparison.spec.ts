import { describe, expect, it } from 'vitest';
import {
  type AdvertComparison,
  type AdvertComparisonInput,
  advertPayOf,
  type ComparedListing,
  type ComparisonBaseline,
  computeAdvertComparison,
  detectSalaryPeriod,
  FULL_TIME_HOURS_A_YEAR,
  isSignedInJobSortMode,
  matchesJobFilter,
  sortComparedListings,
  summariseJobComparisons
} from '../jobComparison';
import { calculateTakeHome } from '../takeHomePay';
import { calculateUsTakeHome } from '../usTakeHomePay';

const LONDON = { gss: 'E12000007', name: 'London' };
const SOUTH_EAST = { gss: 'E12000008', name: 'South East' };
const NORTH_WEST = { gss: 'E12000002', name: 'North West' };
const SCOTLAND = { gss: 'S92000003', name: 'Scotland' };
const NORTHERN_IRELAND = { gss: 'N92000002', name: 'Northern Ireland' };

const baseline: ComparisonBaseline = {
  salary: 58000,
  place: { work: LONDON, living: SOUTH_EAST, placeMode: 'both' },
  homeCountry: 'uk',
  homeCurrency: 'GBP',
  takeHome: {
    uk: { studentLoan: 'plan2', pensionPct: 5, pensionMethod: 'salary_sacrifice' },
    usa: { filingStatus: 'single', retirement401kPct: 5 }
  }
};

const net = (gross: number, taxRegion: 'rUK' | 'scotland' = 'rUK'): number =>
  calculateTakeHome({
    gross,
    taxRegion,
    studentLoans: ['plan2'],
    pensionPct: 5,
    pensionMethod: 'salary_sacrifice'
  }).netMonthly;

const rentByRegion = {
  [LONDON.gss]: 2250,
  [SOUTH_EAST.gss]: 1480,
  [NORTH_WEST.gss]: 1010,
  [SCOTLAND.gss]: 1000,
  [NORTHERN_IRELAND.gss]: 820
};
const typicalByRegion = {
  [LONDON.gss]: { annualPay: 64000, national: false },
  [SOUTH_EAST.gss]: { annualPay: 56000, national: false },
  [NORTH_WEST.gss]: { annualPay: 51000, national: false },
  [SCOTLAND.gss]: { annualPay: 47000, national: false },
  [NORTHERN_IRELAND.gss]: { annualPay: 52000, national: true }
};

const input = (overrides: Partial<AdvertComparisonInput> = {}): AdvertComparisonInput => ({
  salaryMin: 56000,
  salaryMax: 62000,
  place: { kind: 'region', region: NORTH_WEST },
  advertCountry: 'uk',
  advertCurrency: 'GBP',
  rentByRegion,
  typicalByRegion,
  socMatched: true,
  ...overrides
});

const compare = (overrides: Partial<AdvertComparisonInput> = {}): AdvertComparison =>
  computeAdvertComparison(baseline, input(overrides))!;

describe('advertPayOf', () => {
  it('takes the top of the range, or the one figure given', () => {
    expect(advertPayOf(56000, 62000)).toBe(62000);
    expect(advertPayOf(52000, 0)).toBe(52000);
    expect(advertPayOf(null, 52000)).toBe(52000);
  });

  it('is null for an advert with no usable salary', () => {
    expect(advertPayOf(0, 0)).toBeNull();
    expect(advertPayOf(null, undefined)).toBeNull();
    expect(advertPayOf(-5, Number.NaN)).toBeNull();
  });
});

describe('computeAdvertComparison', () => {
  it('gives no comparison for an advert with no salary', () => {
    expect(computeAdvertComparison(baseline, input({ salaryMin: 0, salaryMax: 0 }))).toBeNull();
  });

  it('works out a move: take-home, pay, after rent with the rent difference, typical there', () => {
    const result = compare();
    expect(result.isMove).toBe(true);
    expect(result.placeKind).toBe('region');
    expect(result.advertCountry).toBe('uk');
    expect(result.homeCurrency).toBe('GBP');
    expect(result.hourlyRate).toBeNull();
    expect(result.takeHomeReason).toBeNull();
    expect(result.regionName).toBe('North West');
    expect(result.advertPay).toBe(62000);
    expect(result.takeHomeDiffMonthly).toBeCloseTo(net(62000) - net(58000), 6);
    expect(result.payDiffAnnual).toBe(4000);
    expect(result.afterRentDiffMonthly).toBeCloseTo(net(62000) - 1010 - (net(58000) - 1480), 6);
    expect(result.afterRentReason).toBeNull();
    expect(result.typicalAnnual).toBe(51000);
    expect(result.typicalNational).toBe(false);
    expect(result.typicalRegionName).toBe('North West');
    expect(result.typicalDiffAnnual).toBe(11000);
    expect(result.typicalReason).toBeNull();
  });

  it('counts where they work and where they live as no move, with the same rent', () => {
    for (const region of [LONDON, SOUTH_EAST]) {
      const result = compare({ place: { kind: 'region', region } });
      expect(result.isMove).toBe(false);
      expect(result.afterRentDiffMonthly).toBe(result.takeHomeDiffMonthly);
    }
  });

  it('counts a remote advert as no move, with typical pay where they work', () => {
    const result = compare({ place: { kind: 'remote' }, salaryMin: 50000, salaryMax: 54000 });
    expect(result.placeKind).toBe('remote');
    expect(result.isMove).toBe(false);
    expect(result.regionGss).toBeNull();
    expect(result.afterRentDiffMonthly).toBe(result.takeHomeDiffMonthly);
    expect(result.payDiffAnnual).toBe(-4000);
    expect(result.typicalAnnual).toBe(64000);
    expect(result.typicalRegionName).toBe('London');
    expect(result.typicalDiffAnnual).toBe(-10000);
  });

  it('shows "–" for after rent and typical pay when the advert cannot be placed', () => {
    const result = compare({ place: { kind: 'unresolved' } });
    expect(result.isMove).toBeNull();
    expect(result.takeHomeDiffMonthly).toBeCloseTo(net(62000) - net(58000), 6);
    expect(result.afterRentDiffMonthly).toBeNull();
    expect(result.afterRentReason).toBe('unplaced');
    expect(result.typicalAnnual).toBeNull();
    expect(result.typicalReason).toBe('unplaced');
  });

  it('applies Scottish bands to a move to Scotland, and rUK bands at home', () => {
    const result = compare({ place: { kind: 'region', region: SCOTLAND } });
    expect(result.takeHomeDiffMonthly).toBeCloseTo(net(62000, 'scotland') - net(58000), 6);
  });

  it('keeps Scottish bands for someone living in Scotland on a no-move advert', () => {
    const scot: ComparisonBaseline = {
      ...baseline,
      place: { work: SCOTLAND, living: SCOTLAND, placeMode: 'same' }
    };
    const result = computeAdvertComparison(
      scot,
      input({ place: { kind: 'region', region: SCOTLAND } })
    )!;
    expect(result.isMove).toBe(false);
    expect(result.takeHomeDiffMonthly).toBeCloseTo(
      net(62000, 'scotland') - net(58000, 'scotland'),
      6
    );
  });

  it('uses the UK-wide figure for Northern Ireland, labelled national', () => {
    const result = compare({ place: { kind: 'region', region: NORTHERN_IRELAND } });
    expect(result.afterRentDiffMonthly).not.toBeNull();
    expect(result.typicalAnnual).toBe(52000);
    expect(result.typicalNational).toBe(true);
    expect(result.typicalRegionName).toBeNull();
  });

  it('says why when the search matched no job, or ONS has no figure', () => {
    expect(compare({ socMatched: false }).typicalReason).toBe('no_match');
    const noFigure = compare({ typicalByRegion: {} });
    expect(noFigure.typicalReason).toBe('no_figure');
    expect(noFigure.typicalDiffAnnual).toBeNull();
  });

  it('shows "–" after rent for a move when a rent figure is missing', () => {
    const result = compare({ rentByRegion: { [SOUTH_EAST.gss]: 1480 } });
    expect(result.afterRentDiffMonthly).toBeNull();
    expect(result.afterRentReason).toBe('no_rent');
  });

  it('assumes no loan and no pension when none is saved', () => {
    const bare: ComparisonBaseline = {
      ...baseline,
      takeHome: {
        ...baseline.takeHome,
        uk: { studentLoan: null, pensionPct: 0, pensionMethod: 'salary_sacrifice' }
      }
    };
    const result = computeAdvertComparison(
      bare,
      input({ place: { kind: 'region', region: LONDON } })
    )!;
    const plain = (gross: number): number => calculateTakeHome({ gross }).netMonthly;
    expect(result.takeHomeDiffMonthly).toBeCloseTo(plain(62000) - plain(58000), 6);
  });
});

describe('detectSalaryPeriod (openspec us-job-comparisons)', () => {
  it('reads how a free-text salary is quoted', () => {
    expect(detectSalaryPeriod('$25 per hour')).toBe('hour');
    expect(detectSalaryPeriod('$25/hr')).toBe('hour');
    expect(detectSalaryPeriod('$2,946.43 per week')).toBe('week');
    expect(detectSalaryPeriod('$800/wk')).toBe('week');
    expect(detectSalaryPeriod('$5,000 per month')).toBe('month');
    expect(detectSalaryPeriod('$4k/mo')).toBe('month');
    // plural abbreviations too
    expect(detectSalaryPeriod('$25/hrs')).toBe('hour');
    expect(detectSalaryPeriod('$800/wks')).toBe('week');
    expect(detectSalaryPeriod('$4k/mos')).toBe('month');
    expect(detectSalaryPeriod('$97k - $206k')).toBe('year');
  });

  it('is null for text with no figure', () => {
    expect(detectSalaryPeriod('Competitive')).toBeNull();
    expect(detectSalaryPeriod('')).toBeNull();
    expect(detectSalaryPeriod(undefined)).toBeNull();
    expect(detectSalaryPeriod(42)).toBeNull();
  });
});

describe('computeAdvertComparison in the US and across countries (us-job-comparisons)', () => {
  const CALIFORNIA = { gss: 'US-CA', name: 'California' };
  const TEXAS = { gss: 'US-TX', name: 'Texas' };
  const RATE = 1.25;
  const usBaseline: ComparisonBaseline = {
    salary: 142000,
    place: { work: CALIFORNIA, living: CALIFORNIA, placeMode: 'same' },
    homeCountry: 'usa',
    homeCurrency: 'USD',
    takeHome: {
      uk: { studentLoan: null, pensionPct: 5, pensionMethod: 'salary_sacrifice' },
      usa: { filingStatus: 'single', retirement401kPct: 5 }
    }
  };
  const usNet = (gross: number, state: string): number =>
    calculateUsTakeHome({ gross, state, filingStatus: 'single', retirement401kPct: 5 }).netMonthly;
  const usInput = (overrides: Partial<AdvertComparisonInput> = {}): AdvertComparisonInput => ({
    salaryMin: 140000,
    salaryMax: 160000,
    place: { kind: 'region', region: TEXAS },
    advertCountry: 'usa',
    advertCurrency: 'USD',
    rentByRegion: { [CALIFORNIA.gss]: 2000, [TEXAS.gss]: 1400 },
    typicalByRegion: {
      [CALIFORNIA.gss]: { annualPay: 150000, national: false },
      [TEXAS.gss]: { annualPay: 130000, national: false }
    },
    socMatched: true,
    ...overrides
  });

  it("works out a move to another state with that state's taxes and rent, in dollars", () => {
    const result = computeAdvertComparison(usBaseline, usInput())!;
    expect(result.isMove).toBe(true);
    expect(result.homeCurrency).toBe('USD');
    expect(result.takeHomeDiffMonthly).toBeCloseTo(
      usNet(160000, 'US-TX') - usNet(142000, 'US-CA'),
      6
    );
    expect(result.afterRentDiffMonthly).toBeCloseTo(
      usNet(160000, 'US-TX') - 1400 - (usNet(142000, 'US-CA') - 2000),
      6
    );
    expect(result.typicalAnnual).toBe(130000);
    expect(result.typicalRegionName).toBe('Texas');
    expect(result.typicalDiffAnnual).toBe(30000);
  });

  it('counts their own state as no move, and a remote advert reads the typical-pay key given', () => {
    const home = computeAdvertComparison(
      usBaseline,
      usInput({ place: { kind: 'region', region: CALIFORNIA } })
    )!;
    expect(home.isMove).toBe(false);
    expect(home.afterRentDiffMonthly).toBe(home.takeHomeDiffMonthly);
    const remote = computeAdvertComparison(
      usBaseline,
      usInput({
        place: { kind: 'remote' },
        remoteTypicalKey: '__national__',
        typicalByRegion: { __national__: { annualPay: 120000, national: true } }
      })
    )!;
    expect(remote.isMove).toBe(false);
    expect(remote.typicalAnnual).toBe(120000);
    expect(remote.typicalNational).toBe(true);
    expect(remote.typicalRegionName).toBeNull();
  });

  it('names where they live as the typical place when a remote advert reads it', () => {
    const crossBorder: ComparisonBaseline = {
      ...usBaseline,
      place: { work: { gss: 'E12000007', name: 'London' }, living: CALIFORNIA, placeMode: 'both' }
    };
    const remote = computeAdvertComparison(
      crossBorder,
      usInput({ place: { kind: 'remote' }, remoteTypicalKey: CALIFORNIA.gss })
    )!;
    expect(remote.typicalRegionName).toBe('California');
  });

  it('compares an hourly advert as full-time pay and keeps its hourly rate', () => {
    const hourly = 60 * FULL_TIME_HOURS_A_YEAR;
    const result = computeAdvertComparison(
      usBaseline,
      usInput({ salaryMin: hourly, salaryMax: hourly, isHourly: true })
    )!;
    expect(result.hourlyRate).toBe(60);
    expect(result.advertPay).toBe(hourly);
  });

  it('treats a US advert as a move for someone living in the UK, in pounds at the rate', () => {
    const result = computeAdvertComparison(
      baseline,
      usInput({ usdPerGbp: RATE, rentByRegion: { [TEXAS.gss]: 1400, [SOUTH_EAST.gss]: 1480 } })
    )!;
    expect(result.isMove).toBe(true);
    expect(result.advertCountry).toBe('usa');
    expect(result.homeCurrency).toBe('GBP');
    expect(result.advertCurrency).toBe('USD');
    expect(result.advertPay).toBeCloseTo(160000 / RATE, 6);
    expect(result.payDiffAnnual).toBeCloseTo(160000 / RATE - 58000, 6);
    expect(result.takeHomeDiffMonthly).toBeCloseTo(usNet(160000, 'US-TX') / RATE - net(58000), 6);
    expect(result.afterRentDiffMonthly).toBeCloseTo(
      (usNet(160000, 'US-TX') - 1400) / RATE - (net(58000) - 1480),
      6
    );
    expect(result.typicalAnnual).toBeCloseTo(130000 / RATE, 6);
  });

  it('treats a UK advert as a move for someone living in the US, even where they work', () => {
    // lives in California, works in London: a London advert still means moving country
    const crossBorder: ComparisonBaseline = {
      ...usBaseline,
      place: { work: LONDON, living: CALIFORNIA, placeMode: 'both' }
    };
    const result = computeAdvertComparison(crossBorder, {
      ...input({ place: { kind: 'region', region: LONDON } }),
      rentByRegion: { ...rentByRegion, [CALIFORNIA.gss]: 2000 },
      usdPerGbp: RATE
    })!;
    expect(result.isMove).toBe(true);
    const ukNet = calculateTakeHome({ gross: 62000, pensionPct: 5 }).netMonthly;
    expect(result.takeHomeDiffMonthly).toBeCloseTo(ukNet * RATE - usNet(142000, 'US-CA'), 6);
    expect(result.afterRentDiffMonthly).toBeCloseTo(
      (ukNet - 2250) * RATE - (usNet(142000, 'US-CA') - 2000),
      6
    );
  });

  it('has no take-home for an other-country advert it cannot place, but still compares pay', () => {
    const result = computeAdvertComparison(
      baseline,
      usInput({ place: { kind: 'unresolved' }, usdPerGbp: RATE })
    )!;
    expect(result.isMove).toBeNull();
    expect(result.takeHomeDiffMonthly).toBeNull();
    expect(result.takeHomeReason).toBe('unplaced');
    expect(result.payDiffAnnual).toBeCloseTo(160000 / RATE - 58000, 6);
    expect(result.afterRentReason).toBe('unplaced');
  });

  it('compares a remote other-country advert as no move, taxed where they live', () => {
    const result = computeAdvertComparison(
      baseline,
      usInput({ place: { kind: 'remote' }, usdPerGbp: RATE, remoteTypicalKey: '__national__' })
    )!;
    expect(result.isMove).toBe(false);
    expect(result.takeHomeDiffMonthly).toBeCloseTo(net(160000 / RATE) - net(58000), 6);
    expect(result.typicalReason).toBe('no_figure');
  });

  it('shows "–" after rent when the move place has no rent figure', () => {
    const result = computeAdvertComparison(
      usBaseline,
      usInput({ rentByRegion: { [CALIFORNIA.gss]: 2000 } })
    )!;
    expect(result.afterRentReason).toBe('no_rent');
  });

  it('refuses to mix currencies without a rate', () => {
    expect(() => computeAdvertComparison(baseline, usInput())).toThrow(/exchange rate/);
  });
});

const listing = (
  id: string,
  comparison: Partial<AdvertComparison> | null,
  postedAt?: string
): ComparedListing<{ id: string }> => ({
  listing: { id },
  comparison: comparison
    ? ({
        placeKind: 'region',
        advertCountry: 'uk',
        homeCurrency: 'GBP',
        advertCurrency: 'GBP',
        hourlyRate: null,
        takeHomeReason: null,
        regionGss: null,
        regionName: null,
        isMove: false,
        advertPay: 60000,
        takeHomeDiffMonthly: 0,
        payDiffAnnual: 0,
        afterRentDiffMonthly: 0,
        afterRentReason: null,
        typicalAnnual: null,
        typicalNational: false,
        typicalRegionName: null,
        typicalDiffAnnual: null,
        typicalReason: null,
        ...comparison
      } as AdvertComparison)
    : null,
  postedAt
});

const ids = (items: ComparedListing<{ id: string }>[]): string[] =>
  items.map((item) => item.listing.id);

describe('matchesJobFilter', () => {
  const paysMore = listing('a', { payDiffAnnual: 1000, isMove: false }).comparison;
  const worthMove = listing('b', { isMove: true, afterRentDiffMonthly: 200 }).comparison;
  const moveLess = listing('c', { isMove: true, afterRentDiffMonthly: -50 }).comparison;
  const unplaced = listing('d', { isMove: null, afterRentDiffMonthly: null }).comparison;

  it('keeps everything under All, salary-less adverts included', () => {
    expect(matchesJobFilter(null, 'all')).toBe(true);
  });

  it('drops salary-less adverts from the other filters', () => {
    expect(matchesJobFilter(null, 'pays_more')).toBe(false);
    expect(matchesJobFilter(null, 'no_move')).toBe(false);
    expect(matchesJobFilter(null, 'worth_move')).toBe(false);
  });

  it('applies Pays more, No move and Worth a move', () => {
    expect(matchesJobFilter(paysMore, 'pays_more')).toBe(true);
    expect(matchesJobFilter(worthMove, 'pays_more')).toBe(false);
    expect(matchesJobFilter(paysMore, 'no_move')).toBe(true);
    expect(matchesJobFilter(unplaced, 'no_move')).toBe(false);
    expect(matchesJobFilter(worthMove, 'worth_move')).toBe(true);
    expect(matchesJobFilter(moveLess, 'worth_move')).toBe(false);
    expect(matchesJobFilter(unplaced, 'worth_move')).toBe(false);
    expect(matchesJobFilter(paysMore, 'worth_move')).toBe(false);
  });
});

describe('sortComparedListings', () => {
  const items = [
    listing('none-1', null),
    listing('a', { afterRentDiffMonthly: 100, payDiffAnnual: 2000 }, '2026-12-01'),
    listing('unplaced', { afterRentDiffMonthly: null, payDiffAnnual: 9000 }),
    listing('b', { afterRentDiffMonthly: 600, payDiffAnnual: -1000 }, '2026-12-20'),
    listing('none-2', null, '2026-12-24'),
    listing('c', { afterRentDiffMonthly: 300, payDiffAnnual: 5000 }, '2026-12-10')
  ];

  it('keeps relevance order with salary-less adverts last', () => {
    expect(ids(sortComparedListings(items, 'relevance'))).toEqual([
      'a',
      'unplaced',
      'b',
      'c',
      'none-1',
      'none-2'
    ]);
  });

  it('sorts by most left after rent, unplaced after placed', () => {
    expect(ids(sortComparedListings(items, 'after_rent'))).toEqual([
      'b',
      'c',
      'a',
      'unplaced',
      'none-1',
      'none-2'
    ]);
  });

  it('sorts by biggest pay rise', () => {
    expect(ids(sortComparedListings(items, 'biggest_rise'))).toEqual([
      'unplaced',
      'c',
      'a',
      'b',
      'none-1',
      'none-2'
    ]);
  });

  it('sorts by newest, undated after dated, salary-less last even when newest', () => {
    expect(ids(sortComparedListings(items, 'newest'))).toEqual([
      'b',
      'c',
      'a',
      'unplaced',
      'none-1',
      'none-2'
    ]);
  });

  it('does not change the list it is given', () => {
    const copy = [...items];
    sortComparedListings(items, 'after_rent');
    expect(items).toEqual(copy);
  });
});

describe('summariseJobComparisons', () => {
  it('counts across both tiers and finds the biggest rise and most left after rent', () => {
    const exact = [
      listing('a', { payDiffAnnual: 10000, afterRentDiffMonthly: 388, isMove: false }),
      listing('b', { payDiffAnnual: 4000, afterRentDiffMonthly: 625, isMove: true })
    ];
    const similar = [
      listing('c', { payDiffAnnual: -4000, afterRentDiffMonthly: -155, isMove: false }),
      listing('d', null)
    ];
    const summary = summariseJobComparisons([...exact, ...similar]);
    expect(summary.total).toBe(4);
    expect(summary.paysMoreCount).toBe(2);
    expect(summary.biggestPayRise).toBe(10000);
    expect(summary.mostAfterRent?.listing.id).toBe('b');
    expect(summary.filterCounts).toEqual({ all: 4, pays_more: 2, no_move: 2, worth_move: 1 });
  });

  it('gives nulls when nothing pays more or leaves more', () => {
    const summary = summariseJobComparisons([
      listing('a', { payDiffAnnual: -1, afterRentDiffMonthly: -10 }),
      listing('b', { payDiffAnnual: 0, afterRentDiffMonthly: null }),
      // shows as £0: not a winner
      listing('c', { payDiffAnnual: 0, afterRentDiffMonthly: 0.4 })
    ]);
    expect(summary.biggestPayRise).toBeNull();
    expect(summary.mostAfterRent).toBeNull();
    expect(summary.paysMoreCount).toBe(0);
  });
});

describe('isSignedInJobSortMode', () => {
  it('knows the four signed-in sorts and nothing else', () => {
    expect(isSignedInJobSortMode('after_rent')).toBe(true);
    expect(isSignedInJobSortMode('salary_max')).toBe(false);
    expect(isSignedInJobSortMode(undefined)).toBe(false);
  });
});
