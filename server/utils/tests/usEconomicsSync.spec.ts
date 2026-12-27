import { beforeEach, describe, expect, it, vi } from 'vitest';
import { US_STATES } from '../../../shared/utils/usStates';

// Firestore writes recorded by path, cloned at write time so a later change can't alter them
const writes: { path: string; data: Record<string, unknown>; merge: boolean }[] = [];
let failCommit = false;
let failSet = false;
const doc = (collection: string, id: string): unknown => ({
  path: `${collection}/${id}`,
  set: async (data: Record<string, unknown>, options?: { merge?: boolean }): Promise<void> => {
    if (failSet) {
      throw new Error('firestore down');
    }
    writes.push({
      path: `${collection}/${id}`,
      data: structuredClone(data),
      merge: Boolean(options?.merge)
    });
  }
});
vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string) => ({ doc: (id: string) => doc(name, id) }),
    batch: (): unknown => {
      const pending: { path: string; data: Record<string, unknown> }[] = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>): void => {
          pending.push({ path: ref.path, data: structuredClone(data) });
        },
        commit: async (): Promise<void> => {
          if (failCommit) {
            throw new Error('commit failed');
          }
          writes.push(...pending.map((write) => ({ ...write, merge: false })));
        }
      };
    }
  })
}));

const config: { blsApiKey: string | undefined } = { blsApiKey: 'bls-key-123' };
vi.stubGlobal('useRuntimeConfig', () => config);
const $fetch = vi.fn();
vi.stubGlobal('$fetch', $fetch);
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const {
  ACS_FILE_URL,
  BLS_URL,
  buildHousingRecords,
  findLatestAcsYear,
  MIN_US_CPI_MONTHS,
  parseAcsTable,
  parseCpiResponse,
  syncUsCpi,
  syncUsHousing
} = await import('../usEconomicsSync');
const { US_DIVISIONS } = await import('../../../shared/utils/usDivisions');

const NOW = new Date('2026-12-20T05:00:00Z');

// The real layout (checked against the 2025 files, pre-flight 0.2): national and other
// geographies first, then `0400000US<fips>` per state, Puerto Rico (72) included
const acsFile = (
  table: 'B25064' | 'B25077',
  value: (fips: string, i: number) => string = (_fips, i) => String(1000 + i)
): string =>
  [
    `GEO_ID|${table}_E001|${table}_M001`,
    '0100000US|1557|4',
    ...US_STATES.map((state, i) => `0400000US${state.fips}|${value(state.fips, i)}|12`),
    '0400000US72|700|30',
    '0500000US06037|2000|20',
    ''
  ].join('\n');

const response = (status: number, text = ''): Response =>
  new Response(status === 200 ? text : null, { status });

/** `fetch` answering per (year, table); anything not listed is a 404. */
const serveAcs = (files: Record<string, Response | (() => Response)>): void => {
  fetchMock.mockImplementation(async (url: string) => {
    const match = Object.entries(files).find(([key]) => {
      const [year, table] = key.split(':');
      return url === ACS_FILE_URL(Number(year), table as 'B25064' | 'B25077');
    });
    if (!match) {
      return response(404);
    }
    return typeof match[1] === 'function' ? match[1]() : match[1];
  });
};

const blsSeries = (
  id: string,
  months = 13,
  extra: { year: string; period: string; value: string }[] = []
): { seriesID: string; data: { year: string; period: string; value: string }[] } => ({
  seriesID: id,
  data: [
    ...Array.from({ length: months }, (_, i) => {
      const total = 2025 * 12 + 10 + i; // Nov 2025 onward
      return {
        year: String(Math.floor(total / 12)),
        period: `M${String((total % 12) + 1).padStart(2, '0')}`,
        value: (320 + i).toFixed(3)
      };
    }),
    ...extra
  ]
});

const blsOk = (overrides: Record<string, ReturnType<typeof blsSeries> | null> = {}): unknown => ({
  status: 'REQUEST_SUCCEEDED',
  Results: {
    series: US_DIVISIONS.map((d) => (d.id in overrides ? overrides[d.id] : blsSeries(d.id))).filter(
      Boolean
    )
  }
});

describe('US economics sync', () => {
  beforeEach(() => {
    writes.length = 0;
    failCommit = false;
    failSet = false;
    config.blsApiKey = 'bls-key-123';
    vi.clearAllMocks();
  });

  describe('Census ACS housing', () => {
    it('reads each state row of a summary file by FIPS', () => {
      const byFips = parseAcsTable(`\uFEFF${acsFile('B25064')}`, 'B25064');
      expect(byFips.get('06')).toBe(1004);
      expect(byFips.get('72')).toBe(700);
      expect(byFips.has('')).toBe(false);
      expect(byFips.size).toBe(52);
    });

    it('refuses a file whose header is not the table it asked for', () => {
      expect(() => parseAcsTable(acsFile('B25077'), 'B25064')).toThrow(
        'Census B25064 file header not recognised.'
      );
      expect(() => parseAcsTable('', 'B25064')).toThrow('header not recognised');
    });

    it('joins rent and home value per state, leaving out Puerto Rico', () => {
      const records = buildHousingRecords(
        parseAcsTable(acsFile('B25064'), 'B25064'),
        parseAcsTable(
          acsFile('B25077', (_f, i) => String(300000 + i)),
          'B25077'
        ),
        2025
      );
      expect(records).toHaveLength(51);
      expect(records.find((r) => r.stateCode === 'US-CA')).toEqual({
        stateCode: 'US-CA',
        fips: '06',
        name: 'California',
        year: 2025,
        medianGrossRent: 1004,
        medianHomeValue: 300004
      });
      expect(records.some((r) => r.fips === '72')).toBe(false);
    });

    it('fails when any state lacks a positive figure, naming it', () => {
      const rents = parseAcsTable(
        acsFile('B25064', (fips, i) => (fips === '11' ? 'null' : String(1000 + i))),
        'B25064'
      );
      const values = parseAcsTable(
        acsFile('B25077', (fips, i) => (fips === '56' ? '-666666666' : String(300000 + i))),
        'B25077'
      );
      expect(() => buildHousingRecords(rents, values, 2025)).toThrow(
        'Census 2025 housing has figures for 49 states (need 51); missing US-DC, US-WY.'
      );
      const noValues = new Map([...values].filter(([fips]) => fips !== '01'));
      expect(() =>
        buildHousingRecords(parseAcsTable(acsFile('B25064'), 'B25064'), noValues, 2025)
      ).toThrow('missing US-AL');
    });

    it('uses last year when it is published', async () => {
      serveAcs({
        '2025:B25064': response(200, 'rent'),
        '2025:B25077': response(200, 'value')
      });
      await expect(findLatestAcsYear(NOW)).resolves.toEqual({
        year: 2025,
        rents: 'rent',
        homeValues: 'value'
      });
    });

    it('steps back a year only on a 404, at most three years', async () => {
      serveAcs({
        '2024:B25064': response(200, 'rent'),
        '2024:B25077': response(200, 'value')
      });
      await expect(findLatestAcsYear(NOW)).resolves.toMatchObject({ year: 2024 });

      serveAcs({ '2022:B25064': response(200, 'rent'), '2022:B25077': response(200, 'value') });
      await expect(findLatestAcsYear(NOW)).rejects.toThrow(
        'No Census ACS 1-year housing files published for 2023–2025.'
      );
    });

    it('fails closed on any other status, or a rent file with no home value file', async () => {
      serveAcs({ '2025:B25064': response(503) });
      await expect(findLatestAcsYear(NOW)).rejects.toThrow(
        'Census B25064 request for 2025 failed (HTTP 503).'
      );
      serveAcs({ '2025:B25064': response(200, 'rent'), '2025:B25077': response(429) });
      await expect(findLatestAcsYear(NOW)).rejects.toThrow(
        'B25077 request for 2025 failed (HTTP 429)'
      );
      serveAcs({ '2025:B25064': response(200, 'rent') });
      await expect(findLatestAcsYear(NOW)).rejects.toThrow(
        'Census 2025 has a rent file but no home value file.'
      );
    });

    it('defaults to the current date', async () => {
      serveAcs({});
      await expect(findLatestAcsYear()).rejects.toThrow('No Census ACS 1-year housing files');
    });

    it('writes 51 year-keyed docs and the metadata, then reports ok', async () => {
      serveAcs({
        '2025:B25064': () => response(200, acsFile('B25064')),
        '2025:B25077': () =>
          response(
            200,
            acsFile('B25077', (_f, i) => String(300000 + i))
          )
      });
      await expect(syncUsHousing(NOW)).resolves.toEqual({
        source: 'us-housing',
        status: 'ok',
        month: '2025',
        count: 51
      });
      const housing = writes.filter((w) => w.path.startsWith('us_state_housing/'));
      expect(housing).toHaveLength(51);
      expect(housing.find((w) => w.path === 'us_state_housing/us-dc-2025')?.data).toMatchObject({
        stateCode: 'US-DC',
        fips: '11',
        year: 2025,
        source: 'Census Bureau ACS 1-year 2025 (B25064, B25077)'
      });
      expect(writes.find((w) => w.path === 'us_economic_indicators/acs-housing')).toMatchObject({
        merge: false,
        data: { year: 2025, count: 51, lastError: null }
      });
    });

    it('writes no housing on a bad file and records the error on the metadata', async () => {
      serveAcs({
        '2025:B25064': () => response(200, 'GEO_ID|WRONG\n'),
        '2025:B25077': () => response(200, acsFile('B25077'))
      });
      await expect(syncUsHousing(NOW)).resolves.toEqual({
        source: 'us-housing',
        status: 'error',
        error: 'Census B25064 file header not recognised.'
      });
      expect(writes).toEqual([
        {
          path: 'us_economic_indicators/acs-housing',
          data: {
            lastError: 'Census B25064 file header not recognised.',
            lastErrorAt: expect.any(Date)
          },
          merge: true
        }
      ]);
    });

    it('reports a commit failure, and logs when even the error cannot be recorded', async () => {
      serveAcs({
        '2025:B25064': () => response(200, acsFile('B25064')),
        '2025:B25077': () => response(200, acsFile('B25077'))
      });
      failCommit = true;
      failSet = true;
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await expect(syncUsHousing(NOW)).resolves.toMatchObject({
        status: 'error',
        error: 'commit failed'
      });
      expect(error).toHaveBeenCalledWith(
        '[economics] could not record the acs-housing failure:',
        'firestore down'
      );
      error.mockRestore();
    });

    it('redacts a credential in a fetch error', async () => {
      fetchMock.mockRejectedValue('network down https://x.test/?key=s3cr3t');
      const result = await syncUsHousing(NOW);
      expect(result).toMatchObject({ status: 'error' });
      expect(JSON.stringify(result)).not.toContain('s3cr3t');
    });
  });

  describe('BLS division CPI', () => {
    it('skips a garbled figure rather than reading the number at its start', () => {
      const docs = parseCpiResponse(
        blsOk({
          CUUR0490SA0: blsSeries('CUUR0490SA0', 13, [
            { year: '2025', period: 'M09', value: '320.5abc' }
          ])
        }) as Parameters<typeof parseCpiResponse>[0]
      );
      const pacific2025 = docs.find((d) => d.divisionId === 'CUUR0490SA0' && d.year === 2025)!;
      expect(pacific2025.months.map((m) => m.month)).not.toContain('2025-09');
    });

    it('groups each division by year, leaving out missing months and the annual average', () => {
      const docs = parseCpiResponse(
        blsOk({
          CUUR0490SA0: blsSeries('CUUR0490SA0', 13, [
            { year: '2025', period: 'M10', value: '-' },
            { year: '2025', period: 'M13', value: '330.0' }
          ])
        }) as Parameters<typeof parseCpiResponse>[0]
      );
      expect(docs).toHaveLength(18); // 9 divisions × 2025, 2026
      const pacific2025 = docs.find((d) => d.divisionId === 'CUUR0490SA0' && d.year === 2025)!;
      expect(pacific2025).toEqual({
        divisionId: 'CUUR0490SA0',
        divisionName: 'Pacific',
        seriesId: 'CUUR0490SA0',
        states: ['US-AK', 'US-CA', 'US-HI', 'US-OR', 'US-WA'],
        year: 2025,
        months: [
          { month: '2025-11', index: 320 },
          { month: '2025-12', index: 321 }
        ]
      });
      const pacific2026 = docs.find((d) => d.divisionId === 'CUUR0490SA0' && d.year === 2026)!;
      expect(pacific2026.months.map((m) => m.month)).toEqual(
        Array.from({ length: 11 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`)
      );
    });

    it('fails on a failed request, a missing series or too few months', () => {
      expect(() =>
        parseCpiResponse({ status: 'REQUEST_NOT_PROCESSED', message: ['Daily limit'] })
      ).toThrow('BLS request failed: REQUEST_NOT_PROCESSED Daily limit');
      expect(() => parseCpiResponse({})).toThrow('BLS request failed: no status');
      expect(() =>
        parseCpiResponse(blsOk({ CUUR0230SA0: null }) as Parameters<typeof parseCpiResponse>[0])
      ).toThrow('BLS response is missing series CUUR0230SA0.');
      expect(() =>
        parseCpiResponse(
          blsOk({ CUUR0110SA0: blsSeries('CUUR0110SA0', MIN_US_CPI_MONTHS - 1) }) as Parameters<
            typeof parseCpiResponse
          >[0]
        )
      ).toThrow('BLS series CUUR0110SA0 has 11 usable months (need 12).');
      expect(() =>
        parseCpiResponse({
          status: 'REQUEST_SUCCEEDED',
          Results: { series: US_DIVISIONS.map((d) => ({ seriesID: d.id })) }
        })
      ).toThrow('has 0 usable months');
    });

    it('asks BLS for all nine series from 2017 with the private key, and writes them', async () => {
      $fetch.mockResolvedValue(blsOk());
      await expect(syncUsCpi(NOW)).resolves.toEqual({
        source: 'us-cpi',
        status: 'ok',
        month: '2026-11',
        count: 9
      });
      expect($fetch).toHaveBeenCalledWith(BLS_URL, {
        method: 'POST',
        body: {
          seriesid: US_DIVISIONS.map((d) => d.id),
          startyear: '2017',
          endyear: '2026',
          registrationkey: 'bls-key-123'
        }
      });
      expect(writes.filter((w) => w.path.startsWith('us_cpi_divisions/'))).toHaveLength(18);
      expect(writes.some((w) => w.path === 'us_cpi_divisions/cuur0490sa0-2026')).toBe(true);
      expect(writes.find((w) => w.path === 'us_economic_indicators/bls-cpi')?.data).toMatchObject({
        latestMonth: '2026-11',
        count: 9,
        lastError: null
      });
    });

    it('keeps within the 20 years BLS answers at once', async () => {
      $fetch.mockResolvedValue(blsOk());
      await syncUsCpi(new Date('2040-01-15T00:00:00Z'));
      expect($fetch.mock.calls[0]![1].body).toMatchObject({ startyear: '2021', endyear: '2040' });
    });

    it('fails without a key, writing only the error', async () => {
      config.blsApiKey = undefined;
      await expect(syncUsCpi(NOW)).resolves.toEqual({
        source: 'us-cpi',
        status: 'error',
        error: 'BLS API key is not configured.'
      });
      expect($fetch).not.toHaveBeenCalled();
      expect(writes.map((w) => w.path)).toEqual(['us_economic_indicators/bls-cpi']);
    });

    it('redacts the key BLS echoes back', async () => {
      $fetch.mockResolvedValue({
        status: 'REQUEST_NOT_PROCESSED',
        message: ['The key:bls-key-123 provided by the User is invalid.']
      });
      const result = await syncUsCpi();
      expect(JSON.stringify(result)).not.toContain('bls-key-123');
      expect(JSON.stringify(writes)).not.toContain('bls-key-123');
    });
  });
});
