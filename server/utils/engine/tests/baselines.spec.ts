import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// An in-memory Firestore that applies the engine's equality filters for real, so the tests
// check which records a query actually selects (e.g. that UK regional reads `searchTitle: 'all'`)
type Row = Record<string, unknown> & { collection: string };
let rows: Row[] = [];
let failWith: unknown = null;
const getCalls = vi.fn();

const query = (collectionName: string, filters: [string, unknown][] = []): unknown => ({
  where: (field: string, _op: string, value: unknown): unknown =>
    query(collectionName, [...filters, [field, value]]),
  get: async (): Promise<{ docs: { data: () => Record<string, unknown> }[] }> => {
    getCalls(collectionName, filters);
    if (failWith) {
      throw failWith;
    }
    const docs = rows
      .filter((row) => row.collection === collectionName)
      .filter((row) => filters.every(([field, value]) => row[field] === value))
      .map((row) => {
        const data: Record<string, unknown> = { ...row };
        delete data.collection;
        return { data: (): Record<string, unknown> => data };
      });
    return { docs };
  }
});
vi.mock('../../firebase', () => ({
  useAdminFirestore: (): unknown => ({ collection: (name: string) => query(name) })
}));

const {
  BASELINE_CACHE_MAX_ENTRIES,
  BASELINE_CACHE_TTL_MS,
  baselineCacheSize,
  clearBaselineCache,
  getMacroBaselines,
  getMicroBaselines
} = await import('../baselines');

const benchmark = (overrides: Partial<Row>): Row => ({
  collection: 'salary_benchmarks',
  country: 'UK',
  year: 2026,
  salary: 40000,
  ...overrides
});

const ukNational = (year: number, salary: number): Row =>
  benchmark({
    title: 'All Employees',
    searchTitle: 'all employees',
    searchLocation: 'united kingdom',
    year,
    salary,
    avg_salary: salary + 5000,
    salary_10_pt: 20000,
    salary_25_pt: 28000,
    salary_75_pt: 55000,
    salary_90_pt: 75000
  });

const ukRegionalAll = (location: string, year: number, salary: number): Row =>
  benchmark({
    collection: 'regional_salary_benchmarks',
    title: 'All',
    searchTitle: 'all',
    searchLocation: location,
    id_code: 'E12000007',
    year,
    salary
  });

describe('engine baselines', () => {
  beforeEach(() => {
    rows = [];
    failWith = null;
    clearBaselineCache();
    getCalls.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('getMacroBaselines', () => {
    it('reads the UK national all-employees record, newest year first', async () => {
      rows = [ukNational(2025, 39039), ukNational(2026, 40911)];

      await expect(getMacroBaselines('UK')).resolves.toEqual({
        macroNational: {
          mean: 45911,
          p10: 20000,
          p25: 28000,
          p50: 40911,
          p75: 55000,
          p90: 75000
        },
        macroRegional: null,
        dataYear: 2026
      });
      // no location, no regional query
      expect(getCalls).toHaveBeenCalledTimes(1);
    });

    it('reads the UK regional all-roles record titled "All" (the regional modifier fix)', async () => {
      rows = [
        ukNational(2026, 40911),
        ukRegionalAll('london', 2025, 49692),
        ukRegionalAll('london', 2026, 53132),
        // the old lookup's title: must not be what selects London
        { ...ukRegionalAll('london', 2026, 1), searchTitle: 'all employees' },
        ukRegionalAll('manchester', 2026, 42553)
      ];

      const result = await getMacroBaselines('UK', ' London ');

      expect(result.macroRegional?.p50).toBe(53132);
      expect(result.macroRegional!.p50 / result.macroNational!.p50).toBeCloseTo(1.2987, 4);
    });

    it('pins the regional record to the national year', async () => {
      rows = [ukNational(2025, 39039), ukRegionalAll('london', 2026, 53132)];
      const result = await getMacroBaselines('UK', 'london');
      expect(result.dataYear).toBe(2025);
      expect(result.macroRegional).toBeNull();
    });

    it('returns a null regional figure for a location with no record', async () => {
      rows = [ukNational(2026, 40911)];
      await expect(getMacroBaselines('UK', 'atlantis')).resolves.toMatchObject({
        macroRegional: null
      });
    });

    it('uses SOC 00-0000 for the USA', async () => {
      rows = [
        benchmark({ country: 'USA', id_code: '00-0000', year: 2026, salary: 50980 }),
        benchmark({
          collection: 'regional_salary_benchmarks',
          country: 'USA',
          id_code: '00-0000',
          searchLocation: 'california',
          year: 2026,
          salary: 60000
        })
      ];
      const result = await getMacroBaselines('USA', 'California');
      expect(result.macroNational?.p50).toBe(50980);
      expect(result.macroRegional?.p50).toBe(60000);
    });

    it('maps missing percentiles to null and a missing mean to the median', async () => {
      rows = [benchmark({ searchTitle: 'all employees', searchLocation: 'united kingdom' })];
      await expect(getMacroBaselines('UK')).resolves.toMatchObject({
        macroNational: { mean: 40000, p10: null, p25: null, p50: 40000, p75: null, p90: null }
      });
    });

    it('maps a record with no salary to zeros', async () => {
      rows = [
        benchmark({ searchTitle: 'all employees', searchLocation: 'united kingdom', salary: 0 })
      ];
      await expect(getMacroBaselines('UK')).resolves.toMatchObject({
        macroNational: { mean: 0, p50: 0 }
      });
    });

    it('returns nulls (not a hard-coded median) when Firestore fails', async () => {
      failWith = new Error('firestore down');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

      await expect(getMacroBaselines('UK', 'london')).resolves.toEqual({
        macroNational: null,
        macroRegional: null,
        dataYear: null
      });
      expect(warn).toHaveBeenCalledWith('[engine] macro baseline read failed:', 'firestore down');
      // a failure isn't cached
      expect(baselineCacheSize()).toBe(0);
      warn.mockRestore();
    });

    it('logs a non-Error failure generically', async () => {
      failWith = 'boom';
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await getMacroBaselines('UK');
      expect(warn).toHaveBeenCalledWith('[engine] macro baseline read failed:', 'unknown error');
      warn.mockRestore();
    });

    it('returns null national data when there is no record', async () => {
      await expect(getMacroBaselines('UK')).resolves.toEqual({
        macroNational: null,
        macroRegional: null,
        dataYear: null
      });
    });
  });

  describe('getMicroBaselines', () => {
    const socRecord = (year: number, salary: number): Row =>
      benchmark({
        id_code: '2134',
        title: 'Programmers and software development professionals',
        searchLocation: 'united kingdom',
        year,
        salary
      });

    it('reads the occupation national record by code, newest year', async () => {
      rows = [socRecord(2025, 57000), socRecord(2026, 59863)];

      await expect(getMicroBaselines('UK', ' 2134 ')).resolves.toEqual({
        microNational: { mean: 59863, p10: null, p25: null, p50: 59863, p75: null, p90: null },
        microRegional: null,
        officialTitle: 'Programmers and software development professionals',
        dataYear: 2026
      });
    });

    it('returns a regional record for the same year only', async () => {
      rows = [
        socRecord(2025, 57000),
        socRecord(2026, 59863),
        benchmark({
          collection: 'regional_salary_benchmarks',
          id_code: '2134',
          searchLocation: 'london',
          year: 2025,
          salary: 70000
        }),
        benchmark({
          collection: 'regional_salary_benchmarks',
          id_code: '2134',
          searchLocation: 'london',
          year: 2026,
          salary: 72000
        })
      ];
      const result = await getMicroBaselines('UK', '2134', 'London');
      expect(result.dataYear).toBe(2026);
      expect(result.microRegional?.p50).toBe(72000);
    });

    it('has no UK regional record until per-occupation regional data is ingested', async () => {
      rows = [socRecord(2026, 59863), ukRegionalAll('london', 2026, 53132)];
      await expect(getMicroBaselines('UK', '2134', 'london')).resolves.toMatchObject({
        microRegional: null
      });
    });

    it('returns nulls for an unknown code', async () => {
      await expect(getMicroBaselines('UK', '9999')).resolves.toEqual({
        microNational: null,
        microRegional: null,
        officialTitle: null,
        dataYear: null
      });
    });

    it('returns nulls when Firestore fails', async () => {
      failWith = new Error('firestore down');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await expect(getMicroBaselines('UK', '2134', 'london')).resolves.toMatchObject({
        microNational: null,
        microRegional: null
      });
      expect(warn).toHaveBeenCalledWith('[engine] micro baseline read failed:', 'firestore down');
      warn.mockRestore();
    });
  });

  describe('cache', () => {
    it('serves a repeat request from memory', async () => {
      rows = [ukNational(2026, 40911)];
      await getMacroBaselines('UK', 'london');
      await getMacroBaselines('UK', 'London');
      // national + regional reads, once
      expect(getCalls).toHaveBeenCalledTimes(2);
    });

    it('keys entries by code and location', async () => {
      rows = [ukNational(2026, 40911)];
      await getMicroBaselines('UK', '2134', 'london');
      await getMicroBaselines('UK', '2134', 'leeds');
      await getMicroBaselines('UK', '2135', 'london');
      expect(baselineCacheSize()).toBe(3);
    });

    it('reloads after the TTL', async () => {
      vi.useFakeTimers();
      rows = [ukNational(2026, 40911)];
      await getMacroBaselines('UK');

      vi.advanceTimersByTime(BASELINE_CACHE_TTL_MS - 1);
      await getMacroBaselines('UK');
      expect(getCalls).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(1);
      rows = [ukNational(2027, 42000)];
      await expect(getMacroBaselines('UK')).resolves.toMatchObject({ dataYear: 2027 });
      expect(getCalls).toHaveBeenCalledTimes(2);
    });

    it('sweeps expired entries on write', async () => {
      vi.useFakeTimers();
      await getMicroBaselines('UK', '1');
      await getMicroBaselines('UK', '2');
      vi.advanceTimersByTime(BASELINE_CACHE_TTL_MS);
      await getMicroBaselines('UK', '3');
      expect(baselineCacheSize()).toBe(1);
    });

    it('never holds more than the maximum entry count, evicting the oldest first', async () => {
      for (let i = 0; i < BASELINE_CACHE_MAX_ENTRIES + 25; i++) {
        await getMicroBaselines('UK', String(i));
      }
      expect(baselineCacheSize()).toBe(BASELINE_CACHE_MAX_ENTRIES);

      // the newest entry is still cached, the oldest was evicted
      getCalls.mockClear();
      await getMicroBaselines('UK', String(BASELINE_CACHE_MAX_ENTRIES + 24));
      expect(getCalls).not.toHaveBeenCalled();
      await getMicroBaselines('UK', '0');
      expect(getCalls).toHaveBeenCalled();
    });
  });
});
