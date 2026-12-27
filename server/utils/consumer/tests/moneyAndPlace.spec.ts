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
vi.mock('../../engine/baselines', () => ({ getRegionalOccupationPay }));
const getSalaryHistory = vi.fn();
vi.mock('../salaryHistory', () => ({ getSalaryHistory }));

const { getConsumerMoneyAndPlace } = await import('../moneyAndPlace');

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

const ready = <T extends { status: string }>(result: T): Extract<T, { status: 'ready' }> => {
  expect(result.status).toBe('ready');
  return result as Extract<T, { status: 'ready' }>;
};

describe('getConsumerMoneyAndPlace', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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
});
