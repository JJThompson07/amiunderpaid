import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsumerAccountProfile } from '../../../../shared/utils/consumerAccount';
import { UK_REGIONS } from '../../../../shared/utils/gbRegions';
import type { MicroBaselines } from '../../engine/types';
import { calculateTakeHome } from '../../../../shared/utils/takeHomePay';
import { resolveUkLocation } from '../../../../shared/utils/ukGeo';

const getGeoEconomics = vi.fn();
const getCpihSeries = vi.fn();
vi.mock('../../economics', () => ({ getCpihSeries, getGeoEconomics }));
const getRegionalOccupationPay = vi.fn();
const getMicroBaselines = vi.fn();
vi.mock('../../engine/baselines', () => ({ getMicroBaselines, getRegionalOccupationPay }));
const getUsGeoEconomics = vi.fn();
const getUsDivisionCpiSeries = vi.fn();
vi.mock('../../usEconomics', () => ({ getUsDivisionCpiSeries, getUsGeoEconomics }));
const runtime = { public: { consumerAccountsEnabled: true, usAccountsEnabled: false } };
vi.stubGlobal('useRuntimeConfig', () => runtime);
const getSalaryHistory = vi.fn();
vi.mock('../salaryHistory', () => ({ getSalaryHistory }));

const { getConsumerMoneyAndPlace, typicalPaysFor } = await import('../moneyAndPlace');

const NOW = Date.UTC(2026, 11, 22, 10);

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
  microRegional: pay(64000),
  regionalBasis: 'regional',
  officialTitle: 'Programmers and software development professionals',
  dataYear: 2026,
  ...overrides
});
const geo = (gss: string, name: string): object => ({
  location: { name, gss, level: 'region', ctyuaGss: null, regionGss: gss, regionName: name },
  cpih: null,
  rent: { month: '2026-10', average: 1480, annualChangePct: 5, gss, name, level: 'region' },
  housePrice: { month: '2026-09', average: 388000, gss, name, level: 'region' },
  sources: []
});
const cpih = {
  series: [
    { month: '2025-03', index: 100 },
    { month: '2026-03', index: 103.4 }
  ],
  latest: { month: '2026-03', index: 103.4 }
};
// as getSalaryHistory gives it: each entry with its home-currency figure
const history = {
  entries: [
    {
      id: 'b',
      amount: 58000,
      homeAmount: 58000,
      converted: false,
      rateUsed: null,
      date: '2026-03-10T00:00:00.000Z',
      source: 'settings',
      roleTitle: null
    },
    {
      id: 'a',
      amount: 55000,
      homeAmount: 55000,
      converted: false,
      rateUsed: null,
      date: '2025-03-01T00:00:00.000Z',
      source: 'previous',
      roleTitle: null
    }
  ],
  dismissal: null,
  homeCurrency: 'GBP'
};

const ready = <T extends { status: string }>(
  result: T
): Extract<T, { status: 'ready'; country: 'uk' }> => {
  expect(result).toMatchObject({ status: 'ready', country: 'uk', currency: 'GBP' });
  return result as Extract<T, { status: 'ready'; country: 'uk' }>;
};
const usReady = <T extends { status: string }>(
  result: T
): Extract<T, { status: 'ready'; country: 'usa' }> => {
  expect(result).toMatchObject({ status: 'ready', country: 'usa', currency: 'USD' });
  return result as Extract<T, { status: 'ready'; country: 'usa' }>;
};

describe('getConsumerMoneyAndPlace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    runtime.public.usAccountsEnabled = false;
    getRegionalOccupationPay.mockResolvedValue(micro());
    getGeoEconomics.mockImplementation(async (name: string) => {
      const region = UK_REGIONS.find((item) => item.name === name)!;
      return geo(region.gss, region.name);
    });
    getCpihSeries.mockResolvedValue(cpih);
    getSalaryHistory.mockResolvedValue(history);
  });

  it('works it all out from the account: typical pay where they work, costs where they live', async () => {
    const result = ready(await getConsumerMoneyAndPlace('u1', sam, { now: NOW }));
    // a US salary page carries their 5% pension across as a 401(k) (us-job-comparisons)
    expect(result.abroadTakeHome).toEqual({ filingStatus: 'single', retirement401kPct: 5 });
    expect(getRegionalOccupationPay).toHaveBeenCalledWith('2134', 'E12000007');
    expect(getGeoEconomics).toHaveBeenCalledWith('South East');
    expect(getSalaryHistory).toHaveBeenCalledWith('u1', { now: NOW });
    expect(result.place).toEqual({
      work: { gss: 'E12000007', name: 'London' },
      living: { gss: 'E12000008', name: 'South East' },
      placeMode: 'both'
    });
    expect(result.typicalPay).toEqual({ annualPay: 64000, national: false });
    expect(result.rent).toMatchObject({ average: 1480, month: '2026-10' });
    expect(result.housePrice).toMatchObject({ average: 388000, month: '2026-09' });
    expect(result.payVsPrices).toMatchObject({ status: 'ready', verdict: 'beat' });
    expect(result.summary.pay).toEqual({
      comparison: 'below',
      national: false,
      workRegion: 'London'
    });
  });

  it('reads the work region\'s costs for "I live where I work", and with no home region', async () => {
    const same = ready(
      await getConsumerMoneyAndPlace(
        'u1',
        { ...sam, liveWhereYouWork: true, homeLocation: null, homeLocationGss: null },
        { now: NOW }
      )
    );
    expect(same.place.placeMode).toBe('same');
    expect(getGeoEconomics).toHaveBeenLastCalledWith('London');

    const fallback = ready(
      await getConsumerMoneyAndPlace(
        'u1',
        { ...sam, homeLocation: null, homeLocationGss: null },
        { now: NOW }
      )
    );
    expect(fallback.place.placeMode).toBe('fallback');
    expect(getGeoEconomics).toHaveBeenLastCalledWith('London');
  });

  it('uses Scottish tax bands when they live in Scotland', async () => {
    const result = ready(
      await getConsumerMoneyAndPlace(
        'u1',
        { ...sam, homeLocation: 'Scotland', homeLocationGss: 'S92000003' },
        { now: NOW }
      )
    );
    expect(result.takeHome.taxRegion).toBe('scotland');
    expect(result.takeHome.monthly).toBe(
      calculateTakeHome({
        gross: 58000,
        taxRegion: 'scotland',
        studentLoans: ['plan2'],
        pensionPct: 5,
        pensionMethod: 'salary_sacrifice'
      }).netMonthly
    );
  });

  it('assumes no loan or pension without take-home settings', async () => {
    const result = ready(
      await getConsumerMoneyAndPlace(
        'u1',
        { ...sam, studentLoan: null, pensionPct: null, pensionMethod: null },
        { now: NOW }
      )
    );
    expect(result.takeHome).toMatchObject({ assumedNone: true, studentLoan: null, pensionPct: 0 });
  });

  it('falls back to the UK figure, marked national, when the region has none', async () => {
    getRegionalOccupationPay.mockResolvedValue(
      micro({ microRegional: null, regionalBasis: 'national' })
    );
    const result = ready(
      await getConsumerMoneyAndPlace(
        'u1',
        { ...sam, location: 'Northern Ireland', locationGss: 'N92000002' },
        { now: NOW }
      )
    );
    expect(getRegionalOccupationPay).toHaveBeenCalledWith('2134', 'N92000002');
    expect(result.typicalPay).toEqual({ annualPay: 60000, national: true });
    expect(result.summary.pay).toMatchObject({ national: true });
  });

  it('uses an estimated regional figure as regional', async () => {
    getRegionalOccupationPay.mockResolvedValue(micro({ regionalBasis: 'regional-parent' }));
    const result = ready(await getConsumerMoneyAndPlace('u1', sam, { now: NOW }));
    expect(result.typicalPay).toEqual({ annualPay: 64000, national: false });
  });

  it('has no typical pay without a job group or any published figure', async () => {
    const noSoc = ready(
      await getConsumerMoneyAndPlace('u1', { ...sam, socCode: null }, { now: NOW })
    );
    expect(noSoc.typicalPay).toBeNull();
    expect(getRegionalOccupationPay).not.toHaveBeenCalled();

    getRegionalOccupationPay.mockResolvedValue(
      micro({ microNational: null, microRegional: pay(0), regionalBasis: 'regional' })
    );
    const none = ready(await getConsumerMoneyAndPlace('u1', sam, { now: NOW }));
    expect(none.typicalPay).toBeNull();
    expect(none.summary.pay).toBeNull();
  });

  it('leaves out rent and house prices that are not published, without failing', async () => {
    getGeoEconomics.mockResolvedValue({
      ...(geo('E12000008', 'South East') as object),
      rent: null,
      housePrice: null
    });
    const missing = ready(await getConsumerMoneyAndPlace('u1', sam, { now: NOW }));
    expect(missing.rent).toBeNull();
    expect(missing.housePrice).toBeNull();

    getGeoEconomics.mockResolvedValue(null);
    const unknown = ready(await getConsumerMoneyAndPlace('u1', sam, { now: NOW }));
    expect(unknown.rent).toBeNull();
  });

  it('skips the living-cost read for a stored place that is not a region', async () => {
    const result = ready(
      await getConsumerMoneyAndPlace(
        'u1',
        { ...sam, homeLocation: 'Somewhere', homeLocationGss: 'X99999999' },
        { now: NOW }
      )
    );
    expect(getGeoEconomics).not.toHaveBeenCalled();
    expect(result.rent).toBeNull();
  });

  it('asks for a salary or a place before reading anything', async () => {
    await expect(
      getConsumerMoneyAndPlace('u1', { ...sam, salary: null }, { now: NOW })
    ).resolves.toEqual({ status: 'missing_salary' });
    await expect(
      getConsumerMoneyAndPlace('u1', { ...sam, location: null, locationGss: null })
    ).resolves.toEqual({ status: 'missing_place' });
    for (const reader of [
      getRegionalOccupationPay,
      getGeoEconomics,
      getCpihSeries,
      getSalaryHistory
    ]) {
      expect(reader).not.toHaveBeenCalled();
    }
  });

  it('is coming soon for someone living in the US, reading nothing (openspec us-accounts-profile)', async () => {
    const jordan = {
      ...sam,
      country: 'usa' as const,
      location: 'California',
      locationGss: 'US-CA',
      liveWhereYouWork: true
    };
    await expect(getConsumerMoneyAndPlace('u1', jordan, { now: NOW })).resolves.toEqual({
      status: 'coming_soon',
      place: {
        work: { gss: 'US-CA', name: 'California' },
        living: { gss: 'US-CA', name: 'California' },
        placeMode: 'same'
      }
    });
    for (const reader of [
      getRegionalOccupationPay,
      getGeoEconomics,
      getCpihSeries,
      getSalaryHistory
    ]) {
      expect(reader).not.toHaveBeenCalled();
    }
  });

  it('keeps working in pounds for someone living in the UK and working in the US, with no typical pay', async () => {
    // openspec us-accounts-profile
    const workingInCalifornia = {
      ...sam,
      country: 'usa' as const,
      socCode: '15-1252',
      location: 'California',
      locationGss: 'US-CA',
      homeLocation: 'North West',
      homeLocationGss: 'E12000002',
      payCurrency: 'USD' as const,
      paidSalary: 100000,
      salary: 78000,
      homeSocCode: '2134'
    };
    const result = await getConsumerMoneyAndPlace('u1', workingInCalifornia, { now: NOW });
    expect(result).toMatchObject({ status: 'ready', salary: 78000, typicalPay: null });
    expect(getRegionalOccupationPay).not.toHaveBeenCalled();
    expect(getGeoEconomics).toHaveBeenCalledWith('North West');
  });

  it('compares pay with prices in pounds when the newest salary was saved in dollars', async () => {
    getSalaryHistory.mockResolvedValue({
      homeCurrency: 'GBP',
      dismissal: null,
      entries: [
        {
          id: 'b',
          amount: 95000,
          currency: 'USD',
          homeAmount: 74800,
          converted: true,
          rateUsed: { usdPerGbp: 1.27, date: '2026-12-24' },
          date: '2026-12-24T00:00:00.000Z',
          source: 'settings',
          roleTitle: null
        },
        {
          id: 'a',
          amount: 62000,
          homeAmount: 62000,
          converted: false,
          rateUsed: null,
          date: '2025-03-01T00:00:00.000Z',
          source: 'previous',
          roleTitle: null
        }
      ]
    });
    const result = ready(await getConsumerMoneyAndPlace('u1', sam, { now: NOW }));
    // £74,800 against £62,000, not $95,000 against £62,000
    expect(result.payVsPrices).toMatchObject({
      status: 'ready',
      previous: { amount: 62000 },
      latest: { amount: 74800 }
    });
  });

  it('throws a read failure for the handler to make opaque', async () => {
    getCpihSeries.mockRejectedValue(new Error('firestore down'));
    await expect(getConsumerMoneyAndPlace('u1', sam, { now: NOW })).rejects.toThrow(
      'firestore down'
    );
  });

  it('looks living costs up by a name that resolves to the region itself, for all 12', () => {
    for (const region of UK_REGIONS) {
      expect(resolveUkLocation(region.name)).toMatchObject({
        gss: region.gss,
        level: 'region',
        regionGss: region.gss
      });
    }
  });

  describe('living in the US with US accounts on (openspec us-take-home-living)', () => {
    const division = {
      divisionId: 'CUUR0490SA0',
      divisionName: 'Pacific',
      seriesId: 'CUUR0490SA0',
      states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA'],
      series: [
        { month: '2025-03', index: 320 },
        { month: '2026-03', index: 329.6 }
      ],
      latest: { month: '2026-03', index: 329.6 }
    };
    const usGeo = {
      stateCode: 'US-CA',
      stateName: 'California',
      rent: { year: 2025, average: 2160 },
      homeValue: { year: 2025, average: 770700 },
      cpi: null,
      sources: []
    };
    const usHistory = {
      ...history,
      homeCurrency: 'USD',
      entries: history.entries.map((entry, i) => ({
        ...entry,
        amount: i === 0 ? 142000 : 135000,
        homeAmount: i === 0 ? 142000 : 135000
      }))
    };
    // Maya: lives and works in California, single, 5% 401(k)
    const maya: ConsumerAccountProfile = {
      ...sam,
      country: 'usa',
      payCurrency: 'USD',
      paidSalary: 142000,
      salary: 142000,
      socCode: '15-1252',
      location: 'California',
      locationGss: 'US-CA',
      homeLocation: null,
      homeLocationGss: null,
      liveWhereYouWork: true,
      studentLoan: null,
      pensionPct: null,
      pensionMethod: null,
      filingStatus: 'single',
      retirement401kPct: 5
    };

    beforeEach(() => {
      runtime.public.usAccountsEnabled = true;
      getMicroBaselines.mockResolvedValue(micro({ microRegional: pay(155000) }));
      getUsGeoEconomics.mockResolvedValue(usGeo);
      getUsDivisionCpiSeries.mockResolvedValue(division);
      getSalaryHistory.mockResolvedValue(usHistory);
    });

    it('works out California figures in dollars with BLS typical pay (spec scenario)', async () => {
      const result = usReady(await getConsumerMoneyAndPlace('u1', maya, { now: NOW }));
      expect(getMicroBaselines).toHaveBeenCalledWith('USA', '15-1252', 'California');
      expect(getUsGeoEconomics).toHaveBeenCalledWith('US-CA');
      expect(getUsDivisionCpiSeries).toHaveBeenCalledWith('US-CA');
      expect(result).toMatchObject({
        typicalPay: { annualPay: 155000, national: false },
        takeHome: { stateCode: 'US-CA', retirement401kPct: 5, payrollTaxes: ['caSdi'] },
        rent: { average: 2160, year: 2025 },
        homeValue: { average: 770700, year: 2025, ratio: 770700 / 142000 },
        cpiScope: { divisionId: 'CUUR0490SA0', divisionName: 'Pacific' },
        payVsPrices: { status: 'ready', cpihStartMonth: '2025-03', cpihEndMonth: '2026-03' }
      });
      // a UK salary page carries her 5% 401(k) across as a pension (us-job-comparisons)
      expect(result.abroadTakeHome).toEqual({
        studentLoan: null,
        pensionPct: 5,
        pensionMethod: 'salary_sacrifice'
      });
      expect(result).not.toHaveProperty('housePrice');
      for (const reader of [getRegionalOccupationPay, getGeoEconomics, getCpihSeries]) {
        expect(reader).not.toHaveBeenCalled();
      }
    });

    it('falls back to the US figure, marked national, and to none', async () => {
      getMicroBaselines.mockResolvedValue(
        micro({ microRegional: null, microNational: pay(130000) })
      );
      expect(usReady(await getConsumerMoneyAndPlace('u1', maya, { now: NOW })).typicalPay).toEqual({
        annualPay: 130000,
        national: true
      });
      getMicroBaselines.mockResolvedValue(micro({ microRegional: pay(0), microNational: null }));
      expect(
        usReady(await getConsumerMoneyAndPlace('u1', maya, { now: NOW })).typicalPay
      ).toBeNull();
      const noSoc = usReady(
        await getConsumerMoneyAndPlace('u1', { ...maya, socCode: null }, { now: NOW })
      );
      expect(noSoc.typicalPay).toBeNull();
    });

    it('uses New York costs and no typical pay for someone working in London (spec scenario)', async () => {
      const result = usReady(
        await getConsumerMoneyAndPlace(
          'u1',
          {
            ...maya,
            country: 'uk',
            payCurrency: 'GBP',
            paidSalary: 80000,
            salary: 102000,
            socCode: '2134',
            location: 'London',
            locationGss: 'E12000007',
            liveWhereYouWork: false,
            homeLocation: 'New York',
            homeLocationGss: 'US-NY'
          },
          { now: NOW }
        )
      );
      expect(getMicroBaselines).not.toHaveBeenCalled();
      expect(getRegionalOccupationPay).not.toHaveBeenCalled();
      expect(getUsGeoEconomics).toHaveBeenCalledWith('US-NY');
      expect(result.typicalPay).toBeNull();
      expect(result.takeHome).toMatchObject({
        stateCode: 'US-NY',
        payrollTaxes: ['nyPfl', 'nyDbl']
      });
    });

    it('shows "no figure" states before the first US sync, without failing', async () => {
      getUsGeoEconomics.mockResolvedValue({ ...usGeo, rent: null, homeValue: null });
      getUsDivisionCpiSeries.mockResolvedValue({ ...division, series: [], latest: null });
      const result = usReady(await getConsumerMoneyAndPlace('u1', maya, { now: NOW }));
      expect(result).toMatchObject({ rent: null, homeValue: null, cpiScope: null });
      getUsGeoEconomics.mockResolvedValue(null);
      getUsDivisionCpiSeries.mockResolvedValue(null);
      expect(usReady(await getConsumerMoneyAndPlace('u1', maya, { now: NOW })).rent).toBeNull();
    });

    it('asks for a salary before reading anything', async () => {
      await expect(
        getConsumerMoneyAndPlace('u1', { ...maya, salary: null }, { now: NOW })
      ).resolves.toEqual({ status: 'missing_salary' });
      for (const reader of [
        getMicroBaselines,
        getUsGeoEconomics,
        getUsDivisionCpiSeries,
        getSalaryHistory
      ]) {
        expect(reader).not.toHaveBeenCalled();
      }
    });

    it('lets a read failure through for the handler to answer 503', async () => {
      getUsGeoEconomics.mockRejectedValue(new Error('firestore down'));
      await expect(getConsumerMoneyAndPlace('u1', maya, { now: NOW })).rejects.toThrow(
        'firestore down'
      );
    });
  });
});

describe('typicalPaysFor (openspec other-roles)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('reads each UK group once, in the work region, by its code', async () => {
    getRegionalOccupationPay.mockImplementation(async (soc: string) =>
      soc === '2133' ? micro() : micro({ regionalBasis: 'national', microNational: null })
    );
    const pays = await typicalPaysFor('uk', { gss: 'E12000002', name: 'North West' }, [
      '2133',
      '2137',
      '2133'
    ]);
    expect(pays).toEqual(
      new Map([
        ['2133', { annualPay: 64000, national: false }],
        ['2137', null]
      ])
    );
    expect(getRegionalOccupationPay).toHaveBeenCalledTimes(2);
    expect(getRegionalOccupationPay).toHaveBeenCalledWith('2133', 'E12000002');
  });

  it('reads US groups in the work state, by its name', async () => {
    getMicroBaselines.mockResolvedValue(micro({ microRegional: null, microNational: pay(127500) }));
    const pays = await typicalPaysFor('usa', { gss: 'US-CA', name: 'California' }, ['15-1251']);
    expect(pays).toEqual(new Map([['15-1251', { annualPay: 127500, national: true }]]));
    expect(getMicroBaselines).toHaveBeenCalledWith('USA', '15-1251', 'California');
  });
});
