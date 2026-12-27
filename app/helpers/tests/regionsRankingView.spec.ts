import { describe, expect, it } from 'vitest';
import type {
  RegionsRankingReady,
  RegionsRankingSummary,
  UsRegionsRankingReady,
  UsRegionsRankingSummary
} from '../../../shared/utils/regionsRanking';
import { leavesMore, regionJobsRoute, regionsSummaryText } from '../regionsRankingView';

// the key, its named params and any plural count, so each case shows what it asked for
const t = (key: string, ...args: unknown[]): string => `${key}${JSON.stringify(args)}`;

const summary = (overrides: Partial<RegionsRankingSummary> = {}): RegionsRankingSummary => ({
  kind: 'some_more',
  moreCount: 5,
  bestRegion: { gss: 'E12000001', name: 'North East' },
  bestLeftAfterRent: 2127.6,
  currentLeftAfterRent: 1869.8,
  inNorthernIreland: false,
  ...overrides
});

describe('regionsSummaryText', () => {
  it('counts the regions that leave more, rounded for display, with the plural count', () => {
    expect(regionsSummaryText(summary(), t)).toBe(
      'account.regions.summary.some[{"now":"£1,870","count":5,"region":"North East","amount":"£2,128"},5]'
    );
  });

  it('says none leave more, naming the best', () => {
    expect(regionsSummaryText(summary({ kind: 'none_more', moreCount: 0 }), t)).toBe(
      'account.regions.summary.none[{"now":"£1,870","region":"North East","amount":"£2,128"}]'
    );
  });

  it('says no region has a figure', () => {
    expect(
      regionsSummaryText(
        summary({ kind: 'no_figures', moreCount: 0, bestRegion: null, bestLeftAfterRent: null }),
        t
      )
    ).toBe('account.regions.summary.no-figures[{"now":"£1,870"}]');
  });

  it('names the best without a figure of their own', () => {
    expect(
      regionsSummaryText(summary({ kind: 'no_current_rent', currentLeftAfterRent: null }), t)
    ).toBe('account.regions.summary.no-current-rent[{"region":"North East","amount":"£2,128"}]');
  });

  it('says nothing has a figure at all', () => {
    expect(
      regionsSummaryText(
        summary({
          kind: 'no_figures_no_rent',
          bestRegion: null,
          bestLeftAfterRent: null,
          currentLeftAfterRent: null
        }),
        t
      )
    ).toBe('account.regions.summary.no-figures-no-rent[]');
  });

  it('adds the Northern Ireland note', () => {
    expect(regionsSummaryText(summary({ inNorthernIreland: true }), t)).toMatch(
      /\] account\.regions\.summary\.ni-note\[\]$/
    );
  });
});

describe('leavesMore', () => {
  it('compares whole pounds, as shown', () => {
    expect(leavesMore(1870.4, 1869.8)).toBe(false);
    expect(leavesMore(1871, 1869.8)).toBe(true);
    expect(leavesMore(null, 1869.8)).toBe(false);
    expect(leavesMore(2000, null)).toBe(false);
  });
});

describe('regionsSummaryText for the US (openspec us-take-home-living)', () => {
  const us = (overrides: Partial<UsRegionsRankingSummary> = {}): UsRegionsRankingSummary => ({
    kind: 'some_more',
    moreCount: 31,
    bestRegion: { code: 'US-WA', name: 'Washington', fips: '53' },
    bestLeftAfterRent: 8157.4,
    currentLeftAfterRent: 5581.2,
    ...overrides
  });

  it('speaks of states and dollars (spec scenario)', () => {
    expect(regionsSummaryText(us(), t, 'usa')).toBe(
      'account.regions.us-summary.some[{"now":"$5,581","count":31,"region":"Washington","amount":"$8,157"},31]'
    );
  });

  it('words every other kind as states', () => {
    expect(regionsSummaryText(us({ kind: 'none_more', moreCount: 0 }), t, 'usa')).toContain(
      'account.regions.us-summary.none'
    );
    expect(
      regionsSummaryText(us({ kind: 'no_current_rent', currentLeftAfterRent: null }), t, 'usa')
    ).toBe('account.regions.us-summary.no-current-rent[{"region":"Washington","amount":"$8,157"}]');
    expect(regionsSummaryText(us({ kind: 'no_figures_no_rent' }), t, 'usa')).toBe(
      'account.regions.us-summary.no-figures-no-rent[]'
    );
  });
});

describe('regionJobsRoute', () => {
  it('searches a state for a US ranking', () => {
    const us = {
      jobTitle: 'Software engineer',
      matchedRole: 'Software developers',
      country: 'usa'
    } as UsRegionsRankingReady;
    expect(regionJobsRoute(us, 'New York')).toBe('/jobs/software-engineer/usa/new-york');
    expect(regionJobsRoute(us, 'District of Columbia')).toBe(
      '/jobs/software-engineer/usa/district-of-columbia'
    );
  });

  const ranking = {
    jobTitle: 'Senior Platform Engineer',
    matchedRole: 'Programmers and software development professionals',
    country: 'uk'
  } as RegionsRankingReady;

  it('searches the typed title in the region', () => {
    expect(regionJobsRoute(ranking, 'East of England')).toBe(
      '/jobs/senior-platform-engineer/uk/east-of-england'
    );
    expect(regionJobsRoute(ranking, 'Yorkshire and The Humber')).toBe(
      '/jobs/senior-platform-engineer/uk/yorkshire-and-the-humber'
    );
  });

  it('falls back to the matched job', () => {
    expect(regionJobsRoute({ ...ranking, jobTitle: '+++' }, 'Wales')).toBe(
      '/jobs/programmers-and-software-development-professionals/uk/wales'
    );
  });
});
