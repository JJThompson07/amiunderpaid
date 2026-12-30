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
  baselineResultCount,
  clearBaselineCache,
  getAllRolesByArea,
  getMacroBaselines,
  getMicroBaselines,
  getRegionalOccupationPay,
  getUsOccupationPayByState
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

    it.each([
      ['a postcode', 'CB1 1AA'],
      ['an outcode', 'cb1'],
      ['the region as people write it', 'East of England']
    ])('falls back to the GB region for %s with no record of its own', async (_label, input) => {
      rows = [
        ukNational(2026, 40911),
        { ...ukRegionalAll('east', 2026, 41500), id_code: 'E12000006' }
      ];

      const result = await getMacroBaselines('UK', input);

      expect(result.macroRegional?.p50).toBe(41500);
    });

    it.each(['BT1 1AA', 'bt1'])(
      'falls back to Northern Ireland, which is no GB region, for %s',
      async (input) => {
        rows = [
          ukNational(2026, 40911),
          { ...ukRegionalAll('northern ireland', 2026, 36000), id_code: 'N92000002' }
        ];

        const result = await getMacroBaselines('UK', input);

        expect(result.macroRegional?.p50).toBe(36000);
      }
    );

    it("prefers a record under the location's own name over its region", async () => {
      rows = [
        ukNational(2026, 40911),
        ukRegionalAll('manchester', 2026, 42553),
        ukRegionalAll('north west', 2026, 38000)
      ];

      const result = await getMacroBaselines('UK', 'Manchester');

      expect(result.macroRegional?.p50).toBe(42553);
      expect(getCalls).toHaveBeenCalledTimes(2);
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
        regionalBasis: 'national',
        officialTitle: 'Programmers and software development professionals',
        dataYear: 2026
      });
    });

    it('returns a USA regional record for the same year only', async () => {
      const usa = (collection: string, year: number, salary: number): Row =>
        benchmark({
          collection,
          country: 'USA',
          id_code: '15-1252',
          searchLocation: collection === 'salary_benchmarks' ? 'united states' : 'california',
          year,
          salary
        });
      rows = [
        usa('salary_benchmarks', 2025, 120000),
        usa('salary_benchmarks', 2026, 130000),
        usa('regional_salary_benchmarks', 2025, 150000),
        usa('regional_salary_benchmarks', 2026, 160000)
      ];
      const result = await getMicroBaselines('USA', '15-1252', 'California');
      expect(result.dataYear).toBe(2026);
      expect(result.microRegional?.p50).toBe(160000);
      expect(result).not.toHaveProperty('regionalBasis');
    });

    describe('UK regional cascade (ASHE Table 15)', () => {
      // national SOC 2134 with a full distribution: median 60,000, mean 66,000
      const national = (overrides: Partial<Row> = {}): Row =>
        benchmark({
          id_code: '2134',
          title: 'Programmers and software development professionals',
          searchLocation: 'united kingdom',
          salary: 60000,
          avg_salary: 66000,
          salary_10_pt: 30000,
          salary_25_pt: 45000,
          salary_75_pt: 78000,
          salary_90_pt: 96000,
          ...overrides
        });
      const t15 = (overrides: Partial<Row>): Row =>
        benchmark({
          collection: 'uk_regional_occupation_benchmarks',
          id_code: '2134',
          geo_code: 'E12000007',
          soc_level: 4,
          ...overrides
        });
      // parent group 213 nationally (median 50,000) and in London (median 62,500)
      const parentNational = national({ id_code: '213', salary: 50000, avg_salary: 55000 });
      const parentLondon = t15({ id_code: '213', soc_level: 3, salary: 62500, avg_salary: 70000 });

      it('1. uses a published regional median, with the national spread moved to it', async () => {
        rows = [national(), t15({ salary: 78000, avg_salary: 90000 })];

        await expect(getMicroBaselines('UK', '2134', 'London')).resolves.toMatchObject({
          microRegional: {
            mean: 90000,
            p10: 39000,
            p25: 58500,
            p50: 78000,
            p75: 101400,
            p90: 124800
          },
          regionalBasis: 'regional'
        });
      });

      it('gives a town saved before 9a the same figures as its region (openspec money-and-place)', async () => {
        rows = [national(), t15({ geo_code: 'E12000008', salary: 64000, avg_salary: 70000 })];
        const fromTown = await getMicroBaselines('UK', '2134', 'Reading');
        clearBaselineCache();
        const fromRegion = await getMicroBaselines('UK', '2134', 'South East');
        expect(fromTown).toEqual(fromRegion);
        expect(fromRegion).toMatchObject({
          microRegional: { p50: 64000 },
          regionalBasis: 'regional'
        });
      });

      it('1. keeps published regional percentiles as they are', async () => {
        rows = [
          national(),
          t15({ salary: 78000, avg_salary: 90000, salary_25_pt: 60000, salary_75_pt: 95000 })
        ];

        await expect(getMicroBaselines('UK', '2134', 'London')).resolves.toMatchObject({
          microRegional: { mean: 90000, p10: null, p25: 60000, p50: 78000, p75: 95000, p90: null },
          regionalBasis: 'regional'
        });
      });

      it('1. keeps a lone regional median when the national record has no median to scale', async () => {
        rows = [national({ salary: 0 }), t15({ salary: 78000 })];

        await expect(getMicroBaselines('UK', '2134', 'London')).resolves.toMatchObject({
          microRegional: { p50: 78000, p25: null },
          regionalBasis: 'regional'
        });
      });

      it('2. estimates the median from a mean-only row with the national median/mean ratio', async () => {
        // the spec scenario's shape: North East, mean only
        rows = [national(), t15({ geo_code: 'E12000001', salary: undefined, avg_salary: 55000 })];

        const result = await getMicroBaselines('UK', '2134', 'Newcastle upon Tyne');

        // 55,000 × 60,000 / 66,000
        expect(result.microRegional).toMatchObject({ mean: 55000, p50: 50000, p25: 37500 });
        expect(result.regionalBasis).toBe('regional-estimated');
      });

      it('3. falls back to the parent group, scaled by the national 4-digit/3-digit ratio', async () => {
        rows = [national(), parentNational, parentLondon];

        const result = await getMicroBaselines('UK', '2134', 'Camden');

        // 62,500 × 60,000 / 50,000; no regional mean, so the national mean is scaled too
        expect(result.microRegional).toMatchObject({ mean: 82500, p50: 75000, p90: 120000 });
        expect(result.regionalBasis).toBe('regional-parent');
      });

      it('3. needs the national parent record', async () => {
        rows = [national(), parentLondon];
        await expect(getMicroBaselines('UK', '2134', 'London')).resolves.toMatchObject({
          microRegional: null,
          regionalBasis: 'national'
        });
      });

      it('4. reports national when Table 15 has nothing for the region', async () => {
        rows = [national(), t15({ geo_code: 'E12000002', salary: 50000 })];
        await expect(getMicroBaselines('UK', '2134', 'London')).resolves.toMatchObject({
          microNational: { p50: 60000 },
          microRegional: null,
          regionalBasis: 'national'
        });
      });

      it('falls through a step whose record is from another year instead of mixing years', async () => {
        rows = [
          national(),
          t15({ year: 2025, salary: 78000 }),
          { ...parentNational },
          { ...parentLondon, year: 2026 }
        ];

        const result = await getMicroBaselines('UK', '2134', 'London');

        expect(result.dataYear).toBe(2026);
        expect(result.regionalBasis).toBe('regional-parent');
      });

      it('resolves a postcode to its region', async () => {
        rows = [national(), t15({ geo_code: 'E12000002', salary: 52000 })];
        await expect(getMicroBaselines('UK', '2134', 'M1 1AE')).resolves.toMatchObject({
          microRegional: { p50: 52000 },
          regionalBasis: 'regional'
        });
      });

      it('has no regional figure for Northern Ireland, and reads no regional records', async () => {
        rows = [national(), t15({ geo_code: 'N92000002', salary: 50000 })];

        await expect(getMicroBaselines('UK', '2134', 'Belfast')).resolves.toMatchObject({
          microNational: { p50: 60000 },
          microRegional: null,
          regionalBasis: 'national'
        });
        expect(getCalls).toHaveBeenCalledTimes(1);
      });

      it.each([['Atlantis'], ['United Kingdom'], [null]])(
        'has no regional figure for %s',
        async (location) => {
          rows = [national(), t15({ salary: 78000 })];
          await expect(getMicroBaselines('UK', '2134', location)).resolves.toMatchObject({
            microRegional: null,
            regionalBasis: 'national'
          });
          expect(getCalls).toHaveBeenCalledTimes(1);
        }
      );

      it('has no parent step for a 3-digit code', async () => {
        rows = [
          national({ id_code: '213', salary: 50000, avg_salary: 55000 }),
          t15({ id_code: '213', soc_level: 3, salary: undefined, avg_salary: 66000 })
        ];

        const result = await getMicroBaselines('UK', '213', 'London');

        expect(result.microRegional?.p50).toBe(60000);
        expect(result.regionalBasis).toBe('regional-estimated');
        // national + regional only
        expect(getCalls).toHaveBeenCalledTimes(2);
      });

      it('has no regional figure without a national record', async () => {
        rows = [t15({ salary: 78000 })];
        await expect(getMicroBaselines('UK', '2134', 'London')).resolves.toEqual({
          microNational: null,
          microRegional: null,
          regionalBasis: 'national',
          officialTitle: null,
          dataYear: null
        });
      });

      it('shares one cache entry across places in the same region', async () => {
        rows = [national()];
        await getMicroBaselines('UK', '2134', 'Manchester');
        await getMicroBaselines('UK', '2134', 'Liverpool');
        expect(baselineResultCount()).toBe(1);
      });

      describe('getRegionalOccupationPay (by region GSS)', () => {
        it('runs the cascade for a region code', async () => {
          rows = [national(), t15({ geo_code: 'E12000002', salary: 52000 })];
          await expect(getRegionalOccupationPay('2134', 'E12000002')).resolves.toMatchObject({
            microRegional: { p50: 52000 },
            regionalBasis: 'regional',
            officialTitle: 'Programmers and software development professionals',
            dataYear: 2026
          });
        });

        it('shares its cache entry with a location in the same region', async () => {
          rows = [national()];
          await getRegionalOccupationPay(' 2134 ', 'E12000007');
          await getMicroBaselines('UK', '2134', 'London');
          expect(baselineResultCount()).toBe(1);
        });

        it.each([['N92000002'], ['E06000001'], [null]])(
          'reads no regional records for %s, which Table 15 does not publish',
          async (region) => {
            rows = [national(), t15({ geo_code: 'N92000002', salary: 50000 })];
            await expect(getRegionalOccupationPay('2134', region)).resolves.toMatchObject({
              microRegional: null,
              regionalBasis: 'national'
            });
            expect(getCalls).toHaveBeenCalledTimes(1);
          }
        );

        it('pins every record to a requested earlier year, cached apart from the newest', async () => {
          rows = [
            national(),
            national({ year: 2025, salary: 57000 }),
            t15({ salary: 70000 }),
            t15({ year: 2025, salary: 66000 })
          ];
          await expect(getRegionalOccupationPay('2134', 'E12000007', 2025)).resolves.toMatchObject({
            microNational: { p50: 57000 },
            microRegional: { p50: 66000 },
            regionalBasis: 'regional',
            dataYear: 2025
          });
          await expect(getRegionalOccupationPay('2134', 'E12000007')).resolves.toMatchObject({
            microRegional: { p50: 70000 },
            dataYear: 2026
          });
          expect(baselineResultCount()).toBe(2);
        });

        it('has no figures for a year with no records', async () => {
          rows = [national()];
          await expect(getRegionalOccupationPay('2134', 'E12000007', 2024)).resolves.toMatchObject({
            microNational: null,
            dataYear: null
          });
        });

        it('reads a parent group once for all its jobs priced together (paths-unlock)', async () => {
          rows = [
            national(),
            national({ id_code: '2135' }),
            national({ id_code: '213', salary: 50000 }),
            t15({ id_code: '213', salary: 55000 })
          ];
          await Promise.all([
            getRegionalOccupationPay('2134', 'E12000007'),
            getRegionalOccupationPay('2135', 'E12000007'),
            getRegionalOccupationPay('2134', 'E12000002')
          ]);
          const reads = (id: string): number =>
            getCalls.mock.calls.filter(([, filters]) =>
              (filters as [string, unknown][]).some(
                ([field, value]) => field === 'id_code' && value === id
              )
            ).length;
          // the parent's national records once, and its London records once for both jobs
          expect(reads('213')).toBe(3);
          // each job's national records once, whatever the region
          expect(reads('2134')).toBe(3);
          // 2134: national, London, North West; 2135: national, London; 213: national, London, North West
          expect(getCalls).toHaveBeenCalledTimes(8);
          getCalls.mockClear();
          await getRegionalOccupationPay('2136', 'E12000007');
          // a new sibling reads only its own records
          expect(reads('213')).toBe(0);
        });

        it('keeps no failed shared read, so the next request tries again', async () => {
          failWith = new Error('unavailable');
          await expect(getRegionalOccupationPay('2134', 'E12000007')).rejects.toThrow();
          failWith = null;
          rows = [national()];
          await expect(getRegionalOccupationPay('2134', 'E12000007')).resolves.toMatchObject({
            microNational: { p50: expect.any(Number) }
          });
        });

        it('throws on a Firestore failure instead of reporting no data', async () => {
          failWith = new Error('unavailable');
          await expect(getRegionalOccupationPay('2134', 'E12000007')).rejects.toThrow(
            'unavailable'
          );
        });
      });
    });

    it('returns nulls for an unknown code', async () => {
      await expect(getMicroBaselines('UK', '9999')).resolves.toEqual({
        microNational: null,
        microRegional: null,
        regionalBasis: 'national',
        officialTitle: null,
        dataYear: null
      });
    });

    it('returns nulls when Firestore fails', async () => {
      failWith = new Error('firestore down');
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      await expect(getMicroBaselines('UK', '2134', 'london')).resolves.toMatchObject({
        microNational: null,
        microRegional: null,
        regionalBasis: 'national'
      });
      await expect(getMicroBaselines('USA', '15-1252')).resolves.not.toHaveProperty(
        'regionalBasis'
      );
      expect(warn).toHaveBeenCalledWith('[engine] micro baseline read failed:', 'firestore down');
      warn.mockRestore();
    });
  });

  describe('getUsOccupationPayByState (openspec us-take-home-living)', () => {
    const usa = (collection: string, location: string, year: number, salary: number): Row =>
      benchmark({
        collection,
        country: 'USA',
        id_code: '15-1252',
        searchLocation: location,
        year,
        salary
      });
    const national = (year: number): Row => usa('salary_benchmarks', 'united states', year, 130000);
    const state = (location: string, year: number, salary: number): Row =>
      usa('regional_salary_benchmarks', location, year, salary);

    it("gives each state its figure for the national figure's year, in two queries", async () => {
      rows = [
        national(2025),
        national(2026),
        state('california', 2025, 150000),
        state('california', 2026, 160000),
        state('district of columbia', 2026, 155000),
        // only an older year: no figure rather than a mix of years
        state('wyoming', 2025, 90000),
        state('texas', 2026, 0),
        state('puerto rico', 2026, 60000),
        benchmark({
          collection: 'regional_salary_benchmarks',
          country: 'UK',
          id_code: '15-1252',
          searchLocation: 'london',
          salary: 1
        })
      ];
      const pay = await getUsOccupationPayByState(' 15-1252 ');
      expect([...pay].sort()).toEqual([
        ['US-CA', 160000],
        ['US-DC', 155000]
      ]);
      expect(getCalls).toHaveBeenCalledTimes(2);
      expect(
        getCalls.mock.calls.every(([, filters]) =>
          filters.some(([f, v]: [string, unknown]) => f === 'country' && v === 'USA')
        )
      ).toBe(true);

      await getUsOccupationPayByState('15-1252');
      expect(getCalls).toHaveBeenCalledTimes(2);
    });

    it("uses each state's newest year without a national figure", async () => {
      rows = [state('ohio', 2025, 100000), state('ohio', 2026, 105000)];
      expect((await getUsOccupationPayByState('15-1252')).get('US-OH')).toBe(105000);
    });

    it('throws on a read failure, caching nothing', async () => {
      failWith = new Error('firestore down');
      await expect(getUsOccupationPayByState('15-1252')).rejects.toThrow('firestore down');
      failWith = null;
      rows = [national(2026), state('ohio', 2026, 105000)];
      expect((await getUsOccupationPayByState('15-1252')).size).toBe(1);
    });
  });

  describe('getAllRolesByArea', () => {
    const area = (gss: string, year: number, salary?: number): Row => ({
      ...ukRegionalAll(gss.toLowerCase(), year, salary ?? 0),
      id_code: gss,
      salary
    });

    it('maps every all-roles area of the newest year by GSS code', async () => {
      rows = [
        area('E06000001', 2026, 31000),
        area('E12000007', 2026, 48000),
        area('E06000001', 2025, 29000),
        area('E07000008', 2025, 40000),
        // an occupation row in the same collection is not an all-roles row
        { ...area('E09000001', 2026, 90000), searchTitle: 'nurses' },
        benchmark({ collection: 'regional_salary_benchmarks', country: 'USA', id_code: '00-0000' })
      ];

      await expect(getAllRolesByArea()).resolves.toEqual({
        areas: { E06000001: 31000, E12000007: 48000 },
        dataYear: 2026
      });
    });

    it('skips rows with no median and is empty with no data', async () => {
      rows = [area('E06000002', 2026)];
      await expect(getAllRolesByArea()).resolves.toEqual({ areas: {}, dataYear: 2026 });
      clearBaselineCache();
      rows = [];
      await expect(getAllRolesByArea()).resolves.toEqual({ areas: {}, dataYear: null });
    });

    it('is cached, and throws on a Firestore failure', async () => {
      rows = [area('E06000001', 2026, 31000)];
      await getAllRolesByArea();
      await getAllRolesByArea();
      expect(getCalls).toHaveBeenCalledTimes(1);

      clearBaselineCache();
      failWith = new Error('unavailable');
      await expect(getAllRolesByArea()).rejects.toThrow('unavailable');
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
      expect(baselineResultCount()).toBe(3);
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
      expect(baselineResultCount()).toBe(1);
    });

    // 10,025 reads, each sweeping the cache for expired entries: under 1s alone, but past the
    // default 5s under coverage beside lint and the build (pnpm test:verify)
    it(
      'never holds more than the maximum entry count, evicting the oldest first',
      { timeout: 30_000 },
      async () => {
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
      }
    );
  });
});
