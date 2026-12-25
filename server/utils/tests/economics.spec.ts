import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Docs by "collection/id"; getAll returns snapshots in the order asked, like Firestore
let docs: Record<string, Record<string, unknown>> = {};
let failWith: unknown = null;
const getAll = vi.fn(async (...refs: { path: string }[]): Promise<unknown[]> => {
  if (failWith) {
    throw failWith;
  }
  return refs.map((ref) => ({ exists: ref.path in docs, data: () => docs[ref.path] }));
});
vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string) => ({
      doc: (id: string) => ({
        path: `${name}/${id}`,
        get: async (): Promise<unknown> => {
          if (failWith) {
            throw failWith;
          }
          const path = `${name}/${id}`;
          return { exists: path in docs, data: () => docs[path] };
        }
      })
    }),
    getAll
  })
}));

const {
  ECONOMICS_CACHE_MAX_ENTRIES,
  ECONOMICS_CACHE_TTL_MS,
  clearCpihSeriesCache,
  clearEconomicsCache,
  economicsCacheSize,
  getCpihSeries,
  getGeoEconomics
} = await import('../economics');

const cpih = {
  latest: { month: '2026-10', index: 144.6 },
  annualChangePct: 3.7,
  series: []
};
const rent = (gss: string, name: string, average: number): Record<string, unknown> => ({
  gss,
  name,
  month: '2026-10',
  average,
  annualChangePct: 2.1
});

describe('getGeoEconomics', () => {
  beforeEach(() => {
    docs = {
      'uk_economic_indicators/cpih': cpih,
      'uk_rents/E12000005': rent('E12000005', 'West Midlands', 1050),
      'uk_rents/K02000001': rent('K02000001', 'United Kingdom', 1411)
    };
    failWith = null;
    clearEconomicsCache();
    getAll.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the local authority's own rent when it has one", async () => {
    docs['uk_rents/E07000222'] = rent('E07000222', 'Warwick', 1295);

    const result = await getGeoEconomics('CV34 4AB');

    expect(result).toEqual({
      location: expect.objectContaining({ gss: 'E07000222', regionName: 'West Midlands' }),
      cpih: { month: '2026-10', index: 144.6, annualChangePct: 3.7 },
      rent: {
        month: '2026-10',
        average: 1295,
        annualChangePct: 2.1,
        gss: 'E07000222',
        name: 'Warwick',
        level: 'lad'
      },
      housePrice: null,
      sources: expect.arrayContaining(['ONS Price Index of Private Rents (PIPR)'])
    });
    // CPIH, then the district, its county and its region for rents and house prices, in one read
    expect(getAll.mock.calls[0]!.map((ref) => ref.path)).toEqual([
      'uk_economic_indicators/cpih',
      'uk_rents/E07000222',
      'uk_rents/E10000031',
      'uk_rents/E12000005',
      'uk_house_prices/E07000222',
      'uk_house_prices/E10000031',
      'uk_house_prices/E12000005'
    ]);
  });

  it('falls back to the upper-tier area', async () => {
    docs['uk_rents/E10000031'] = rent('E10000031', 'Warwickshire', 1200);
    await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({
      rent: { gss: 'E10000031', level: 'ctyua' }
    });
  });

  it("falls back to the region when the district has no figure (the spec's scenario)", async () => {
    await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({
      rent: { gss: 'E12000005', average: 1050, level: 'region' }
    });
  });

  it('gives a county the region figure, since PIPR publishes no counties', async () => {
    await expect(getGeoEconomics('Warwickshire')).resolves.toMatchObject({
      location: { level: 'ctyua' },
      rent: { gss: 'E12000005', level: 'region' }
    });
  });

  it("asks a unitary authority's own code once", async () => {
    await getGeoEconomics('Darlington');
    expect(getAll.mock.calls[0]!.map((ref) => ref.path)).toEqual([
      'uk_economic_indicators/cpih',
      'uk_rents/E06000005',
      'uk_rents/E12000001',
      'uk_house_prices/E06000005',
      'uk_house_prices/E12000001'
    ]);
  });

  it('reads a country-level place by its own code', async () => {
    await expect(getGeoEconomics('United Kingdom')).resolves.toMatchObject({
      rent: { gss: 'K02000001', level: 'country' }
    });
  });

  it('labels a metropolitan county figure by its region', async () => {
    await expect(getGeoEconomics('West Midlands Met County')).resolves.toMatchObject({
      rent: { gss: 'E12000005', level: 'region' }
    });
  });

  it('returns a null rent when no area has one', async () => {
    await expect(getGeoEconomics('Belfast')).resolves.toMatchObject({
      location: { gss: 'N09000003', regionGss: 'N92000002' },
      rent: null
    });
  });

  it('returns a null CPIH before the first sync', async () => {
    delete docs['uk_economic_indicators/cpih'];
    await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({ cpih: null });
  });

  it('defaults a missing annual change to null', async () => {
    docs['uk_economic_indicators/cpih'] = { latest: cpih.latest };
    docs['uk_rents/E12000005'] = {
      ...rent('E12000005', 'West Midlands', 1050),
      annualChangePct: undefined
    };
    await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({
      cpih: { annualChangePct: null },
      rent: { annualChangePct: null }
    });
  });

  describe('house price', () => {
    const price = (gss: string, name: string, averagePrice: number): Record<string, unknown> => ({
      gss,
      name,
      month: '2026-09',
      averagePrice
    });

    it("uses the local authority's own house price when it has one", async () => {
      docs['uk_house_prices/E07000222'] = price('E07000222', 'Warwick', 345000);
      docs['uk_house_prices/E12000005'] = price('E12000005', 'West Midlands', 250000);
      await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({
        housePrice: {
          month: '2026-09',
          average: 345000,
          gss: 'E07000222',
          name: 'Warwick',
          level: 'lad'
        },
        sources: expect.arrayContaining(['HM Land Registry UK House Price Index'])
      });
    });

    it('falls back to the upper-tier area, which UK HPI does publish', async () => {
      docs['uk_house_prices/E10000031'] = price('E10000031', 'Warwickshire', 330000);
      await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({
        housePrice: { gss: 'E10000031', level: 'ctyua' }
      });
    });

    it("falls back to the region (the spec's scenario), independently of the rent", async () => {
      docs['uk_rents/E07000222'] = rent('E07000222', 'Warwick', 1295);
      docs['uk_house_prices/E12000005'] = price('E12000005', 'West Midlands', 250000);
      await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({
        rent: { level: 'lad' },
        housePrice: { gss: 'E12000005', average: 250000, level: 'region' }
      });
    });

    it('is null when no area has one', async () => {
      await expect(getGeoEconomics('Warwick')).resolves.toMatchObject({ housePrice: null });
    });
  });

  it('returns null for an unresolvable location without reading Firestore', async () => {
    await expect(getGeoEconomics('Atlantis')).resolves.toBeNull();
    expect(getAll).not.toHaveBeenCalled();
  });

  describe('cache', () => {
    it('serves a repeat request from memory', async () => {
      await getGeoEconomics('Warwick');
      await getGeoEconomics('warwick');
      expect(getAll).toHaveBeenCalledTimes(1);
    });

    it('reloads after the TTL', async () => {
      vi.useFakeTimers();
      await getGeoEconomics('Warwick');
      vi.advanceTimersByTime(ECONOMICS_CACHE_TTL_MS - 1);
      await getGeoEconomics('Warwick');
      expect(getAll).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      await getGeoEconomics('Warwick');
      expect(getAll).toHaveBeenCalledTimes(2);
      // the expired entry was swept on write
      expect(economicsCacheSize()).toBe(1);
    });

    it('never holds more than the maximum entry count, evicting the oldest first', async () => {
      const { places } = await import('../../../shared/data/uk-geo.json');
      const names = [...new Set(Object.values(places).map((place) => place.name))];
      expect(names.length).toBeGreaterThan(ECONOMICS_CACHE_MAX_ENTRIES);
      for (const name of names) {
        await getGeoEconomics(name);
      }
      expect(economicsCacheSize()).toBe(ECONOMICS_CACHE_MAX_ENTRIES);

      getAll.mockClear();
      // the newest entry is still cached, the oldest was evicted
      await getGeoEconomics(names.at(-1)!);
      expect(getAll).not.toHaveBeenCalled();
      await getGeoEconomics(names[0]!);
      expect(getAll).toHaveBeenCalledTimes(1);
    });

    it('throws a Firestore failure and does not cache it', async () => {
      failWith = new Error('firestore down');
      await expect(getGeoEconomics('Warwick')).rejects.toThrow('firestore down');
      expect(economicsCacheSize()).toBe(0);
    });
  });
});

describe('getCpihSeries (openspec money-and-place)', () => {
  beforeEach(() => {
    docs = {};
    failWith = null;
    clearCpihSeriesCache();
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the stored series in month order and the latest point', async () => {
    docs['uk_economic_indicators/cpih'] = {
      latest: { month: '2026-11', index: 144.4 },
      series: [
        { month: '1988-02', index: 46.9 },
        { month: '1988-01', index: 46.7 },
        { month: '2026-11', index: 144.4, extra: 'dropped' }
      ]
    };
    await expect(getCpihSeries()).resolves.toEqual({
      series: [
        { month: '1988-01', index: 46.7 },
        { month: '1988-02', index: 46.9 },
        { month: '2026-11', index: 144.4 }
      ],
      latest: { month: '2026-11', index: 144.4 }
    });
  });

  it('leaves out malformed points and a malformed latest', async () => {
    docs['uk_economic_indicators/cpih'] = {
      latest: { month: '2026-13', index: 144.4 },
      series: [
        { month: '2026-01', index: 0 },
        { month: '2026-02', index: Number.NaN },
        { month: 'Feb 2026', index: 140 },
        { month: '2026-03', index: '140' },
        null,
        { month: '2026-04', index: 141.2 }
      ]
    };
    await expect(getCpihSeries()).resolves.toEqual({
      series: [{ month: '2026-04', index: 141.2 }],
      latest: null
    });
  });

  it('gives an empty series with no doc or no series', async () => {
    await expect(getCpihSeries()).resolves.toEqual({ series: [], latest: null });
    clearCpihSeriesCache();
    docs['uk_economic_indicators/cpih'] = { latest: { month: '2026-11', index: 144.4 } };
    await expect(getCpihSeries()).resolves.toEqual({
      series: [],
      latest: { month: '2026-11', index: 144.4 }
    });
  });

  it('caches for the economics TTL and throws a failure without caching it', async () => {
    vi.useFakeTimers();
    docs['uk_economic_indicators/cpih'] = { series: [{ month: '2026-04', index: 141.2 }] };
    await getCpihSeries();
    docs['uk_economic_indicators/cpih'] = { series: [] };
    await expect(getCpihSeries()).resolves.toMatchObject({ series: [{ month: '2026-04' }] });
    vi.advanceTimersByTime(ECONOMICS_CACHE_TTL_MS + 1);
    failWith = new Error('unavailable');
    await expect(getCpihSeries()).rejects.toThrow('unavailable');
    failWith = null;
    await expect(getCpihSeries()).resolves.toEqual({ series: [], latest: null });
  });
});
