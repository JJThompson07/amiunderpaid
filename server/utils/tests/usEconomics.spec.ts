import { beforeEach, describe, expect, it, vi } from 'vitest';

// A fake Firestore of collection → docs, answering equality queries and whole-collection reads.
// Each read hands out clones, so a caller changing what it got can't change what's stored.
const store = new Map<string, Record<string, unknown>[]>();
let reads = 0;
let failReads = false;
const snapshot = (docs: Record<string, unknown>[]): unknown => ({
  docs: docs.map((data) => ({ data: () => structuredClone(data) }))
});
vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string): unknown => {
      const read = async (filter?: [string, unknown]): Promise<unknown> => {
        reads++;
        if (failReads) {
          throw new Error('firestore down');
        }
        const docs = store.get(name) ?? [];
        return snapshot(filter ? docs.filter((doc) => doc[filter[0]] === filter[1]) : docs);
      };
      return {
        get: () => read(),
        where: (field: string, op: string, value: unknown): { get: () => Promise<unknown> } => {
          expect(op).toBe('==');
          return { get: () => read([field, value]) };
        }
      };
    }
  })
}));

const {
  clearUsEconomicsCache,
  getAllUsStateRents,
  getUsDivisionCpiSeries,
  getUsGeoEconomics,
  getUsStateRent,
  US_ECONOMICS_CACHE_MAX_ENTRIES,
  US_ECONOMICS_CACHE_TTL_MS,
  usEconomicsCacheSize
} = await import('../usEconomics');

const housing = (
  stateCode: string,
  year: number,
  rent: unknown,
  value: unknown
): Record<string, unknown> => ({
  stateCode,
  year,
  medianGrossRent: rent,
  medianHomeValue: value
});

const cpiDoc = (divisionId: string, year: number, months: unknown[]): Record<string, unknown> => ({
  divisionId,
  year,
  months
});

const month = (m: string, index: number): { month: string; index: number } => ({ month: m, index });

describe('US geo-economics read models', () => {
  beforeEach(() => {
    store.clear();
    reads = 0;
    failReads = false;
    clearUsEconomicsCache();
    vi.useRealTimers();
  });

  describe('getUsDivisionCpiSeries', () => {
    it('resolves California to the Pacific division with its months in order (spec scenario)', async () => {
      store.set('us_cpi_divisions', [
        cpiDoc('CUUR0490SA0', 2018, [month('2018-01', 100.5)]),
        cpiDoc('CUUR0490SA0', 2017, [month('2017-12', 100)]),
        cpiDoc('CUUR0110SA0', 2018, [month('2018-01', 99)])
      ]);
      await expect(getUsDivisionCpiSeries('US-CA')).resolves.toEqual({
        divisionId: 'CUUR0490SA0',
        divisionName: 'Pacific',
        seriesId: 'CUUR0490SA0',
        states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA'],
        series: [month('2017-12', 100), month('2018-01', 100.5)],
        latest: month('2018-01', 100.5)
      });
    });

    it('leaves out malformed months and gives an empty series when nothing is stored', async () => {
      store.set('us_cpi_divisions', [
        cpiDoc('CUUR0350SA0', 2026, [
          month('2026-01', 320),
          month('2026-13', 321),
          { month: '2026-02', index: -1 },
          { month: '2026-03', index: 'x' },
          null
        ]),
        { divisionId: 'CUUR0350SA0', year: 2025, months: 'broken' }
      ]);
      expect((await getUsDivisionCpiSeries('US-DC'))?.series).toEqual([month('2026-01', 320)]);
      expect(await getUsDivisionCpiSeries('US-TX')).toMatchObject({ series: [], latest: null });
    });

    it('is null for anything but a state code', async () => {
      expect(await getUsDivisionCpiSeries('US-PR')).toBeNull();
      expect(await getUsDivisionCpiSeries('E12000007')).toBeNull();
      expect(reads).toBe(0);
    });
  });

  describe('getUsStateRent (us-job-comparisons)', () => {
    it("reads only the state's housing docs, shares their cache, and is null otherwise", async () => {
      store.set('us_state_housing', [
        housing('US-CA', 2024, 2050, 725000),
        housing('US-CA', 2025, 2160, null)
      ]);
      await expect(getUsStateRent('US-CA')).resolves.toEqual({ year: 2025, average: 2160 });
      expect(reads).toBe(1);
      await getUsGeoEconomics('US-CA'); // the housing read is cached; only the CPI is read
      expect(reads).toBe(2);
      expect(await getUsStateRent('US-TX')).toBeNull();
      expect(await getUsStateRent('US-PR')).toBeNull();
      expect(reads).toBe(3);
    });
  });

  describe('getUsGeoEconomics', () => {
    it('returns the newest year of each figure and the division CPI with its yearly change', async () => {
      store.set('us_state_housing', [
        housing('US-CA', 2024, 2050, 725000),
        housing('US-CA', 2025, 2160, null),
        housing('US-NY', 2025, 1700, 450000)
      ]);
      store.set('us_cpi_divisions', [
        cpiDoc('CUUR0490SA0', 2025, [month('2025-11', 300)]),
        cpiDoc('CUUR0490SA0', 2026, [month('2026-11', 309)])
      ]);
      await expect(getUsGeoEconomics('US-CA')).resolves.toEqual({
        stateCode: 'US-CA',
        stateName: 'California',
        rent: { year: 2025, average: 2160 },
        // 2025's home value is damaged, so 2024's is the newest usable one
        homeValue: { year: 2024, average: 725000 },
        cpi: {
          divisionId: 'CUUR0490SA0',
          divisionName: 'Pacific',
          states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA'],
          month: '2026-11',
          index: 309,
          annualChangePct: 3
        },
        sources: expect.arrayContaining([expect.stringContaining('Census Bureau')])
      });
    });

    it('gives nulls before the first sync, and no yearly change without the month a year ago', async () => {
      expect(await getUsGeoEconomics('US-TX')).toMatchObject({
        rent: null,
        homeValue: null,
        cpi: null
      });
      clearUsEconomicsCache();
      store.set('us_cpi_divisions', [cpiDoc('CUUR0370SA0', 2026, [month('2026-11', 309)])]);
      expect((await getUsGeoEconomics('US-TX'))?.cpi?.annualChangePct).toBeNull();
      store.set('us_state_housing', [{ stateCode: 'US-TX', year: '2025', medianGrossRent: 1400 }]);
      clearUsEconomicsCache();
      expect((await getUsGeoEconomics('US-TX'))?.rent).toBeNull();
    });

    it('is null for anything but a state code', async () => {
      expect(await getUsGeoEconomics('US-GU')).toBeNull();
      expect(reads).toBe(0);
    });

    it('caches each read for six hours, and never caches a failure', async () => {
      vi.useFakeTimers();
      store.set('us_state_housing', [housing('US-WA', 2025, 1900, 600000)]);
      await getUsGeoEconomics('US-WA');
      expect(reads).toBe(2);
      await getUsGeoEconomics('US-WA');
      await getUsDivisionCpiSeries('US-OR'); // same division, already cached
      expect(reads).toBe(2);

      vi.advanceTimersByTime(US_ECONOMICS_CACHE_TTL_MS + 1);
      await getUsGeoEconomics('US-WA');
      expect(reads).toBe(4);

      clearUsEconomicsCache();
      failReads = true;
      await expect(getUsGeoEconomics('US-WA')).rejects.toThrow('firestore down');
      failReads = false;
      await getUsGeoEconomics('US-WA');
      expect(reads).toBe(8); // both failed reads, then both again
    });

    it('keeps the cache bounded, dropping the oldest entry first', async () => {
      const { US_STATES } = await import('../../../shared/utils/usStates');
      for (const state of US_STATES) {
        await getUsGeoEconomics(state.code);
      }
      await getAllUsStateRents();
      expect(usEconomicsCacheSize()).toBe(51 + 9 + 1);
      expect(usEconomicsCacheSize()).toBeLessThanOrEqual(US_ECONOMICS_CACHE_MAX_ENTRIES);
    });
  });

  describe('getAllUsStateRents', () => {
    it('gives each state its newest usable rent in one read, leaving out anything else', async () => {
      store.set('us_state_housing', [
        housing('US-CA', 2024, 2050, 1),
        housing('US-CA', 2025, 2160, 1),
        housing('US-AL', 2025, 0, 1),
        housing('US-PR', 2025, 900, 1),
        { year: 2025, medianGrossRent: 1000 }
      ]);
      const rents = await getAllUsStateRents();
      expect([...rents]).toEqual([['US-CA', { year: 2025, average: 2160 }]]);
      await getAllUsStateRents();
      expect(reads).toBe(1);
    });
  });
});
