import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type { PercentileData } from '../../../../shared/utils/types';

vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const computeBenchmark = vi.fn();
vi.mock('../../engine/computeBenchmark', () => ({ computeBenchmark }));
const getLatestExchangeRate = vi.fn();
vi.mock('../../exchangeRates', () => ({ getLatestExchangeRate }));

const { getConsumerPaySummary } = await import('../pay');

const EVENT = {} as H3Event;
// an older UK account as it reads: pounds, its salary as paid
const ACCOUNT = {
  country: 'uk' as const,
  salary: 58000,
  paidSalary: 58000,
  payCurrency: 'GBP' as const,
  salaryConversion: null,
  jobTitle: 'Senior Platform Engineer',
  socCode: '2134',
  matchedRole: 'Programmers and software development professionals',
  homeSocCode: null,
  homeMatchedRole: null,
  location: 'Leeds',
  locationGss: 'E12000003',
  homeLocation: null,
  homeLocationGss: null,
  liveWhereYouWork: true
};
const percentiles = (p50: number, deciles = false): PercentileData => ({
  mean: p50,
  p10: deciles ? p50 - 20000 : null,
  p25: p50 - 10000,
  p50,
  p75: p50 + 15000,
  p90: deciles ? p50 + 30000 : null
});
type FakeEngine = Record<string, unknown> & { baselines: Record<string, unknown> };
const engine = (overrides: Record<string, unknown> = {}): FakeEngine => ({
  resolution: { soc: '2134', title: 'Programmers', method: 'soc' },
  baselines: {
    microNational: percentiles(60000),
    microRegional: percentiles(62400),
    officialTitle: 'Programmers (official)',
    dataYear: 2025
  },
  basis: 'regional',
  live: null,
  score: null,
  ...overrides
});
// BLS has no `basis`: a state figure or none
const usEngine = (microRegional: PercentileData | null): FakeEngine =>
  engine({
    resolution: { soc: '15-1252', title: 'Software Developers', method: 'soc' },
    basis: undefined,
    baselines: {
      microNational: percentiles(132000, true),
      microRegional,
      officialTitle: 'Software Developers',
      dataYear: 2025
    }
  });
const RATE = { usdPerGbp: 1.25, date: '2026-12-24' };

beforeEach(() => {
  vi.clearAllMocks();
  computeBenchmark.mockResolvedValue(engine());
  getLatestExchangeRate.mockResolvedValue(RATE);
});

describe('getConsumerPaySummary', () => {
  it('asks for a salary before anything else', async () => {
    for (const salary of [null, 0, -1]) {
      await expect(getConsumerPaySummary(EVENT, { ...ACCOUNT, salary })).resolves.toEqual({
        status: 'missing_salary'
      });
    }
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('asks for a job group when none is saved', async () => {
    await expect(getConsumerPaySummary(EVENT, { ...ACCOUNT, socCode: null })).resolves.toEqual({
      status: 'missing_job_group',
      salary: 58000
    });
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('compares a UK account against the regional figure with no live job-board call', async () => {
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).resolves.toEqual({
      status: 'ready',
      work: {
        salary: 58000,
        currency: 'GBP',
        comparedSalary: 58000,
        comparedCurrency: 'GBP',
        typicalPay: 62400,
        lowMark: 52400,
        highMark: 77400,
        markKind: 'quartile',
        difference: -4400,
        jobGroupName: 'Programmers and software development professionals',
        areaName: 'Yorkshire and The Humber',
        accountLocation: 'Leeds',
        basis: 'regional',
        dataYear: 2025,
        source: 'ons',
        fxUsed: null
      },
      home: null,
      homeNeedsJobGroup: false,
      crossCountrySummary: null,
      paidSalary: 58000,
      payCurrency: 'GBP',
      homeSalary: 58000,
      homeCurrency: 'GBP',
      salaryConversion: null
    });
    expect(computeBenchmark).toHaveBeenCalledWith(EVENT, {
      country: 'UK',
      soc: '2134',
      title: 'Senior Platform Engineer',
      location: 'Leeds',
      salary: 58000,
      includeLive: false
    });
    expect(getLatestExchangeRate).not.toHaveBeenCalled();
  });

  it('marks the 10th and 90th percentiles when they are published', async () => {
    computeBenchmark.mockResolvedValue(
      engine({ baselines: { ...engine().baselines, microRegional: percentiles(62400, true) } })
    );
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).resolves.toMatchObject({
      work: { lowMark: 42400, highMark: 92400, markKind: 'decile' }
    });
  });

  it('keeps an estimated regional basis', async () => {
    computeBenchmark.mockResolvedValue(engine({ basis: 'regional-estimated' }));
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).resolves.toMatchObject({
      work: { basis: 'regional-estimated', areaName: 'Yorkshire and The Humber' }
    });
  });

  it('falls back to the national figure, labelled, where there is no regional one', async () => {
    computeBenchmark.mockResolvedValue(
      engine({ basis: 'national', baselines: { ...engine().baselines, microRegional: null } })
    );
    await expect(
      getConsumerPaySummary(EVENT, { ...ACCOUNT, location: 'Belfast' })
    ).resolves.toMatchObject({
      work: { typicalPay: 60000, areaName: 'UK', accountLocation: 'Belfast', basis: 'national' }
    });
  });

  it('uses the national figure when the area is unknown or missing', async () => {
    for (const location of [null, 'Nowhere-on-the-map']) {
      await expect(getConsumerPaySummary(EVENT, { ...ACCOUNT, location })).resolves.toMatchObject({
        work: { typicalPay: 60000, areaName: 'UK', basis: 'national' }
      });
    }
    computeBenchmark.mockResolvedValue(engine({ basis: undefined }));
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).resolves.toMatchObject({
      work: { basis: 'national' }
    });
  });

  it('names the job group from the official title when the account has none', async () => {
    await expect(
      getConsumerPaySummary(EVENT, { ...ACCOUNT, matchedRole: null })
    ).resolves.toMatchObject({ work: { jobGroupName: 'Programmers (official)' } });
    computeBenchmark.mockResolvedValue(
      engine({ baselines: { ...engine().baselines, officialTitle: null } })
    );
    await expect(
      getConsumerPaySummary(EVENT, { ...ACCOUNT, matchedRole: null })
    ).resolves.toMatchObject({ work: { jobGroupName: 'Programmers' } });
  });

  it('answers an opaque 503 when the official figures come back empty', async () => {
    computeBenchmark.mockResolvedValue(
      engine({
        basis: 'national',
        baselines: { microNational: null, microRegional: null, officialTitle: null, dataYear: null }
      })
    );
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).rejects.toMatchObject({
      statusCode: 503,
      statusMessage: 'Pay data temporarily unavailable.'
    });
    computeBenchmark.mockResolvedValue(
      engine({
        baselines: { ...engine().baselines, microRegional: null, microNational: percentiles(0) }
      })
    );
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).rejects.toMatchObject({
      statusCode: 503
    });
  });

  it('lets an engine failure through for the handler to make opaque', async () => {
    computeBenchmark.mockRejectedValue(new Error('firestore down'));
    await expect(getConsumerPaySummary(EVENT, ACCOUNT)).rejects.toThrow('firestore down');
  });
});

describe('US accounts (openspec us-accounts-profile)', () => {
  // Jordan: works and lives in California, paid in dollars
  const JORDAN = {
    ...ACCOUNT,
    country: 'usa' as const,
    salary: 142000,
    paidSalary: 142000,
    payCurrency: 'USD' as const,
    socCode: '15-1252',
    matchedRole: 'Software Developers',
    location: 'California',
    locationGss: 'US-CA'
  };
  // Sam: lives in the North West, works for a California job, paid in dollars, confirmed £74,800
  const SAM = {
    ...JORDAN,
    salary: 74800,
    paidSalary: 95000,
    salaryConversion: { usdPerGbp: 1.27, rateDate: '2026-12-23', calculatedAmount: 74803 },
    homeSocCode: '2134',
    homeMatchedRole: 'Programmers and software development professionals',
    homeLocation: 'North West',
    homeLocationGss: 'E12000002',
    liveWhereYouWork: false
  };

  it('compares against the BLS state figure in dollars', async () => {
    computeBenchmark.mockResolvedValue(usEngine(percentiles(161000, true)));
    const result = await getConsumerPaySummary(EVENT, JORDAN);
    expect(result).toMatchObject({
      status: 'ready',
      work: {
        comparedSalary: 142000,
        comparedCurrency: 'USD',
        typicalPay: 161000,
        markKind: 'decile',
        areaName: 'California',
        basis: 'regional',
        source: 'bls',
        fxUsed: null
      },
      home: null,
      homeCurrency: 'USD'
    });
    expect(computeBenchmark).toHaveBeenCalledWith(EVENT, {
      country: 'USA',
      soc: '15-1252',
      title: 'Senior Platform Engineer',
      location: 'California',
      salary: 142000,
      includeLive: false
    });
  });

  it('falls back to the US national figure when the state has none', async () => {
    computeBenchmark.mockResolvedValue(usEngine(null));
    await expect(getConsumerPaySummary(EVENT, JORDAN)).resolves.toMatchObject({
      work: { typicalPay: 132000, areaName: 'US', basis: 'national', accountLocation: 'California' }
    });
  });

  it('converts pay in another currency to the work place’s at today’s rate', async () => {
    computeBenchmark.mockResolvedValue(usEngine(percentiles(161000, true)));
    // works and lives in California, paid in pounds, confirmed $100,000
    const result = await getConsumerPaySummary(EVENT, {
      ...JORDAN,
      payCurrency: 'GBP',
      paidSalary: 80000,
      salary: 100000,
      salaryConversion: { usdPerGbp: 1.26, rateDate: '2026-12-20', calculatedAmount: 100800 }
    });
    // home and work both use dollars: the confirmed figure, with the rate it was saved at
    expect(result).toMatchObject({
      work: {
        salary: 80000,
        currency: 'GBP',
        comparedSalary: 100000,
        fxUsed: {
          fromCurrency: 'GBP',
          toCurrency: 'USD',
          usdPerGbp: 1.26,
          rateDate: '2026-12-20',
          when: 'saved'
        }
      }
    });
    expect(getLatestExchangeRate).not.toHaveBeenCalled();
  });

  it('converts at today’s rate when home uses another currency than work', async () => {
    computeBenchmark.mockResolvedValue(usEngine(percentiles(161000, true)));
    // lives in the North West, works in California, paid in pounds
    const result = await getConsumerPaySummary(EVENT, {
      ...SAM,
      payCurrency: 'GBP',
      paidSalary: 80000,
      salary: 80000,
      salaryConversion: null
    });
    expect(result).toMatchObject({
      work: {
        comparedSalary: 100000,
        fxUsed: {
          fromCurrency: 'GBP',
          toCurrency: 'USD',
          usdPerGbp: 1.25,
          rateDate: '2026-12-24',
          when: 'today'
        }
      },
      home: { comparedSalary: 80000, fxUsed: null }
    });
  });

  it('compares both places when work and home are in different countries', async () => {
    computeBenchmark
      .mockResolvedValueOnce(usEngine(percentiles(161000, true)))
      .mockResolvedValueOnce(
        engine({ baselines: { ...engine().baselines, microRegional: percentiles(48000, true) } })
      );
    const result = await getConsumerPaySummary(EVENT, SAM);
    expect(result).toMatchObject({
      work: { comparedSalary: 95000, comparedCurrency: 'USD', areaName: 'California' },
      home: {
        salary: 95000,
        currency: 'USD',
        comparedSalary: 74800,
        comparedCurrency: 'GBP',
        typicalPay: 48000,
        highMark: 78000,
        areaName: 'North West',
        source: 'ons',
        jobGroupName: 'Programmers and software development professionals',
        fxUsed: {
          fromCurrency: 'USD',
          toCurrency: 'GBP',
          usdPerGbp: 1.27,
          rateDate: '2026-12-23',
          when: 'saved'
        }
      },
      homeNeedsJobGroup: false,
      crossCountrySummary: {
        home: 'high',
        work: 'low',
        homeArea: 'North West',
        workArea: 'California'
      },
      paidSalary: 95000,
      payCurrency: 'USD',
      homeSalary: 74800,
      homeCurrency: 'GBP'
    });
    expect(computeBenchmark).toHaveBeenLastCalledWith(EVENT, {
      country: 'UK',
      soc: '2134',
      title: 'Senior Platform Engineer',
      location: 'North West',
      salary: 74800,
      includeLive: false
    });
    expect(getLatestExchangeRate).not.toHaveBeenCalled();
  });

  it('asks for the home job group when there is none, comparing work only', async () => {
    computeBenchmark.mockResolvedValue(usEngine(percentiles(161000, true)));
    await expect(
      getConsumerPaySummary(EVENT, { ...SAM, homeSocCode: null, homeMatchedRole: null })
    ).resolves.toMatchObject({ home: null, homeNeedsJobGroup: true, crossCountrySummary: null });
    expect(computeBenchmark).toHaveBeenCalledTimes(1);
  });

  it('lets a rate failure through, already opaque', async () => {
    getLatestExchangeRate.mockRejectedValue(
      Object.assign(new Error('Exchange rate data temporarily unavailable.'), { statusCode: 503 })
    );
    await expect(
      getConsumerPaySummary(EVENT, { ...SAM, payCurrency: 'GBP', salaryConversion: null })
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(computeBenchmark).not.toHaveBeenCalled();
  });

  it('names the home area from its figure when no place name is saved', async () => {
    computeBenchmark
      .mockResolvedValueOnce(usEngine(null))
      .mockResolvedValueOnce(
        engine({ basis: 'national', baselines: { ...engine().baselines, microRegional: null } })
      );
    await expect(
      getConsumerPaySummary(EVENT, { ...SAM, homeLocation: null, location: null })
    ).resolves.toMatchObject({ crossCountrySummary: { homeArea: 'UK', workArea: 'US' } });
  });
});
