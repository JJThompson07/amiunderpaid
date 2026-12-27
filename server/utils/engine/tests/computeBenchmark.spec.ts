import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type * as UkScorer from '~~/shared/utils/uk';
import type * as UsaScorer from '~~/shared/utils/usa';
import type { Baselines, LiveTier, RoleResolution } from '../types';

const resolveRole = vi.fn();
vi.mock('../resolveRole', () => ({ resolveRole }));

const getMacroBaselines = vi.fn();
const getMicroBaselines = vi.fn();
vi.mock('../baselines', () => ({ getMacroBaselines, getMicroBaselines }));

// The block's own logic has its own spec (economics.spec.ts)
const computeEconomics = vi.fn();
const computeUsEconomics = vi.fn();
vi.mock('../economics', () => ({ computeEconomics, computeUsEconomics }));
const ECONOMICS = { taxRegion: 'rUK', cpih: null, rent: null, housePrice: null };

// Real scorers behind spies, so the tests check both selection and the context they receive
const ukScorer = vi.fn();
const usaScorer = vi.fn();
vi.mock('~~/shared/utils/uk', async (importOriginal) => {
  const actual = await importOriginal<typeof UkScorer>();
  ukScorer.mockImplementation(actual.calculateUKBenchmarkScore);
  return { calculateUKBenchmarkScore: ukScorer };
});
vi.mock('~~/shared/utils/usa', async (importOriginal) => {
  const actual = await importOriginal<typeof UsaScorer>();
  usaScorer.mockImplementation(actual.calculateUSABenchmarkScore);
  return { calculateUSABenchmarkScore: usaScorer };
});

// The cascade has its own spec; here it passes the exact sample through unless a test says otherwise
const widenLive = vi.fn();
vi.mock('../../liveCascade', () => ({ widenLive }));
const fakeDb = { name: 'db' };
vi.stubGlobal('useAdminFirestore', () => fakeDb);

const { computeBenchmark, scoreBenchmark } = await import('../computeBenchmark');

const EXACT_EXTRAS = { percentiles: null, sampleSize: null, stale: false, basis: 'exact' };

const percentiles = (p50: number): Baselines['macroNational'] => ({
  mean: p50 * 1.1,
  p10: p50 * 0.5,
  p25: p50 * 0.75,
  p50,
  p75: p50 * 1.3,
  p90: p50 * 1.7
});

const resolution: RoleResolution = {
  soc: '2134',
  title: 'Programmers and software development professionals',
  method: 'synonym',
  confidence: 0.95,
  alternatives: [],
  industry: { tag: 'it-jobs', label: 'IT' }
};

const macro = {
  macroNational: percentiles(40911),
  macroRegional: percentiles(53132),
  dataYear: 2026
};
const micro = {
  microNational: percentiles(59863),
  microRegional: null,
  officialTitle: 'Programmers and software development professionals',
  dataYear: 2026
};

const $fetch = vi.fn();
const event = { $fetch } as unknown as H3Event;

describe('computeBenchmark', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resolveRole.mockResolvedValue(resolution);
    getMacroBaselines.mockResolvedValue(macro);
    getMicroBaselines.mockResolvedValue(micro);
    $fetch.mockResolvedValue({ histogram: { 60000: 4, 40000: 6 }, provider: 'reed' });
    widenLive.mockImplementation(async (exact: object | null) =>
      exact ? { ...exact, basis: 'exact' } : null
    );
    computeEconomics.mockResolvedValue(ECONOMICS);
    computeUsEconomics.mockResolvedValue(null);
  });

  describe('economics block', () => {
    it('is added for a UK location when asked, from the role, location and baselines only', async () => {
      const result = await computeBenchmark(event, {
        country: 'UK',
        title: 'Software Engineer',
        location: ' Manchester ',
        salary: 45000,
        includeEconomics: true
      });

      expect(result.economics).toEqual(ECONOMICS);
      expect(computeEconomics).toHaveBeenCalledWith('Manchester', '2134', micro);
    });

    it('is the same whatever the salary', async () => {
      const call = (salary: number | null): ReturnType<typeof computeBenchmark> =>
        computeBenchmark(event, {
          country: 'UK',
          title: 'Software Engineer',
          location: 'Leeds',
          salary,
          includeEconomics: true
        });
      const [low, high, none] = await Promise.all([call(41000), call(99000), call(null)]);

      expect(low.economics).toEqual(high.economics);
      expect(none.economics).toEqual(high.economics);
      for (const args of computeEconomics.mock.calls) {
        expect(args).toEqual(['Leeds', '2134', micro]);
      }
    });

    it.each([
      ['no location', { country: 'UK' as const, location: '  ', includeEconomics: true }],
      ['no US location', { country: 'USA' as const, location: ' ', includeEconomics: true }],
      ['a caller that did not ask', { country: 'UK' as const, location: 'Leeds' }],
      ['a US caller that did not ask', { country: 'USA' as const, location: 'Texas' }]
    ])('is absent for %s', async (_label, input) => {
      const result = await computeBenchmark(event, { title: 'Software Engineer', ...input });

      expect(result).not.toHaveProperty('economics');
      expect(computeEconomics).not.toHaveBeenCalled();
      expect(computeUsEconomics).not.toHaveBeenCalled();
    });

    it('is the US block for a US state page (openspec us-take-home-living)', async () => {
      const US = { country: 'USA', stateCode: 'US-TX' };
      computeUsEconomics.mockResolvedValue(US);
      const result = await computeBenchmark(event, {
        country: 'USA',
        title: 'Software Engineer',
        location: ' Texas ',
        salary: 99000,
        includeEconomics: true
      });
      expect(result.economics).toEqual(US);
      expect(computeUsEconomics).toHaveBeenCalledWith('Texas', '2134', micro);
      expect(computeEconomics).not.toHaveBeenCalled();
    });

    it('is absent for a US state with nothing stored yet', async () => {
      const result = await computeBenchmark(event, {
        country: 'USA',
        title: 'Software Engineer',
        location: 'Texas',
        includeEconomics: true
      });
      expect(result).not.toHaveProperty('economics');
    });

    it('is absent when the location is not recognised', async () => {
      computeEconomics.mockResolvedValue(null);
      const result = await computeBenchmark(event, {
        country: 'UK',
        title: 'Software Engineer',
        location: 'Atlantis',
        includeEconomics: true
      });
      expect(result).not.toHaveProperty('economics');
    });
  });

  it('assembles resolution, baselines, live tier and a UK score', async () => {
    const result = await computeBenchmark(event, {
      country: 'UK',
      title: 'Software Engineer',
      location: 'London',
      salary: 45000,
      jobType: 'full-time',
      contractType: 'permanent',
      category: 'it-jobs'
    });

    expect(resolveRole).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Software Engineer' })
    );
    expect(getMacroBaselines).toHaveBeenCalledWith('UK', 'London');
    expect(getMicroBaselines).toHaveBeenCalledWith('UK', '2134', 'London');
    expect($fetch).toHaveBeenCalledWith('/api/market-data/salary', {
      query: {
        title: 'Software Engineer',
        location: 'London',
        country: 'UK',
        jobType: 'full-time',
        contractType: 'permanent',
        category: 'it-jobs',
        devProvider: undefined
      }
    });

    expect(result.resolution).toBe(resolution);
    expect(result.baselines).toEqual({
      macroNational: macro.macroNational,
      macroRegional: macro.macroRegional,
      microNational: micro.microNational,
      microRegional: null,
      officialTitle: micro.officialTitle,
      dataYear: 2026
    });
    expect(result.live).toEqual({
      histogram: { 60000: 4, 40000: 6 },
      buckets: [
        { value: 40000, count: 6 },
        { value: 60000, count: 4 }
      ],
      provider: 'reed',
      count: 10,
      mean: null,
      ...EXACT_EXTRAS
    });

    // the regional modifier now reflects London: 53,132 / 40,911
    expect(ukScorer).toHaveBeenCalledTimes(1);
    expect(result.score?.breakdown.modifier).toBeCloseTo(1.2987, 4);
    expect(ukScorer.mock.calls[0]![0]).toMatchObject({
      userSalary: 45000,
      regionalMedianAllRoles: 53132,
      nationalMedianAllRoles: 40911,
      totalLiveJobs: 10,
      meanLiveSalary: 0
    });
  });

  it('shows the listing count but scores the priced listings (audit C8b)', async () => {
    $fetch.mockResolvedValue({
      histogram: { 40000: 6 },
      provider: 'reed',
      mean: 52000,
      count: 140
    });
    const result = await computeBenchmark(event, { country: 'UK', title: 'Dev', salary: 45000 });
    expect(result.live).toMatchObject({ count: 140, mean: 52000 });
    // no sampleSize (an older cached doc): the histogram's 6 salaries, not the 140 listings
    expect(ukScorer.mock.calls[0]![0]).toMatchObject({ totalLiveJobs: 6, meanLiveSalary: 52000 });
  });

  it('weights a few priced listings among many as a small sample (audit C8b)', async () => {
    $fetch.mockResolvedValue({
      histogram: { 40000: 3, 50000: 1 },
      provider: 'reed',
      mean: 42500,
      count: 160,
      sampleSize: 4
    });
    await computeBenchmark(event, { country: 'UK', title: 'Dev', salary: 45000 });
    expect(ukScorer.mock.calls[0]![0]).toMatchObject({ totalLiveJobs: 4 });
  });

  it.each([
    ['UK', 'reed'],
    ['USA', 'jooble']
  ] as const)(
    'handles an empty %s salary response with the region provider',
    async (country, provider) => {
      $fetch.mockResolvedValue(undefined);
      const result = await computeBenchmark(event, { country, title: 'Dev' });
      expect(result.live).toEqual({
        histogram: {},
        buckets: [],
        provider,
        count: 0,
        mean: null,
        ...EXACT_EXTRAS
      });
    }
  );

  it('selects the USA scorer for the USA', async () => {
    await computeBenchmark(event, { country: 'USA', title: 'Software Developer', salary: 90000 });
    expect(usaScorer).toHaveBeenCalledTimes(1);
    expect(ukScorer).not.toHaveBeenCalled();
  });

  it('reports live: null and still scores when every live provider fails', async () => {
    $fetch.mockRejectedValue(Object.assign(new Error('503'), { statusCode: 503 }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const result = await computeBenchmark(event, { country: 'UK', title: 'Dev', salary: 45000 });

    expect(result.live).toBeNull();
    expect(result.score).not.toBeNull();
    expect(ukScorer.mock.calls[0]![0]).toMatchObject({ totalLiveJobs: 0, liveBuckets: [] });
    expect(warn).toHaveBeenCalledWith('[engine] live tier unavailable:', '503');
    warn.mockRestore();
  });

  it('skips the live tier entirely when includeLive is false, scoring from baselines', async () => {
    const result = await computeBenchmark(event, {
      country: 'UK',
      title: 'Dev',
      location: 'Leeds',
      salary: 45000,
      includeLive: false
    });

    expect($fetch).not.toHaveBeenCalled();
    expect(widenLive).not.toHaveBeenCalled();
    expect(result.live).toBeNull();
    expect(result.score).not.toBeNull();
    expect(ukScorer.mock.calls[0]![0]).toMatchObject({ totalLiveJobs: 0, liveBuckets: [] });
  });

  it('logs a non-Error live failure generically', async () => {
    $fetch.mockRejectedValue('boom');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await computeBenchmark(event, { country: 'UK', title: 'Dev' });
    expect(warn).toHaveBeenCalledWith('[engine] live tier unavailable:', 'unknown error');
    warn.mockRestore();
  });

  it('has no score without a salary', async () => {
    const result = await computeBenchmark(event, { country: 'UK', title: 'Dev' });
    expect(result.score).toBeNull();
    expect(ukScorer).not.toHaveBeenCalled();
  });

  it('skips the occupation baselines for a generic resolution, and fetches live by its title', async () => {
    resolveRole.mockResolvedValue({
      soc: null,
      title: 'Professional (Generic)',
      method: 'generic',
      confidence: 0,
      alternatives: []
    });
    $fetch.mockResolvedValue({ histogram: {}, provider: 'reed' });

    const result = await computeBenchmark(event, { country: 'UK', soc: '9999', salary: 45000 });

    expect(getMicroBaselines).not.toHaveBeenCalled();
    expect(result.basis).toBe('national');
    expect($fetch.mock.calls[0]![1].query.title).toBe('Professional (Generic)');
    // no micro and no live: no score
    expect(result.score).toBeNull();
    expect(result.baselines.dataYear).toBe(2026);
  });

  it('reports how the UK regional occupation figure was derived', async () => {
    getMicroBaselines.mockResolvedValue({
      ...micro,
      microRegional: percentiles(70000),
      regionalBasis: 'regional-estimated'
    });
    const result = await computeBenchmark(event, {
      country: 'UK',
      title: 'Dev',
      location: 'Leeds'
    });
    expect(result.basis).toBe('regional-estimated');
  });

  it('has no basis for the USA', async () => {
    const result = await computeBenchmark(event, { country: 'USA', title: 'Dev' });
    expect(result).not.toHaveProperty('basis');
  });

  it('forwards the dev provider override it was given', async () => {
    await computeBenchmark(event, { country: 'UK', title: 'Dev', devProvider: 'jooble' });
    expect($fetch.mock.calls[0]![1].query.devProvider).toBe('jooble');
  });

  describe('live geo cascade', () => {
    const ukInput = {
      country: 'UK' as const,
      title: 'Actuary',
      location: 'Warwick',
      salary: 45000,
      jobType: 'full-time',
      contractType: 'permanent'
    };

    it('passes percentiles, sampleSize and stale through from the salary response', async () => {
      const p = { p10: 1, p25: 2, p50: 3, p75: 4, p90: 5 };
      $fetch.mockResolvedValue({
        histogram: { 40000: 4 },
        provider: 'reed',
        count: 4,
        mean: 40000,
        percentiles: p,
        sampleSize: 4,
        stale: true
      });

      const result = await computeBenchmark(event, { country: 'UK', title: 'Dev' });

      expect(result.live).toMatchObject({
        percentiles: p,
        sampleSize: 4,
        stale: true,
        basis: 'exact'
      });
      expect(widenLive).not.toHaveBeenCalled();
    });

    it('widens a UK location search with cache reads and scores from the chosen tier', async () => {
      widenLive.mockResolvedValue({
        histogram: { 52000: 38 },
        provider: 'reed',
        count: 38,
        mean: 52000,
        percentiles: null,
        sampleSize: 38,
        basis: 'regional-cache'
      });

      const result = await computeBenchmark(event, ukInput);

      expect(widenLive).toHaveBeenCalledWith(
        expect.objectContaining({ count: 10 }),
        {
          country: 'gb',
          title: 'actuary',
          location: 'Warwick',
          jobType: 'full-time',
          contract: 'permanent',
          category: ''
        },
        expect.objectContaining({ db: fakeDb })
      );
      expect(result.live).toMatchObject({
        basis: 'regional-cache',
        sampleSize: 38,
        stale: false,
        buckets: [{ value: 52000, count: 38 }]
      });
      expect(ukScorer.mock.calls[0]![0]).toMatchObject({
        totalLiveJobs: 38,
        meanLiveSalary: 52000,
        liveBuckets: [{ value: 52000, count: 38 }]
      });
      expect($fetch).toHaveBeenCalledTimes(1);
    });

    it('gives the cascade the region and national all-roles medians', async () => {
      await computeBenchmark(event, ukInput);
      const { allRolesMedians } = widenLive.mock.calls[0]![2] as {
        allRolesMedians: (region: string) => Promise<unknown>;
      };

      await expect(allRolesMedians('West Midlands')).resolves.toEqual({
        regional: 53132,
        national: 40911
      });
      expect(getMacroBaselines).toHaveBeenLastCalledWith('UK', 'West Midlands');

      getMacroBaselines.mockResolvedValue({ ...macro, macroRegional: null });
      await expect(allRolesMedians('Nowhere')).resolves.toBeNull();
    });

    it('reports live: null when neither the exact search nor the cascade has data', async () => {
      $fetch.mockRejectedValue(new Error('503'));
      widenLive.mockResolvedValue(null);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      const result = await computeBenchmark(event, ukInput);

      expect(widenLive).toHaveBeenCalledWith(null, expect.anything(), expect.anything());
      expect(result.live).toBeNull();
      warn.mockRestore();
    });

    it.each([
      ['the USA', { ...ukInput, country: 'USA' as const }],
      ['a pinned dev provider', { ...ukInput, devProvider: 'reed' }]
    ])('never widens for %s', async (_, input) => {
      const result = await computeBenchmark(event, input);

      expect(widenLive).not.toHaveBeenCalled();
      expect(result.live).toMatchObject({ basis: 'exact' });
    });
  });
});

describe('scoreBenchmark', () => {
  const baselines: Baselines = {
    macroNational: percentiles(40000),
    macroRegional: null,
    microNational: null,
    microRegional: null,
    officialTitle: null,
    dataYear: 2026
  };
  const live: LiveTier = {
    histogram: { 40000: 10 },
    buckets: [{ value: 40000, count: 10 }],
    provider: 'reed',
    count: 10,
    mean: 42000,
    percentiles: null,
    sampleSize: 10,
    stale: false,
    basis: 'exact'
  };

  it('scores from the live tier alone when there is no occupation data', () => {
    expect(scoreBenchmark('UK', 45000, baselines, live)).not.toBeNull();
  });

  it('has no score without the national all-roles baseline', () => {
    expect(scoreBenchmark('UK', 45000, { ...baselines, macroNational: null }, live)).toBeNull();
  });

  it('has no score for a zero or negative salary', () => {
    expect(scoreBenchmark('UK', 0, baselines, live)).toBeNull();
    expect(scoreBenchmark('UK', -5, baselines, live)).toBeNull();
  });

  it('has no score with neither occupation data nor a live histogram', () => {
    expect(scoreBenchmark('UK', 45000, baselines, null)).toBeNull();
    expect(
      scoreBenchmark('UK', 45000, baselines, { ...live, histogram: {}, buckets: [] })
    ).toBeNull();
  });

  it('passes a null regional median when the national median is zero', () => {
    scoreBenchmark(
      'UK',
      45000,
      {
        ...baselines,
        macroNational: { ...percentiles(0)!, p50: 0 },
        microNational: percentiles(1)
      },
      null
    );
    expect(ukScorer.mock.calls.at(-1)![0]).toMatchObject({
      nationalMedianAllRoles: null,
      regionalMedianAllRoles: null,
      microNationalOfficialTitle: ''
    });
  });
});
