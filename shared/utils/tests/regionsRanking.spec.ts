import { describe, expect, it } from 'vitest';
import {
  computeRegionsRanking,
  RANKED_REGIONS,
  type RegionFigures,
  type RegionsRankingInputs,
  type RegionsRankingProfile,
  type RegionsRankingReady,
  type RegionsRankingRow
} from '../regionsRanking';
import { calculateTakeHome } from '../takeHomePay';
import { NORTHERN_IRELAND_GSS } from '../gbRegions';

const SCOTLAND = 'S92000003';
const LONDON = 'E12000007';
const SOUTH_EAST = 'E12000008';
const NORTH_EAST = 'E12000001';
const WALES = 'W92000004';

const profile = (overrides: Partial<RegionsRankingProfile> = {}): RegionsRankingProfile => ({
  salary: 58000,
  location: 'London',
  locationGss: LONDON,
  homeLocation: 'South East',
  homeLocationGss: SOUTH_EAST,
  liveWhereYouWork: false,
  studentLoan: null,
  pensionPct: null,
  pensionMethod: null,
  jobTitle: 'Software developer',
  socCode: '2134',
  matchedRole: 'Programmers and software development professionals',
  ...overrides
});

// every GB region gets 50,000 and £1,000 rent unless a test says otherwise
const regions = (overrides: Record<string, Partial<RegionFigures>> = {}): RegionFigures[] =>
  RANKED_REGIONS.map((region) => ({
    gss: region.gss,
    typicalPay: 50000,
    basis: 'regional' as const,
    rent: 1000,
    ...overrides[region.gss]
  }));

const inputs = (overrides: Partial<RegionsRankingInputs> = {}): RegionsRankingInputs => ({
  country: 'uk',
  profile: profile(),
  regions: regions(),
  livingRent: 1453,
  ...overrides
});

const ready = (overrides: Partial<RegionsRankingInputs> = {}): RegionsRankingReady => {
  const result = computeRegionsRanking(inputs(overrides));
  if (result.status !== 'ready') {
    throw new Error(`expected ready, got ${result.status}`);
  }
  return result;
};

const net = (gross: number, taxRegion: 'rUK' | 'scotland' = 'rUK'): number =>
  calculateTakeHome({
    gross,
    taxRegion,
    studentLoans: [],
    pensionPct: 0,
    pensionMethod: 'salary_sacrifice'
  }).netMonthly;

const row = (result: RegionsRankingReady, gss: string): RegionsRankingRow =>
  result.rows.find((candidate) => candidate.region.gss === gss)!;

describe('computeRegionsRanking', () => {
  describe('before any figures', () => {
    it('answers unsupported for a country without regions', () => {
      expect(computeRegionsRanking(inputs({ country: 'usa' }))).toEqual({
        status: 'unsupported_country'
      });
    });

    it.each([null, 0, -5, Number.NaN])('asks for a salary when it is %s', (salary) => {
      expect(computeRegionsRanking(inputs({ profile: profile({ salary }) }))).toEqual({
        status: 'missing_salary'
      });
    });

    it('asks for a place with no work region', () => {
      expect(
        computeRegionsRanking(inputs({ profile: profile({ location: null, locationGss: null }) }))
      ).toEqual({ status: 'missing_place' });
    });

    it('asks for a job group with none matched', () => {
      expect(computeRegionsRanking(inputs({ profile: profile({ socCode: null }) }))).toEqual({
        status: 'missing_job_group'
      });
    });
  });

  it('lists the 11 GB regions and never Northern Ireland', () => {
    const result = ready({
      regions: [
        ...regions(),
        { gss: NORTHERN_IRELAND_GSS, typicalPay: 90000, basis: 'regional', rent: 1 }
      ]
    });
    expect(result.rows).toHaveLength(11);
    expect(result.rows.map((r) => r.region.gss)).not.toContain(NORTHERN_IRELAND_GSS);
  });

  it('ranks by what typical pay leaves after rent, most first', () => {
    const result = ready({
      regions: regions({
        [NORTH_EAST]: { typicalPay: 47000, rent: 700 },
        [LONDON]: { typicalPay: 64000, rent: 2300 },
        [SOUTH_EAST]: { typicalPay: 56000, rent: 1450 }
      })
    });
    expect(result.rows[0]!.region.gss).toBe(NORTH_EAST);
    expect(result.rows[0]!.rank).toBe(1);
    expect(result.rows[0]!.leftAfterRent).toBeCloseTo(net(47000) - 700, 6);
    expect(result.rows.at(-1)!.region.gss).toBe(LONDON);
    const lefts = result.rows.map((r) => r.leftAfterRent!);
    expect([...lefts].sort((a, b) => b - a)).toEqual(lefts);
  });

  it('shares a rank on an exact tie and orders the tie by pay, rent, then ONS order', () => {
    // same pay and rent everywhere: one big tie, in ONS order
    const flat = ready();
    // (Scotland's bands take more tax, so it alone leaves less)
    expect(flat.rows.map((r) => r.rank)).toEqual([...Array(10).fill(1), 11]);
    expect(flat.rows.map((r) => r.region.gss)).toEqual([
      ...RANKED_REGIONS.map((r) => r.gss).filter((gss) => gss !== SCOTLAND),
      SCOTLAND
    ]);

    // two regions above the rest share 1st, and the next is 3rd
    const result = ready({
      regions: regions({
        [WALES]: { typicalPay: 52000 },
        [SCOTLAND]: { typicalPay: 52000, rent: 1000 },
        [NORTH_EAST]: { typicalPay: 52000 }
      })
    });
    expect(result.rows.slice(0, 2).map((r) => r.region.gss)).toEqual([NORTH_EAST, WALES]);
    expect(result.rows.map((r) => r.rank).slice(0, 3)).toEqual([1, 1, 3]);
  });

  it('keeps ONS order within a tie', () => {
    const result = ready({
      regions: regions({
        [NORTH_EAST]: { typicalPay: 50000, rent: 900 },
        [WALES]: { typicalPay: 50000, rent: 900 }
      })
    });
    expect(result.rows[0]!.region.gss).toBe(NORTH_EAST);
    expect(result.rows[1]!.region.gss).toBe(WALES);
    expect(result.rows[1]!.rank).toBe(1);
  });

  it('ranks estimated figures and tags them', () => {
    const result = ready({
      regions: regions({
        [NORTH_EAST]: { typicalPay: 47000, basis: 'regional-estimated' },
        [WALES]: { typicalPay: 46000, basis: 'regional-parent' }
      })
    });
    expect(row(result, NORTH_EAST)).toMatchObject({ estimated: true, basis: 'regional-estimated' });
    expect(row(result, WALES)).toMatchObject({ estimated: true, basis: 'regional-parent' });
    expect(row(result, NORTH_EAST).rank).not.toBeNull();
    expect(row(result, LONDON).estimated).toBe(false);
  });

  it('never stands the UK-wide figure in for a region without one', () => {
    const result = ready({
      regions: regions({
        // the server passes the region's own figure only, but a stray national one must not count
        [WALES]: { typicalPay: 60000, basis: 'national', rent: 860 },
        [SCOTLAND]: { typicalPay: 0, rent: 1000 }
      })
    });
    const wales = row(result, WALES);
    expect(wales).toMatchObject({
      rank: null,
      typicalPay: null,
      typicalTakeHomeMonthly: null,
      leftAfterRent: null,
      estimated: false,
      rentMonthly: 860
    });
    expect(wales.yourPayThere).toBeCloseTo(net(58000) - 860, 6);
    expect(row(result, SCOTLAND).rank).toBeNull();
    // unranked rows sit at the bottom, in ONS order
    expect(result.rows.slice(-2).map((r) => r.region.gss)).toEqual([WALES, SCOTLAND]);
  });

  it('treats a region with no figures at all as no figure', () => {
    const result = ready({ regions: regions().filter((r) => r.gss !== WALES) });
    expect(row(result, WALES)).toMatchObject({ rank: null, typicalPay: null, basis: 'national' });
  });

  it('puts a region without rent unranked, below those with a rent', () => {
    const result = ready({
      regions: regions({
        [NORTH_EAST]: { rent: null },
        [WALES]: { typicalPay: null, basis: 'national' }
      })
    });
    const northEast = row(result, NORTH_EAST);
    expect(northEast).toMatchObject({
      rank: null,
      rentMonthly: null,
      leftAfterRent: null,
      yourPayThere: null
    });
    expect(northEast.typicalTakeHomeMonthly).toBeCloseTo(net(50000), 6);
    expect(result.rows.slice(-2).map((r) => r.region.gss)).toEqual([WALES, NORTH_EAST]);
  });

  it('uses Scottish bands on the Scotland row for both take-home columns', () => {
    const result = ready({ regions: regions({ [SCOTLAND]: { typicalPay: 47000, rent: 1000 } }) });
    const scotland = row(result, SCOTLAND);
    expect(scotland.taxRegion).toBe('scotland');
    expect(scotland.typicalTakeHomeMonthly).toBeCloseTo(net(47000, 'scotland'), 6);
    expect(scotland.yourPayThere).toBeCloseTo(net(58000, 'scotland') - 1000, 6);
    expect(scotland.yourPayThere).not.toBeCloseTo(net(58000) - 1000, 0);
    expect(row(result, LONDON).taxRegion).toBe('rUK');
  });

  it('applies the saved student loan and pension', () => {
    const settings = {
      studentLoan: 'plan2' as const,
      pensionPct: 5,
      pensionMethod: 'relief_at_source' as const
    };
    const result = ready({ profile: profile(settings) });
    const expected = (gross: number): number =>
      calculateTakeHome({
        gross,
        taxRegion: 'rUK',
        studentLoans: ['plan2'],
        pensionPct: 5,
        pensionMethod: 'relief_at_source'
      }).netMonthly;
    expect(row(result, LONDON).typicalTakeHomeMonthly).toBeCloseTo(expected(50000), 6);
    expect(row(result, LONDON).yourPayThere).toBeCloseTo(expected(58000) - 1000, 6);
  });

  it('shows their own pay there without it changing the order', () => {
    const low = ready({ profile: profile({ salary: 20000 }) });
    const high = ready({ profile: profile({ salary: 200000 }) });
    expect(low.rows.map((r) => r.region.gss)).toEqual(high.rows.map((r) => r.region.gss));
    expect(row(high, LONDON).yourPayThere).toBeGreaterThan(row(low, LONDON).yourPayThere!);
  });

  it('tags where they live and work', () => {
    const result = ready();
    expect(row(result, SOUTH_EAST)).toMatchObject({ isLiveRegion: true, isWorkRegion: false });
    expect(row(result, LONDON)).toMatchObject({ isLiveRegion: false, isWorkRegion: true });
    const same = ready({ profile: profile({ liveWhereYouWork: true }) });
    expect(row(same, LONDON)).toMatchObject({ isLiveRegion: true, isWorkRegion: true });
    expect(same.place.placeMode).toBe('same');
  });

  it('passes the job details through for the page', () => {
    expect(ready()).toMatchObject({
      country: 'uk',
      jobTitle: 'Software developer',
      socCode: '2134',
      matchedRole: 'Programmers and software development professionals',
      salary: 58000
    });
  });

  describe('the summary', () => {
    const now = net(58000) - 1453;
    // typical pay of 30,000 everywhere leaves less than they have now, unless a test says otherwise
    const lower = (overrides: Record<string, Partial<RegionFigures>> = {}): RegionFigures[] =>
      regions(
        Object.fromEntries(
          RANKED_REGIONS.map((r) => [r.gss, { typicalPay: 30000, ...overrides[r.gss] }])
        )
      );

    it('counts the regions that leave more and names the best', () => {
      const result = ready({
        regions: lower({
          [NORTH_EAST]: { typicalPay: 70000, rent: 700 },
          [WALES]: { typicalPay: 65000, rent: 800 }
        })
      });
      expect(result.currentLeftAfterRent).toBeCloseTo(now, 6);
      expect(result.summary).toMatchObject({
        kind: 'some_more',
        moreCount: 2,
        bestRegion: { gss: NORTH_EAST, name: 'North East' },
        inNorthernIreland: false
      });
      expect(result.summary.bestLeftAfterRent).toBeCloseTo(net(70000) - 700, 6);
    });

    it('counts one region as one', () => {
      const result = ready({
        regions: lower({ [NORTH_EAST]: { typicalPay: 70000, rent: 700 } })
      });
      expect(result.summary).toMatchObject({ kind: 'some_more', moreCount: 1 });
    });

    it("doesn't count a region that shows the same whole pounds as now", () => {
      // 40p more than now: both show the same figure, so it isn't "more"
      const result = ready({
        // left = now's shown pounds + 40p, so both show the same figure
        regions: lower({
          [NORTH_EAST]: { typicalPay: 58000, rent: 1453 - (Math.round(now) + 0.4 - now) }
        }),
        profile: profile()
      });
      const left = row(result, NORTH_EAST).leftAfterRent!;
      expect(left).toBeGreaterThan(now);
      expect(Math.round(left)).toBe(Math.round(now));
      expect(result.summary).toMatchObject({ kind: 'none_more', moreCount: 0 });
    });

    it('says none leave more, still naming the best', () => {
      const result = ready({ livingRent: 100 });
      expect(result.summary).toMatchObject({ kind: 'none_more', moreCount: 0 });
      expect(result.summary.bestRegion).not.toBeNull();
    });

    it('says when no region has a figure', () => {
      const none = regions(
        Object.fromEntries(
          RANKED_REGIONS.map((r) => [r.gss, { typicalPay: null, basis: 'national' as const }])
        )
      );
      expect(ready({ regions: none }).summary).toMatchObject({
        kind: 'no_figures',
        moreCount: 0,
        bestRegion: null,
        bestLeftAfterRent: null
      });
      expect(ready({ regions: none, livingRent: null }).summary.kind).toBe('no_figures_no_rent');
    });

    it('names the best region without a baseline when their rent is missing', () => {
      const result = ready({ livingRent: null });
      expect(result.currentLeftAfterRent).toBeNull();
      expect(result.summary).toMatchObject({ kind: 'no_current_rent', moreCount: 0 });
      expect(result.summary.bestRegion).not.toBeNull();
    });

    it('keeps their own figure when they live in Northern Ireland', () => {
      const result = ready({
        profile: profile({
          location: 'Northern Ireland',
          locationGss: NORTHERN_IRELAND_GSS,
          liveWhereYouWork: true
        }),
        livingRent: 874
      });
      expect(result.inNorthernIreland).toBe(true);
      expect(result.summary.inNorthernIreland).toBe(true);
      expect(result.currentLeftAfterRent).toBeCloseTo(net(58000) - 874, 6);
      expect(result.rows.some((r) => r.isLiveRegion || r.isWorkRegion)).toBe(false);
    });

    it('notes Northern Ireland when only their work is there', () => {
      const result = ready({
        profile: profile({ location: 'Northern Ireland', locationGss: NORTHERN_IRELAND_GSS })
      });
      expect(result.inNorthernIreland).toBe(true);
      expect(row(result, SOUTH_EAST).isLiveRegion).toBe(true);
    });

    it('uses Scottish bands for their own figure when they live in Scotland', () => {
      const result = ready({
        profile: profile({ homeLocation: 'Scotland', homeLocationGss: SCOTLAND }),
        livingRent: 1017
      });
      expect(result.currentLeftAfterRent).toBeCloseTo(net(58000, 'scotland') - 1017, 6);
    });
  });
});
