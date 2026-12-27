import * as XLSX from 'xlsx';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Firestore writes recorded by path, so a test can check exactly what was (not) written
const writes: { path: string; data: Record<string, unknown>; merge: boolean }[] = [];
let failCommit = false;
let failSet = false;
const doc = (collection: string, id: string): unknown => ({
  path: `${collection}/${id}`,
  set: async (data: Record<string, unknown>, options?: { merge?: boolean }): Promise<void> => {
    if (failSet) {
      throw new Error('firestore down');
    }
    writes.push({ path: `${collection}/${id}`, data, merge: Boolean(options?.merge) });
  }
});
vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string) => ({ doc: (id: string) => doc(name, id) }),
    batch: (): unknown => {
      const pending: { path: string; data: Record<string, unknown> }[] = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>): void => {
          pending.push({ path: ref.path, data });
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

// The US sources have their own tests (usEconomicsSync.spec.ts); here they only need to run
const { syncUsHousing, syncUsCpi } = vi.hoisted(() => ({
  syncUsHousing: vi.fn(),
  syncUsCpi: vi.fn()
}));
vi.mock('../usEconomicsSync', () => ({ syncUsCpi, syncUsHousing }));

const $fetch = vi.fn();
vi.stubGlobal('$fetch', $fetch);
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

const {
  CPIH_URL,
  HPI_FILE_URL,
  MIN_HOUSE_PRICE_AREAS,
  MIN_RENT_AREAS,
  RENTS_PAGE_URL,
  annualChange,
  findLatestHpiFile,
  findLatestRentsLink,
  isoDate,
  parseCpih,
  parseHousePrices,
  parseRents,
  readHousePrices,
  runEconomicsSync,
  splitCsvLine,
  syncCpih,
  syncHousePrices,
  syncRents
} = await import('../economicsSync');

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
];

// ONS L522 shape: strings throughout, oldest first
const cpihJson = (months: number, start = { year: 2024, month: 10 }): unknown => ({
  months: Array.from({ length: months }, (_, i) => {
    const total = start.year * 12 + start.month - 1 + i;
    return {
      date: 'ignored',
      year: String(Math.floor(total / 12)),
      month: MONTH_NAMES[total % 12],
      value: (130 + i * 0.5).toFixed(1)
    };
  })
});

const RENTS_PAGE = `
  <a href="/file?uri=/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics/21october2026/priceindexofprivaterentsukmonthlypricestatistics.xlsx">Oct</a>
  <a href="/file?uri=/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics/18november2026/priceindexofprivaterentsukmonthlypricestatistics10.xlsx">Nov</a>
  <a href="/file?uri=/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics/16september2026/priceindexofprivaterentsukmonthlypricestatistics.xlsx">Sep</a>`;

// Excel date serials for the first of a month
const serial = (year: number, month: number): number =>
  (Date.UTC(year, month - 1, 1) - Date.UTC(1899, 11, 30)) / 86400000;

// The real "Table 1" layout: two title rows, then the header, then one row per area per month
const rentsWorkbook = (areas: number, extraRows: unknown[][] = []): ArrayBuffer => {
  const header = [
    'Time period',
    'Area code',
    'Area name',
    'Region or country name',
    'Index',
    'Monthly change',
    'Annual change',
    'Rental price'
  ];
  const rows: unknown[][] = [];
  for (let i = 0; i < areas; i++) {
    const gss = `E0700${String(i).padStart(4, '0')}`;
    rows.push([serial(2026, 9), gss, `Area ${i}`, 'South East', 120, 0.1, 3.3, 1000 + i]);
    rows.push([serial(2026, 10), gss, `Area ${i}`, 'South East', 121, 0.2, 3.456, 1010 + i]);
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Cover']]), 'Cover sheet');
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.aoa_to_sheet([
      ['Price Index of Private Rents'],
      ['This worksheet contains one table.'],
      header,
      ...rows,
      ...extraRows
    ]),
    'Table 1'
  );
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
};

// A byte stream cut at the given offsets, so lines (and multi-byte characters) span chunks
const streamOf = (text: string, cuts: number[] = []): ReadableStream<Uint8Array> => {
  const bytes = new TextEncoder().encode(text);
  const bounds = [0, ...cuts, bytes.length];
  return new ReadableStream({
    start(controller): void {
      for (let i = 0; i < bounds.length - 1; i++) {
        controller.enqueue(bytes.slice(bounds[i], bounds[i + 1]));
      }
      controller.close();
    }
  });
};

const HPI_HEADER = 'Date,RegionName,AreaCode,AveragePrice,Index,IndexSA';
const hpiRow = (date: string, name: string, gss: string, price: number): string =>
  `${date},${name},${gss},${price},100,100`;
// `areas` areas, each with an older and a newer month, oldest first as Land Registry groups them
const hpiCsv = (areas: number, newest = '01/09/2026', older = '01/08/2026'): string =>
  [
    HPI_HEADER,
    ...Array.from({ length: areas }, (_, i) => {
      const gss = `E0700${String(i).padStart(4, '0')}`;
      return [
        hpiRow(older, `Area ${i}`, gss, 200000 + i),
        hpiRow(newest, `Area ${i}`, gss, 201000 + i)
      ];
    }).flat()
  ].join('\n');

const response = (status: number, text = ''): Response =>
  new Response(status === 200 ? streamOf(text) : null, { status });

const NOW = new Date('2026-11-20T05:00:00Z');

const httpError = (status: number): Error =>
  Object.assign(new Error(`[GET] "https://www.ons.gov.uk/x?api_key=secret123": ${status}`), {
    status
  });

describe('economics sync', () => {
  beforeEach(() => {
    writes.length = 0;
    failCommit = false;
    failSet = false;
    $fetch.mockReset();
  });

  describe('parseCpih', () => {
    it('turns ONS month names and string values into sorted YYYY-MM points', () => {
      const points = parseCpih({
        months: [
          { year: '2026', month: 'October', value: '144.6' },
          ...(cpihJson(12) as { months: [] }).months
        ]
      });
      expect(points.at(-1)).toEqual({ month: '2026-10', index: 144.6 });
      expect(points[0]).toEqual({ month: '2024-10', index: 130 });
    });

    it('drops unusable rows and rejects a series that is too short', () => {
      expect(() =>
        parseCpih({
          months: [
            ...(cpihJson(11) as { months: [] }).months,
            { year: '2026', month: 'Undecember', value: '1' },
            { year: '2026', month: 'May', value: '' },
            { year: '2026', month: 'June', value: 'Infinity' }
          ]
        })
      ).toThrow('CPIH series has 11 usable months (need 12).');
      expect(() => parseCpih({})).toThrow('CPIH series has 0 usable months');
    });
  });

  describe('annualChange', () => {
    it('compares the latest month with the same month a year earlier', () => {
      expect(
        annualChange([
          { month: '2025-10', index: 140 },
          { month: '2026-10', index: 144.6 }
        ])
      ).toBe(3.3);
    });

    it('is null without the year-earlier month', () => {
      expect(annualChange([{ month: '2026-10', index: 144.6 }])).toBeNull();
    });
  });

  describe('syncCpih', () => {
    it('writes the latest index, annual change and the whole series', async () => {
      $fetch.mockResolvedValue(cpihJson(30));

      await expect(syncCpih()).resolves.toEqual({
        source: 'cpih',
        status: 'ok',
        month: '2027-03',
        count: 30
      });

      expect($fetch).toHaveBeenCalledWith(CPIH_URL, { responseType: 'json' });
      expect(writes).toHaveLength(1);
      const { path, data, merge } = writes[0]!;
      expect(path).toBe('uk_economic_indicators/cpih');
      expect(merge).toBe(false);
      expect(data).toMatchObject({
        latest: { month: '2027-03', index: 144.5 },
        annualChangePct: 4.3,
        lastError: null
      });
      expect(data.series).toHaveLength(30);
      expect((data.series as { month: string }[])[0]).toMatchObject({ month: expect.any(String) });
    });

    it('keeps every month back to 1988, well inside a Firestore document', async () => {
      $fetch.mockResolvedValue(cpihJson(468, { year: 1988, month: 1 }));

      await expect(syncCpih()).resolves.toMatchObject({ status: 'ok', count: 468 });
      const series = writes[0]!.data.series as { month: string; index: number }[];
      expect(series).toHaveLength(468);
      expect(series[0]).toEqual({ month: '1988-01', index: 130 });
      expect(series.at(-1)?.month).toBe('2026-12');
      // Firestore's limit is 1 MiB; the whole series is a few tens of KB
      expect(JSON.stringify(series).length).toBeLessThan(50_000);
    });

    it.each([
      ['a 5xx', 503],
      ['a 429', 429]
    ])('records %s as a failure, redacted, without touching the data', async (_case, status) => {
      $fetch.mockRejectedValue(httpError(status));

      const result = await syncCpih();

      expect(result).toMatchObject({ source: 'cpih', status: 'error' });
      expect(result.status === 'error' && result.error).toContain('api_key=REDACTED');
      expect(result.status === 'error' && result.error).not.toContain('secret123');
      expect(writes).toEqual([
        {
          path: 'uk_economic_indicators/cpih',
          data: { lastError: expect.stringContaining(`${status}`), lastErrorAt: expect.any(Date) },
          merge: true
        }
      ]);
    });

    it('fails a too-short series without writing data', async () => {
      $fetch.mockResolvedValue(cpihJson(5));
      await expect(syncCpih()).resolves.toMatchObject({ status: 'error' });
      expect(writes.map((write) => write.merge)).toEqual([true]);
    });

    it('still reports the failure when recording it fails too', async () => {
      $fetch.mockRejectedValue('boom');
      failSet = true;
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

      await expect(syncCpih()).resolves.toEqual({ source: 'cpih', status: 'error', error: 'boom' });
      expect(error).toHaveBeenCalledWith(
        '[economics] could not record the cpih failure:',
        'firestore down'
      );
      error.mockRestore();
    });
  });

  describe('findLatestRentsLink', () => {
    it('picks the newest release folder, whatever the filename suffix', () => {
      expect(findLatestRentsLink(RENTS_PAGE)).toBe(
        'https://www.ons.gov.uk/file?uri=/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics/18november2026/priceindexofprivaterentsukmonthlypricestatistics10.xlsx'
      );
    });

    it('fails when the page has no workbook link', () => {
      expect(() =>
        findLatestRentsLink('<a href="/file?uri=/x/18undecember2026/a.xlsx">x</a>')
      ).toThrow('No private rents workbook link found on the dataset page.');
    });
  });

  describe('parseRents', () => {
    it("keeps each area's newest month, skipping rows without a GSS code or a rent", () => {
      const records = parseRents(
        rentsWorkbook(MIN_RENT_AREAS, [
          // Northern Ireland: the latest months are [x], so its older month is kept
          [serial(2026, 8), 'N92000002', 'Northern Ireland', '[z]', 110, 0.1, 1.2, 876],
          [serial(2026, 10), 'N92000002', 'Northern Ireland', '[z]', '[x]', '[x]', '[x]', '[x]'],
          [serial(2026, 10), '[z]', 'Belfast BRMA', 'Northern Ireland', '[x]', '[x]', '[x]', '[x]'],
          [serial(2026, 10), 'E07009999', 'Zero rent', 'South East', 1, 1, 1, 0],
          [serial(2026, 10), 'E07009998', 'Odd change', 'South East', 1, 1, Infinity, 900]
        ])
      );

      expect(records).toHaveLength(MIN_RENT_AREAS + 2);
      expect(records.find((record) => record.gss === 'E07009998')?.annualChangePct).toBeNull();
      expect(records[0]).toEqual({
        gss: 'E07000000',
        name: 'Area 0',
        month: '2026-10',
        average: 1010,
        annualChangePct: 3.5
      });
      expect(records.find((record) => record.gss === 'N92000002')).toEqual({
        gss: 'N92000002',
        name: 'Northern Ireland',
        month: '2026-08',
        average: 876,
        annualChangePct: 1.2
      });
    });

    it('rejects too few areas', () => {
      expect(() => parseRents(rentsWorkbook(MIN_RENT_AREAS - 1))).toThrow(
        `Private rents parsed ${MIN_RENT_AREAS - 1} areas (need ${MIN_RENT_AREAS}).`
      );
    });

    it('rejects a workbook without Table 1 or with an unrecognised header', () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'Data');
      expect(() => parseRents(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }))).toThrow(
        'Private rents workbook has no "Table 1" sheet.'
      );

      const renamed = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        renamed,
        XLSX.utils.aoa_to_sheet([['Time period', 'Area code', 'Area name', 'Average rent']]),
        'Table 1'
      );
      expect(() => parseRents(XLSX.write(renamed, { type: 'array', bookType: 'xlsx' }))).toThrow(
        'Private rents workbook header not recognised.'
      );
    });
  });

  describe('syncRents', () => {
    const mockSource = (workbook: ArrayBuffer | Error, page: string | Error = RENTS_PAGE): void => {
      $fetch.mockImplementation(async (url: string) => {
        const result = url === RENTS_PAGE_URL ? page : workbook;
        if (result instanceof Error) {
          throw result;
        }
        return result;
      });
    };

    it('writes one doc per area and the rents metadata', async () => {
      mockSource(rentsWorkbook(MIN_RENT_AREAS + 250));

      await expect(syncRents()).resolves.toEqual({
        source: 'rents',
        status: 'ok',
        month: '2026-10',
        count: MIN_RENT_AREAS + 250
      });

      const rentDocs = writes.filter((write) => write.path.startsWith('uk_rents/'));
      // more than one Firestore batch
      expect(rentDocs).toHaveLength(MIN_RENT_AREAS + 250);
      expect(rentDocs[0]).toMatchObject({
        path: 'uk_rents/E07000000',
        data: { gss: 'E07000000', month: '2026-10', average: 1010, updatedAt: expect.any(Date) }
      });
      expect(writes.at(-1)).toMatchObject({
        path: 'uk_economic_indicators/rents',
        data: {
          month: '2026-10',
          count: MIN_RENT_AREAS + 250,
          lastError: null,
          file: expect.stringContaining('18november2026')
        }
      });
    });

    it.each([
      ['the dataset page 5xx', httpError(503), RENTS_PAGE],
      ['the workbook 429', httpError(429), RENTS_PAGE],
      ['a missing workbook link', new ArrayBuffer(0), '<p>moved</p>']
    ])('writes no rent docs when %s', async (_case, workbook, page) => {
      mockSource(workbook, page);

      await expect(syncRents()).resolves.toMatchObject({ source: 'rents', status: 'error' });
      expect(writes.map((write) => [write.path, write.merge])).toEqual([
        ['uk_economic_indicators/rents', true]
      ]);
    });

    it('writes no rent docs when too few areas parse', async () => {
      mockSource(rentsWorkbook(10));
      await expect(syncRents()).resolves.toMatchObject({
        status: 'error',
        error: `Private rents parsed 10 areas (need ${MIN_RENT_AREAS}).`
      });
      expect(writes.filter((write) => write.path.startsWith('uk_rents/'))).toEqual([]);
    });

    it('records a failed Firestore commit', async () => {
      mockSource(rentsWorkbook(MIN_RENT_AREAS));
      failCommit = true;
      await expect(syncRents()).resolves.toMatchObject({ status: 'error', error: 'commit failed' });
    });
  });

  describe('house prices', () => {
    beforeEach(() => {
      fetchMock.mockReset();
    });

    it('splits quoted CSV fields and converts DD/MM/YYYY dates', () => {
      expect(splitCsvLine('a,"b, c","d ""e"""')).toEqual(['a', 'b, c', 'd "e"']);
      expect(isoDate('15/01/2026')).toBe('2026-01-15');
      expect(isoDate('2026-01-15')).toBeNull();
    });

    it('keeps the newest row per area across chunk splits, CRLF splits and no final newline', async () => {
      const text = [
        `\uFEFF${HPI_HEADER}\r`,
        `${hpiRow('01/08/2026', 'Ynys Môn', 'W06000001', 180000)}\r`,
        // string order would keep 15/01 over 01/08; date order keeps 01/08
        `${hpiRow('15/01/2026', 'City of London', 'E09000001', 900000)}\r`,
        `${hpiRow('01/08/2026', 'City of London', 'E09000001', 950000)}\r`,
        `${hpiRow('15/01/2026', 'City of London', 'E09000001', 910000)}\r`,
        '\r',
        'bad,row,not-a-code,1\r',
        `${hpiRow('01/08/2026', 'Zero', 'E09000002', 0)}\r`,
        hpiRow('01/08/2026', 'Hartlepool', 'E06000001', 120000)
      ].join('\n');
      const encoder = new TextEncoder();
      const bytes = encoder.encode(text).length;
      const crlf = encoder.encode(text.slice(0, text.indexOf('\r\n'))).length + 1;
      const multiByte = encoder.encode(text.slice(0, text.indexOf('ô'))).length + 1;
      const cuts = [...new Set([8, crlf, multiByte, Math.floor(bytes / 2), bytes - 3])].sort(
        (a, b) => a - b
      );

      const records = await readHousePrices(streamOf(text, cuts));

      expect(records).toEqual([
        { gss: 'W06000001', name: 'Ynys Môn', month: '2026-08', averagePrice: 180000 },
        { gss: 'E09000001', name: 'City of London', month: '2026-08', averagePrice: 950000 },
        { gss: 'E06000001', name: 'Hartlepool', month: '2026-08', averagePrice: 120000 }
      ]);
    });

    it('cancels the response stream when parsing stops early', async () => {
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        pull(controller): void {
          controller.enqueue(new TextEncoder().encode('Not,The,Header\nmore,rows,here\n'));
        },
        cancel(): void {
          cancelled = true;
        }
      });

      await expect(readHousePrices(body)).rejects.toThrow('header not recognised');
      expect(cancelled).toBe(true);
    });

    it('finds columns by name when they are reordered', async () => {
      const text = [
        'AreaCode,AveragePrice,Index,Date,RegionName',
        ...Array.from(
          { length: MIN_HOUSE_PRICE_AREAS },
          (_, i) => `E0700${String(i).padStart(4, '0')},${250000 + i},100,01/09/2026,Area ${i}`
        )
      ].join('\n');

      const records = await parseHousePrices(streamOf(text), NOW);

      expect(records).toHaveLength(MIN_HOUSE_PRICE_AREAS);
      expect(records[0]).toEqual({
        gss: 'E07000000',
        name: 'Area 0',
        month: '2026-09',
        averagePrice: 250000
      });
    });

    it('rejects an unrecognised header, too few areas, and a stale newest month', async () => {
      await expect(parseHousePrices(streamOf('Date,Name,Code,Price\n'), NOW)).rejects.toThrow(
        'header not recognised'
      );
      await expect(
        parseHousePrices(streamOf(hpiCsv(MIN_HOUSE_PRICE_AREAS - 1)), NOW)
      ).rejects.toThrow(`(need ${MIN_HOUSE_PRICE_AREAS})`);
      await expect(
        parseHousePrices(streamOf(hpiCsv(MIN_HOUSE_PRICE_AREAS, '01/04/2026', '01/03/2026')), NOW)
      ).rejects.toThrow('2026-04 is more than 6 months old');
    });

    it('probes back from the current month to the newest published file', async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url === HPI_FILE_URL('2026-09') ? response(200, 'x') : response(404)
      );

      const file = await findLatestHpiFile(NOW);

      expect(file.month).toBe('2026-09');
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
        HPI_FILE_URL('2026-11'),
        HPI_FILE_URL('2026-10'),
        HPI_FILE_URL('2026-09')
      ]);
    });

    it('fails on a non-404 error instead of stepping back to an older month', async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url === HPI_FILE_URL('2026-11') ? response(503) : response(200, 'x')
      );

      await expect(findLatestHpiFile(NOW)).rejects.toThrow(
        'UK HPI request for 2026-11 failed (HTTP 503).'
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('crosses a year boundary when probing back', async () => {
      fetchMock.mockImplementation(async (url: string) =>
        url === HPI_FILE_URL('2025-11') ? response(200, 'x') : response(404)
      );

      await expect(findLatestHpiFile(new Date('2026-01-20T00:00:00Z'))).resolves.toMatchObject({
        month: '2025-11'
      });
    });

    it('writes one doc per area and the house-prices metadata', async () => {
      const areas = MIN_HOUSE_PRICE_AREAS + 250;
      fetchMock.mockImplementation(async (url: string) =>
        url === HPI_FILE_URL('2026-09') ? response(200, hpiCsv(areas)) : response(404)
      );

      const result = await syncHousePrices(NOW);

      expect(result).toEqual({
        source: 'house-prices',
        status: 'ok',
        month: '2026-09',
        count: areas
      });
      const docs = writes.filter((write) => write.path.startsWith('uk_house_prices/'));
      expect(docs).toHaveLength(areas);
      expect(docs[0]!.data).toMatchObject({
        gss: 'E07000000',
        month: '2026-09',
        averagePrice: 201000
      });
      expect(
        writes.find((write) => write.path === 'uk_economic_indicators/house-prices')?.data
      ).toMatchObject({
        file: HPI_FILE_URL('2026-09'),
        month: '2026-09',
        count: areas,
        lastError: null
      });
    });

    it('writes nothing and records the error when no file is published in 5 months', async () => {
      fetchMock.mockImplementation(async () => response(404));

      const result = await syncHousePrices(NOW);

      expect(fetchMock).toHaveBeenCalledTimes(5);
      expect(result).toMatchObject({ source: 'house-prices', status: 'error' });
      expect(writes).toEqual([
        {
          path: 'uk_economic_indicators/house-prices',
          data: expect.objectContaining({ lastError: expect.stringContaining('last 5 months') }),
          merge: true
        }
      ]);
    });

    it('writes no house-price docs when the file fails validation', async () => {
      fetchMock.mockImplementation(async () => response(200, hpiCsv(10)));

      await expect(syncHousePrices(NOW)).resolves.toMatchObject({ status: 'error' });
      expect(writes.some((write) => write.path.startsWith('uk_house_prices/'))).toBe(false);
    });
  });

  describe('runEconomicsSync', () => {
    it('runs every source and counts failures, one failing without stopping the others', async () => {
      $fetch.mockImplementation(async (url: string) => {
        if (url === CPIH_URL) {
          return cpihJson(13);
        }
        throw httpError(503);
      });
      fetchMock.mockImplementation(async () => response(200, hpiCsv(MIN_HOUSE_PRICE_AREAS)));
      syncUsHousing.mockResolvedValue({
        source: 'us-housing',
        status: 'ok',
        month: '2025',
        count: 51
      });
      syncUsCpi.mockResolvedValue({ source: 'us-cpi', status: 'error', error: 'BLS down' });

      const summary = await runEconomicsSync(NOW);

      expect(summary.failed).toBe(2);
      expect(summary.results.map((result) => [result.source, result.status])).toEqual([
        ['cpih', 'ok'],
        ['rents', 'error'],
        ['house-prices', 'ok'],
        ['us-housing', 'ok'],
        ['us-cpi', 'error']
      ]);
      expect(syncUsHousing).toHaveBeenCalledWith(NOW);
      expect(syncUsCpi).toHaveBeenCalledWith(NOW);
      expect(writes.find((write) => write.path === 'uk_economic_indicators/cpih')?.merge).toBe(
        false
      );
    });
  });
});
