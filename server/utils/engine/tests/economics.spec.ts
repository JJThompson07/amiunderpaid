import { beforeEach, describe, expect, it, vi } from 'vitest';
import { calculateTakeHome } from '~~/shared/utils/takeHomePay';
import { calculateUsTakeHome } from '~~/shared/utils/usTakeHomePay';
import type { GeoEconomics } from '../../economics';
import type { MicroBaselines } from '../types';

const getGeoEconomics = vi.fn();
vi.mock('../../economics', () => ({ getGeoEconomics }));
const getRegionalOccupationPay = vi.fn();
const getMicroBaselines = vi.fn();
vi.mock('../baselines', () => ({ getMicroBaselines, getRegionalOccupationPay }));
const getUsGeoEconomics = vi.fn();
vi.mock('../../usEconomics', () => ({ getUsGeoEconomics }));

const { computeEconomics, computeUsEconomics, SCOTLAND_GSS } = await import('../economics');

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
  microRegional: pay(52000),
  regionalBasis: 'regional',
  officialTitle: 'Programmers and software development professionals',
  dataYear: 2026,
  ...overrides
});

const geo = (overrides: Partial<GeoEconomics> = {}): GeoEconomics => ({
  location: {
    name: 'Manchester',
    gss: 'E08000003',
    level: 'lad',
    ctyuaGss: 'E11000001',
    regionGss: 'E12000002',
    regionName: 'North West'
  },
  cpih: { month: '2026-10', index: 144.6, annualChangePct: 3.4 },
  rent: {
    month: '2026-10',
    average: 1300,
    annualChangePct: 5.1,
    gss: 'E08000003',
    name: 'Manchester',
    level: 'lad'
  },
  housePrice: {
    month: '2026-09',
    average: 260000,
    gss: 'E08000003',
    name: 'Manchester',
    level: 'lad'
  },
  sources: [],
  ...overrides
});

describe('computeEconomics', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getGeoEconomics.mockResolvedValue(geo());
    getRegionalOccupationPay.mockResolvedValue(
      micro({ microNational: pay(57000), microRegional: pay(50000), dataYear: 2025 })
    );
  });

  it('computes the ratios at the regional median when the cascade produced one', async () => {
    const takeHomeMonthly = calculateTakeHome({ gross: 52000, taxRegion: 'rUK' }).netMonthly;

    const result = await computeEconomics('Manchester', '2134', micro());

    expect(result).toEqual({
      country: 'UK',
      regionGss: 'E12000002',
      regionName: 'North West',
      taxRegion: 'rUK',
      cpih: { month: '2026-10', annualChangePct: 3.4 },
      rent: { month: '2026-10', average: 1300, gss: 'E08000003', name: 'Manchester', level: 'lad' },
      housePrice: {
        month: '2026-09',
        average: 260000,
        gss: 'E08000003',
        name: 'Manchester',
        level: 'lad'
      },
      atRoleMedian: {
        annualPay: 52000,
        basis: 'regional',
        takeHomeMonthly,
        rentShareOfTakeHome: Math.round((1300 / takeHomeMonthly) * 1000) / 1000,
        housePriceToEarnings: 5
      },
      // regional to regional: 52,000 vs 50,000
      payChangeYoY: 4,
      payYear: 2026
    });
    expect(getRegionalOccupationPay).toHaveBeenCalledWith('2134', 'E12000002', 2025);
  });

  it('carries an estimated basis through to the ratios', async () => {
    const result = await computeEconomics(
      'Manchester',
      '2134',
      micro({ regionalBasis: 'regional-parent' })
    );
    expect(result?.atRoleMedian).toMatchObject({ annualPay: 52000, basis: 'regional-parent' });
  });

  it('uses the national median when the basis is national', async () => {
    const result = await computeEconomics(
      'Belfast',
      '2134',
      micro({ microRegional: null, regionalBasis: 'national' })
    );
    expect(result?.atRoleMedian).toMatchObject({
      annualPay: 60000,
      basis: 'national',
      housePriceToEarnings: 4.33
    });
    // national to national, since this year has no regional figure: 60,000 vs 57,000
    expect(result?.payChangeYoY).toBe(5.3);
  });

  it('uses Scottish bands for a Scottish location', async () => {
    getGeoEconomics.mockResolvedValue(
      geo({
        location: {
          name: 'Edinburgh',
          gss: 'S12000036',
          level: 'lad',
          ctyuaGss: null,
          regionGss: SCOTLAND_GSS,
          regionName: 'Scotland'
        }
      })
    );

    const result = await computeEconomics('Edinburgh', '2134', micro());

    expect(result?.taxRegion).toBe('scotland');
    expect(result).toMatchObject({ regionGss: SCOTLAND_GSS, regionName: 'Scotland' });
    expect(result?.atRoleMedian?.takeHomeMonthly).toBe(
      calculateTakeHome({ gross: 52000, taxRegion: 'scotland' }).netMonthly
    );
  });

  it('gives the East its display name, and no region for a place spanning several', async () => {
    getGeoEconomics.mockResolvedValue(
      geo({
        location: {
          name: 'Norwich',
          gss: 'E07000148',
          level: 'lad',
          ctyuaGss: 'E10000020',
          regionGss: 'E12000006',
          regionName: 'East of England'
        }
      })
    );
    await expect(computeEconomics('Norwich', '2134', micro())).resolves.toMatchObject({
      regionGss: 'E12000006',
      regionName: 'East of England'
    });
    getGeoEconomics.mockResolvedValue(
      geo({
        location: {
          name: 'England',
          gss: 'E92000001',
          level: 'country',
          ctyuaGss: null,
          regionGss: null,
          regionName: null
        }
      })
    );
    await expect(computeEconomics('England', '2134', micro())).resolves.toMatchObject({
      regionGss: null,
      regionName: null
    });
  });

  it('has null ratios for missing area data, and no role figures without pay', async () => {
    getGeoEconomics.mockResolvedValue(geo({ cpih: null, rent: null, housePrice: null }));

    await expect(computeEconomics('Leeds', '2134', micro())).resolves.toMatchObject({
      cpih: null,
      rent: null,
      housePrice: null,
      atRoleMedian: { rentShareOfTakeHome: null, housePriceToEarnings: null }
    });

    const noPay = await computeEconomics(
      'Leeds',
      null,
      micro({ microNational: null, microRegional: null, regionalBasis: 'national', dataYear: null })
    );
    expect(noPay).toMatchObject({ atRoleMedian: null, payChangeYoY: null, payYear: null });
    expect(getRegionalOccupationPay).toHaveBeenCalledTimes(1);
  });

  it('has no pay change without a previous year, or when its records are unpinned', async () => {
    getRegionalOccupationPay.mockResolvedValueOnce(micro({ microNational: null, dataYear: null }));
    await expect(computeEconomics('Leeds', '2134', micro())).resolves.toMatchObject({
      payChangeYoY: null
    });

    // records with no year come back unpinned, as the newest year: never compared with itself
    getRegionalOccupationPay.mockResolvedValueOnce(micro());
    await expect(computeEconomics('Leeds', '2134', micro())).resolves.toMatchObject({
      payChangeYoY: null
    });
  });

  it('drops only the pay change when the previous-year read fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getRegionalOccupationPay.mockRejectedValueOnce(new Error('unavailable'));
    await expect(computeEconomics('Leeds', '2134', micro())).resolves.toMatchObject({
      payChangeYoY: null,
      atRoleMedian: { annualPay: 52000 }
    });

    getRegionalOccupationPay.mockRejectedValueOnce('down');
    await computeEconomics('Leeds', '2134', micro());
    expect(warn).toHaveBeenLastCalledWith(
      '[engine] previous-year pay read failed:',
      'unknown error'
    );
    warn.mockRestore();
  });

  it('is null for an unrecognised location or a failed geo-economics read', async () => {
    getGeoEconomics.mockResolvedValueOnce(null);
    await expect(computeEconomics('Atlantis', '2134', micro())).resolves.toBeNull();

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getGeoEconomics.mockRejectedValueOnce(new Error('firestore down'));
    await expect(computeEconomics('Leeds', '2134', micro())).resolves.toBeNull();
    getGeoEconomics.mockRejectedValueOnce('down');
    await expect(computeEconomics('Leeds', '2134', micro())).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith('[engine] geo-economics read failed:', 'firestore down');
    warn.mockRestore();
  });
});

describe('computeUsEconomics (openspec us-take-home-living)', () => {
  const usGeo = {
    stateCode: 'US-CA',
    stateName: 'California',
    rent: { year: 2025, average: 2160 },
    homeValue: { year: 2025, average: 770700 },
    cpi: {
      divisionId: 'CUUR0490SA0',
      divisionName: 'Pacific',
      states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA'],
      month: '2026-10',
      index: 330,
      annualChangePct: 3.1
    },
    sources: []
  };
  const usMicro = (overrides: Partial<MicroBaselines> = {}): MicroBaselines => ({
    microNational: pay(133000),
    microRegional: pay(160000),
    officialTitle: 'Software developers',
    dataYear: 2026,
    ...overrides
  });

  beforeEach(() => {
    vi.clearAllMocks();
    getUsGeoEconomics.mockResolvedValue(usGeo);
    getMicroBaselines.mockResolvedValue(
      usMicro({ microNational: pay(125000), microRegional: pay(150000), dataYear: 2025 })
    );
  });

  it("works out California's block at the state median, single with no 401(k)", async () => {
    const takeHome = calculateUsTakeHome({ gross: 160000, state: 'US-CA' });
    const result = await computeUsEconomics('california', '15-1252', usMicro());
    expect(getUsGeoEconomics).toHaveBeenCalledWith('US-CA');
    expect(getMicroBaselines).toHaveBeenCalledWith('USA', '15-1252', 'California', 2025);
    expect(result).toEqual({
      country: 'USA',
      stateCode: 'US-CA',
      stateName: 'California',
      taxYear: takeHome.taxYear,
      hasLocalIncomeTax: false,
      taxes401k: false,
      cpi: {
        divisionName: 'Pacific',
        states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA'],
        month: '2026-10',
        annualChangePct: 3.1
      },
      rent: { year: 2025, average: 2160, stateName: 'California' },
      homeValue: { year: 2025, average: 770700, stateName: 'California' },
      atRoleMedian: {
        annualPay: 160000,
        basis: 'regional',
        takeHomeMonthly: takeHome.netMonthly,
        rentShareOfTakeHome: Math.round((2160 / takeHome.netMonthly) * 1000) / 1000,
        homeValueToEarnings: Math.round((770700 / 160000) * 100) / 100
      },
      // state to state: 160,000 vs 150,000
      payChangeYoY: 6.7,
      payYear: 2026
    });
    expect(result).not.toHaveProperty('taxRegion');
    expect(result).not.toHaveProperty('cpih');
  });

  it('flags local income tax and taxed 401(k) where they apply', async () => {
    const result = await computeUsEconomics('Pennsylvania', '15-1252', usMicro());
    expect(result).toMatchObject({ stateCode: 'US-PA', hasLocalIncomeTax: true, taxes401k: true });
  });

  it('uses the US median, marked national, without a state figure; none without either', async () => {
    const national = await computeUsEconomics('Texas', '15-1252', usMicro({ microRegional: null }));
    expect(national?.atRoleMedian).toMatchObject({ annualPay: 133000, basis: 'national' });
    getMicroBaselines.mockClear();
    const none = await computeUsEconomics(
      'Texas',
      null,
      usMicro({ microRegional: null, microNational: null, dataYear: null })
    );
    expect(none).toMatchObject({ atRoleMedian: null, payChangeYoY: null, payYear: null });
    expect(getMicroBaselines).not.toHaveBeenCalled();
  });

  it('has null ratios and cards for figures not stored, and no pay change for another year', async () => {
    getUsGeoEconomics.mockResolvedValue({ ...usGeo, rent: null, homeValue: null });
    getMicroBaselines.mockResolvedValue(usMicro({ dataYear: 2026 }));
    const result = await computeUsEconomics('California', '15-1252', usMicro());
    expect(result).toMatchObject({ rent: null, homeValue: null, payChangeYoY: null });
    expect(result?.atRoleMedian).toMatchObject({
      rentShareOfTakeHome: null,
      homeValueToEarnings: null
    });
    getUsGeoEconomics.mockResolvedValue({ ...usGeo, cpi: null });
    expect((await computeUsEconomics('California', '15-1252', usMicro()))?.cpi).toBeNull();
  });

  it('is null before the first US sync, for a place that is not a state, or on a failed read', async () => {
    getUsGeoEconomics.mockResolvedValue({ ...usGeo, rent: null, homeValue: null, cpi: null });
    expect(await computeUsEconomics('California', '15-1252', usMicro())).toBeNull();
    getUsGeoEconomics.mockResolvedValue(null);
    expect(await computeUsEconomics('California', '15-1252', usMicro())).toBeNull();
    expect(await computeUsEconomics('Puerto Rico', '15-1252', usMicro())).toBeNull();
    expect(await computeUsEconomics('Atlantis', '15-1252', usMicro())).toBeNull();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    getUsGeoEconomics.mockRejectedValueOnce(new Error('DEADLINE_EXCEEDED'));
    expect(await computeUsEconomics('California', '15-1252', usMicro())).toBeNull();
    getUsGeoEconomics.mockRejectedValueOnce('odd');
    expect(await computeUsEconomics('California', '15-1252', usMicro())).toBeNull();
    expect(warn).toHaveBeenCalledWith(
      '[engine] US geo-economics read failed:',
      'DEADLINE_EXCEEDED'
    );
    warn.mockRestore();
  });
});
