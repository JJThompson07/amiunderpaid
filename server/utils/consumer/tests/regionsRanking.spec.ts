import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsumerAccountProfile } from '../../../../shared/utils/consumerAccount';
import { GB_REGIONS, NORTHERN_IRELAND_GSS } from '../../../../shared/utils/gbRegions';
import type {
  RegionsRankingReady,
  RegionsRankingResponse,
  UsRegionsRankingReady
} from '../../../../shared/utils/regionsRanking';
import type { MicroBaselines } from '../../engine/types';

const getGeoEconomics = vi.fn();
vi.mock('../../economics', () => ({ getGeoEconomics }));
const getRegionalOccupationPay = vi.fn();
const getUsOccupationPayByState = vi.fn();
vi.mock('../../engine/baselines', () => ({ getRegionalOccupationPay, getUsOccupationPayByState }));
const getAllUsStateRents = vi.fn();
vi.mock('../../usEconomics', () => ({ getAllUsStateRents }));
const runtime = { public: { consumerAccountsEnabled: true, usAccountsEnabled: false } };
vi.stubGlobal('useRuntimeConfig', () => runtime);
// 9a's helper fills a region with the UK figure: the ranking must never reach it
const typicalPayFor = vi.fn();
vi.mock('../moneyAndPlace', () => ({ typicalPayFor }));

const { getConsumerRegionsRanking } = await import('../regionsRanking');

const sam: ConsumerAccountProfile = {
  uid: 'u1',
  displayName: 'Sam',
  country: 'uk',
  payCurrency: 'GBP',
  paidSalary: 58000,
  salaryConversion: null,
  homeSocCode: null,
  homeMatchedRole: null,
  salary: 58000,
  jobTitle: 'Senior Platform Engineer',
  socCode: '2134',
  matchedRole: 'Programmers and software development professionals',
  location: 'London',
  locationGss: 'E12000007',
  homeLocation: 'South East',
  homeLocationGss: 'E12000008',
  liveWhereYouWork: false,
  studentLoan: 'plan2',
  pensionPct: 5,
  pensionMethod: 'salary_sacrifice',
  filingStatus: null,
  retirement401kPct: null,
  payDataConsent: false,
  payDataConsentAt: null,
  freeCvReadUsedAt: null,
  freeCvReadDepth: null,
  defaultAiDepth: null,
  pdfName: null,
  reportStyle: 'bold',
  aiProfileConsentAt: null,
  scoreUsage: null,
  createdAt: '2025-03-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z'
};

const pay = (p50: number): MicroBaselines['microNational'] => ({
  mean: p50,
  p10: null,
  p25: null,
  p50,
  p75: null,
  p90: null
});
const micro = (overrides: Partial<MicroBaselines> = {}): MicroBaselines => ({
  microNational: pay(60000),
  microRegional: pay(50000),
  regionalBasis: 'regional',
  officialTitle: 'Programmers and software development professionals',
  dataYear: 2026,
  ...overrides
});
const RENTS: Record<string, number> = { 'South East': 1453, Wales: 849, 'Northern Ireland': 874 };
const geoFor = (name: string): object => ({ rent: { average: RENTS[name] ?? 1000 } });

beforeEach(() => {
  vi.clearAllMocks();
  getRegionalOccupationPay.mockResolvedValue(micro());
  getGeoEconomics.mockImplementation(async (name: string) => geoFor(name));
});

const readyFor = async (account: ConsumerAccountProfile = sam): Promise<RegionsRankingReady> => {
  const result = await getConsumerRegionsRanking(account);
  if (result.status !== 'ready' || result.country !== 'uk') {
    throw new Error(`expected a UK ranking, got ${result.status}`);
  }
  return result;
};

describe('getConsumerRegionsRanking', () => {
  it.each([
    ['a salary', { salary: null }, { status: 'missing_salary' }],
    ['a place', { location: null, locationGss: null }, { status: 'missing_place' }],
    ['a job group', { socCode: null }, { status: 'missing_job_group', country: 'uk' }]
  ])('asks for %s before reading anything', async (_, overrides, expected) => {
    await expect(getConsumerRegionsRanking({ ...sam, ...overrides })).resolves.toEqual(expected);
    expect(getRegionalOccupationPay).not.toHaveBeenCalled();
    expect(getGeoEconomics).not.toHaveBeenCalled();
  });

  it('answers unsupported for someone living in the US, reading nothing', async () => {
    const account: ConsumerAccountProfile = {
      ...sam,
      country: 'usa',
      location: 'California',
      locationGss: 'US-CA',
      liveWhereYouWork: true
    };
    await expect(getConsumerRegionsRanking(account)).resolves.toEqual({
      status: 'unsupported_country'
    });
    expect(getRegionalOccupationPay).not.toHaveBeenCalled();
  });

  it('ranks with the UK job group for home when they work in the US (openspec us-accounts-profile)', async () => {
    const crossBorder: ConsumerAccountProfile = {
      ...sam,
      country: 'usa',
      socCode: '15-1252',
      location: 'California',
      locationGss: 'US-CA',
      homeLocation: 'North West',
      homeLocationGss: 'E12000002',
      payCurrency: 'USD',
      paidSalary: 100000,
      salary: 78000,
      matchedRole: 'Software Developers',
      homeSocCode: '2134',
      homeMatchedRole: 'Programmers and software development professionals'
    };
    const result = await readyFor(crossBorder);
    // the page names the UK job it ranked, not the US one
    expect(result.matchedRole).toBe('Programmers and software development professionals');
    expect(getRegionalOccupationPay).toHaveBeenCalledTimes(11);
    expect(getRegionalOccupationPay).not.toHaveBeenCalledWith('15-1252', expect.anything());
    expect(getRegionalOccupationPay).toHaveBeenCalledWith('2134', 'E12000002');
    expect(result.rows.some((row) => row.isWorkRegion)).toBe(false);
    await expect(getConsumerRegionsRanking({ ...crossBorder, homeSocCode: null })).resolves.toEqual(
      {
        status: 'missing_job_group',
        country: 'uk'
      }
    );
  });

  it("reads the saved job group's pay and the rent in each of the 11 GB regions", async () => {
    const result = await readyFor();
    expect(result.rows).toHaveLength(11);
    const regions = Object.values(GB_REGIONS);
    expect(getRegionalOccupationPay).toHaveBeenCalledTimes(11);
    for (const region of regions) {
      expect(getRegionalOccupationPay).toHaveBeenCalledWith('2134', region.gss);
      expect(getGeoEconomics).toHaveBeenCalledWith(region.name);
    }
    expect(getGeoEconomics).not.toHaveBeenCalledWith('Northern Ireland');
    expect(typicalPayFor).not.toHaveBeenCalled();
    // their own figure uses the rent where they live
    expect(result.summary.currentLeftAfterRent).not.toBeNull();
  });

  it('never fills a region with the UK-wide figure, and passes estimates through', async () => {
    getRegionalOccupationPay.mockImplementation(async (_soc: string, gss: string) =>
      gss === 'W92000004'
        ? micro({ regionalBasis: 'national', microRegional: null })
        : gss === 'E12000001'
          ? micro({ regionalBasis: 'regional-estimated', microRegional: pay(47000) })
          : micro()
    );
    const result = await readyFor();
    const wales = result.rows.find((row) => row.region.gss === 'W92000004')!;
    expect(wales).toMatchObject({
      typicalPay: null,
      rank: null,
      basis: 'national',
      rentMonthly: 849
    });
    const northEast = result.rows.find((row) => row.region.gss === 'E12000001')!;
    expect(northEast).toMatchObject({ typicalPay: 47000, estimated: true });
  });

  it('ignores a stray regional figure the engine marks national', async () => {
    getRegionalOccupationPay.mockResolvedValue(
      micro({ regionalBasis: 'national', microRegional: pay(55000) })
    );
    const result = await readyFor();
    expect(result.rows.every((row) => row.typicalPay === null)).toBe(true);
    expect(result.summary.kind).toBe('no_figures');
  });

  it('treats a missing basis as no figure of its own', async () => {
    getRegionalOccupationPay.mockResolvedValue(micro({ regionalBasis: undefined }));
    const result = await readyFor();
    expect(result.rows.every((row) => row.typicalPay === null && row.basis === 'national')).toBe(
      true
    );
  });

  it('leaves a region without a rent unranked rather than failing', async () => {
    getGeoEconomics.mockImplementation(async (name: string) =>
      name === 'Wales' ? { rent: null } : name === 'Scotland' ? null : geoFor(name)
    );
    const result = await readyFor();
    expect(result.rows.slice(-2).map((row) => row.region.name)).toEqual(['Wales', 'Scotland']);
    expect(result.rows.at(-1)).toMatchObject({ rank: null, rentMonthly: null });
  });

  it('reads Northern Ireland rent once for someone living there, without listing it', async () => {
    const result = await readyFor({
      ...sam,
      location: 'Northern Ireland',
      locationGss: NORTHERN_IRELAND_GSS,
      liveWhereYouWork: true
    });
    expect(getGeoEconomics).toHaveBeenCalledWith('Northern Ireland');
    expect(result.rows.map((row) => row.region.gss)).not.toContain(NORTHERN_IRELAND_GSS);
    expect(result.inNorthernIreland).toBe(true);
    expect(result.currentLeftAfterRent).not.toBeNull();
  });

  it("has no figure of their own when the rent where they live can't be read", async () => {
    getGeoEconomics.mockImplementation(async (name: string) =>
      name === 'South East' ? null : geoFor(name)
    );
    const result = await readyFor();
    expect(result.currentLeftAfterRent).toBeNull();
    expect(result.summary.kind).toBe('no_current_rent');
  });

  it('lets a read failure throw, for the handler to answer opaquely', async () => {
    getRegionalOccupationPay.mockRejectedValueOnce(new Error('DEADLINE_EXCEEDED'));
    await expect(getConsumerRegionsRanking(sam)).rejects.toThrow('DEADLINE_EXCEEDED');
  });

  describe('living in the US with US accounts on (openspec us-take-home-living)', () => {
    // Maya: lives and works in California
    const maya: ConsumerAccountProfile = {
      ...sam,
      country: 'usa',
      payCurrency: 'USD',
      paidSalary: 142000,
      salary: 142000,
      socCode: '15-1252',
      matchedRole: 'Software developers',
      location: 'California',
      locationGss: 'US-CA',
      homeLocation: null,
      homeLocationGss: null,
      liveWhereYouWork: true,
      filingStatus: 'single',
      retirement401kPct: 5
    };
    const usReady = (result: RegionsRankingResponse): UsRegionsRankingReady => {
      if (result.status !== 'ready' || result.country !== 'usa') {
        throw new Error(`expected a US ranking, got ${result.status}`);
      }
      return result;
    };

    beforeEach(() => {
      vi.clearAllMocks();
      runtime.public.usAccountsEnabled = true;
      getUsOccupationPayByState.mockResolvedValue(
        new Map([
          ['US-CA', 160000],
          ['US-TX', 135000]
        ])
      );
      getAllUsStateRents.mockResolvedValue(
        new Map([
          ['US-CA', { year: 2025, average: 2160 }],
          ['US-TX', { year: 2025, average: 1400 }]
        ])
      );
    });

    it('ranks the 50 states and DC in dollars from two batched reads (spec scenario)', async () => {
      const result = usReady(await getConsumerRegionsRanking(maya));
      expect(getUsOccupationPayByState).toHaveBeenCalledWith('15-1252');
      expect(getAllUsStateRents).toHaveBeenCalledTimes(1);
      expect(getRegionalOccupationPay).not.toHaveBeenCalled();
      expect(getGeoEconomics).not.toHaveBeenCalled();
      expect(result.currency).toBe('USD');
      expect(result.rows).toHaveLength(51);
      expect(result.rows.slice(0, 2).map((row) => row.region.code)).toEqual(['US-TX', 'US-CA']);
      const california = result.rows.find((row) => row.region.code === 'US-CA')!;
      expect(california).toMatchObject({
        isLiveRegion: true,
        isWorkRegion: true,
        rentMonthly: 2160
      });
      expect(result.rows.find((row) => row.region.code === 'US-WY')).toMatchObject({
        rank: null,
        typicalPay: null,
        rentMonthly: null
      });
    });

    it('ranks with the US job group for home when they work in the UK (spec scenario)', async () => {
      const result = usReady(
        await getConsumerRegionsRanking({
          ...maya,
          country: 'uk',
          socCode: '2134',
          matchedRole: 'Programmers and software development professionals',
          homeSocCode: '15-1252',
          homeMatchedRole: 'Software developers',
          salary: 102000,
          location: 'London',
          locationGss: 'E12000007',
          liveWhereYouWork: false,
          homeLocation: 'New York',
          homeLocationGss: 'US-NY'
        })
      );
      expect(getUsOccupationPayByState).toHaveBeenCalledWith('15-1252');
      expect(result.matchedRole).toBe('Software developers');
      expect(result.rows.find((row) => row.region.code === 'US-NY')?.isLiveRegion).toBe(true);
      expect(result.rows.some((row) => row.isWorkRegion)).toBe(false);
    });

    it.each([
      ['a salary', { salary: null }, { status: 'missing_salary' }],
      ['a job group', { socCode: null }, { status: 'missing_job_group', country: 'usa' }]
    ])('asks for %s before reading anything', async (_, overrides, expected) => {
      await expect(getConsumerRegionsRanking({ ...maya, ...overrides })).resolves.toEqual(expected);
      expect(getUsOccupationPayByState).not.toHaveBeenCalled();
      expect(getAllUsStateRents).not.toHaveBeenCalled();
    });

    it('lets a read failure throw, for the handler to answer opaquely', async () => {
      getAllUsStateRents.mockRejectedValueOnce(new Error('DEADLINE_EXCEEDED'));
      await expect(getConsumerRegionsRanking(maya)).rejects.toThrow('DEADLINE_EXCEEDED');
    });
  });
});
