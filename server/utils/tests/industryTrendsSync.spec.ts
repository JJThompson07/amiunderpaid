import * as XLSX from 'xlsx';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getIndustriesForCountry } from '~~/shared/utils/industries';

// ---------- Firestore fake: docs by path, plus a log of every write ----------
const store = new Map<string, Record<string, unknown>>();
const writes: { path: string; data: Record<string, unknown>; merge: boolean }[] = [];
let cacheDocs: Record<string, unknown>[] = [];
let failCommit = false;
let failMetaSet = false;
let failCacheRead = false;

const docRef = (collection: string, id: string): unknown => {
  const path = `${collection}/${id}`;
  return {
    path,
    get: async (): Promise<{ data: () => Record<string, unknown> | undefined }> => ({
      data: (): Record<string, unknown> | undefined => store.get(path)
    }),
    set: async (data: Record<string, unknown>, options?: { merge?: boolean }): Promise<void> => {
      if (failMetaSet) {
        throw new Error('firestore down');
      }
      writes.push({ path, data, merge: Boolean(options?.merge) });
      store.set(path, options?.merge ? { ...store.get(path), ...data } : data);
    }
  };
};

vi.mock('../firebase', () => ({
  useAdminFirestore: (): unknown => ({
    collection: (name: string) => ({
      doc: (id: string) => docRef(name, id),
      select: () => ({
        get: async (): Promise<unknown> => {
          if (failCacheRead) {
            throw new Error('cache read failed');
          }
          return { docs: cacheDocs.map((data) => ({ data: (): unknown => data })) };
        }
      })
    }),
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
          for (const write of pending) {
            writes.push({ ...write, merge: false });
            store.set(write.path, write.data);
          }
        }
      };
    }
  })
}));

const invalidate = vi.fn();
vi.mock('../industryTrendsCache', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  invalidateIndustryTrendsCache: invalidate
}));

const $fetch = vi.fn();
vi.stubGlobal('$fetch', $fetch);
const runtimeConfig = { blsApiKey: 'bls-secret-key' };
vi.stubGlobal('useRuntimeConfig', () => runtimeConfig);

const {
  BLS_URL,
  ONS_PAGES,
  buildUkSeries,
  countCategoryLookups,
  findOnsWorkbookLink,
  parseBlsResponse,
  parseOnsWorkbook,
  runIndustryTrendsSync,
  syncUkIndustryTrends,
  syncUsIndustryTrends
} = await import('../industryTrendsSync');

const UK = getIndustriesForCountry('gb');
const US = getIndustriesForCountry('us');
const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
];
const NOW = new Date('2026-11-29T06:00:00Z');

// ---------- ONS fixtures ----------

type MonthLabel = { label: string; month: string };

// Oldest first, ending at `end`; the last is provisional and the one before revised, as ONS does
const monthLabels = (count: number, end = { year: 2026, month: 9 }): MonthLabel[] =>
  Array.from({ length: count }, (_, i) => {
    const total = end.year * 12 + end.month - 1 - (count - 1 - i);
    const year = Math.floor(total / 12);
    const name = MONTH_NAMES[total % 12]!;
    const suffix = i === count - 1 ? ' (p)' : i === count - 2 ? ' (r)' : '';
    return {
      label: `${year} ${name}${suffix}`,
      month: `${year}-${String((total % 12) + 1).padStart(2, '0')}`
    };
  });

type WorkbookOptions = {
  months?: number;
  end?: { year: number; month: number };
  omit?: string[];
  awe?: number;
  bookType?: 'xls' | 'xlsx';
};

// The real layout: title rows, industry names, then the CDID row, then one row per month
const onsWorkbook = (
  sheetName: string,
  industries: typeof UK,
  { months = 40, end, omit = [], awe = 600, bookType = 'xlsx' }: WorkbookOptions = {}
): ArrayBuffer => {
  const cdids = industries
    .flatMap(({ uk }) => [uk!.aweCdid, uk!.bonusCdid, uk!.arrearsCdid])
    .filter((cdid) => !omit.includes(cdid));
  const values = (cdid: string): number => {
    const industry = industries.find(({ uk }) => uk!.aweCdid === cdid);
    if (industry) {
      return awe;
    }
    return industries.some(({ uk }) => uk!.bonusCdid === cdid) ? 20 : 1;
  };
  const rows: unknown[][] = [
    ['EARN03 Average Weekly Earnings'],
    ['Date of publication: 17 November 2026'],
    [],
    ['All figures are in pounds (£)'],
    [null, ...cdids.map(() => 'Average Weekly Earnings')],
    ['CDID', ...cdids],
    ...monthLabels(months, end).map(({ label }) => [label, ...cdids.map(values)]),
    ['p = Provisional']
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Intro']]), 'Introduction');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), sheetName);
  return XLSX.write(wb, { type: 'array', bookType }) as ArrayBuffer;
};

const UK_EARN03 = UK.filter(({ uk }) => uk!.workbook === 'earn03');
const UK_EARN02 = UK.filter(({ uk }) => uk!.workbook === 'earn02');
const earn03 = (options?: WorkbookOptions): ArrayBuffer =>
  onsWorkbook('1. NSA ind monthly figs', UK_EARN03, options);
const earn02 = (options?: WorkbookOptions): ArrayBuffer =>
  onsWorkbook('4. NSA sect monthly figs', UK_EARN02, options);

const datasetPage = (name: string, ext = 'xls'): string => `
  <a href="/file?uri=/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets/${name}/previous/v1/${name}.${ext}">Old</a>
  <a href="/file?uri=/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets/${name}/current/${name}nov2026.${ext}">Current</a>`;

// ---------- BLS fixture ----------

const blsSeries = (id: string, months = 34, weekly = '1200.50'): unknown => ({
  seriesID: id,
  data: [
    ...monthLabels(months, { year: 2026, month: 10 }).map(({ month }) => ({
      year: month.slice(0, 4),
      period: `M${month.slice(5)}`,
      value: weekly
    })),
    { year: '2025', period: 'M13', value: '9999' }
  ].reverse()
});

const blsResponse = ({
  omit = [] as string[],
  months = 34
}: { omit?: string[]; months?: number } = {}): Record<string, unknown> => ({
  status: 'REQUEST_SUCCEEDED',
  message: [],
  Results: {
    series: US.map(({ us }) => us!.cesSeriesId)
      .filter((id) => !omit.includes(id))
      .map((id) => blsSeries(id, months))
  }
});

// ---------- $fetch routing ----------

type Routes = {
  earn03Page?: string | Error;
  earn02Page?: string | Error;
  earn03Book?: ArrayBuffer | Error;
  earn02Book?: ArrayBuffer | Error;
  bls?: unknown;
};

const route = (routes: Routes = {}): void => {
  const value = (v: unknown): unknown => {
    if (v instanceof Error) {
      throw v;
    }
    return v;
  };
  $fetch.mockImplementation(async (url: string) => {
    if (url === ONS_PAGES.earn03) {
      return value(routes.earn03Page ?? datasetPage('averageweeklyearningsbyindustryearn03'));
    }
    if (url === ONS_PAGES.earn02) {
      return value(routes.earn02Page ?? datasetPage('averageweeklyearningsbysectorearn02'));
    }
    if (url.includes('earn03')) {
      return value(routes.earn03Book ?? earn03());
    }
    if (url.includes('earn02')) {
      return value(routes.earn02Book ?? earn02());
    }
    if (url === BLS_URL) {
      return value(routes.bls ?? blsResponse());
    }
    throw new Error(`unexpected fetch ${url}`);
  });
};

const httpError = (status: number, url: string): Error =>
  Object.assign(new Error(`[POST] "${url}?registrationkey=bls-secret-key": ${status}`), {
    status
  });

const trendWrites = (country: string): typeof writes =>
  writes.filter(({ path }) => path.startsWith(`industry_trends/${country}_`));
const metaWrites = (country: string): typeof writes =>
  writes.filter(({ path }) => path === `industry_trends_meta/${country}`);

describe('industry trends sync', () => {
  beforeEach(() => {
    store.clear();
    writes.length = 0;
    cacheDocs = [];
    failCommit = false;
    failMetaSet = false;
    failCacheRead = false;
    runtimeConfig.blsApiKey = 'bls-secret-key';
    $fetch.mockReset();
    invalidate.mockReset();
    route();
  });

  describe('findOnsWorkbookLink', () => {
    it.each(['xls', 'xlsx'])('takes the current .%s link, not a previous version', (ext) => {
      expect(findOnsWorkbookLink(datasetPage('averageweeklyearningsbyindustryearn03', ext))).toBe(
        `https://www.ons.gov.uk/file?uri=/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets/averageweeklyearningsbyindustryearn03/current/averageweeklyearningsbyindustryearn03nov2026.${ext}`
      );
    });

    it('throws when the page links no workbook', () => {
      expect(() => findOnsWorkbookLink('<a href="/file?uri=/x/current/notes.pdf">x</a>')).toThrow(
        'No workbook link'
      );
    });
  });

  describe('parseOnsWorkbook', () => {
    it('reads provisional and revised month labels, in an .xls workbook too', () => {
      const columns = parseOnsWorkbook(
        earn03({ months: 3, bookType: 'xls' }),
        /^\d+\.\s*NSA ind monthly figs$/i
      );
      expect([...columns.get('K5E9')!.keys()]).toEqual(['2026-07', '2026-08', '2026-09']);
      expect(columns.get('K5E9')!.get('2026-09')).toBe(600);
    });

    it('throws when the monthly sheet is missing', () => {
      expect(() => parseOnsWorkbook(earn03(), /^\d+\. NSA sect monthly figs$/)).toThrow(
        'no monthly figures sheet'
      );
    });

    it('throws when the sheet has no CDID row', () => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), '1. NSA ind monthly figs');
      const data = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
      expect(() => parseOnsWorkbook(data, /NSA ind monthly figs/)).toThrow('no CDID row');
    });
  });

  describe('buildUkSeries', () => {
    it('subtracts bonuses and arrears, annualises, keeps the newest 36 months', () => {
      const series = buildUkSeries({
        earn03: parseOnsWorkbook(earn03(), /NSA ind monthly figs/),
        earn02: parseOnsWorkbook(earn02(), /NSA sect monthly figs/)
      });
      expect(series).toHaveLength(19);
      const it = series.find(({ industry }) => industry.tag === 'it-jobs')!;
      expect(it.history).toHaveLength(36);
      expect(it.history.at(-1)).toEqual({ month: '2026-09', average: Math.round(579 * 52) });
      expect(it.history[0]!.month).toBe('2023-10');
      // manufacturing comes from the EARN02 workbook
      const manufacturing = series.find(({ industry }) => industry.tag === 'manufacturing-jobs')!;
      expect(manufacturing.history).toHaveLength(36);
    });
  });

  describe('parseBlsResponse', () => {
    it('annualises weekly earnings, skips M13 and keeps the newest 36 months', () => {
      const series = parseBlsResponse(blsResponse({ months: 40 }) as never);
      expect(series).toHaveLength(16);
      expect(series[0]!.history).toHaveLength(36);
      expect(series[0]!.history.at(-1)).toEqual({
        month: '2026-10',
        average: Math.round(1200.5 * 52)
      });
      expect(series[0]!.history.some(({ average }) => average === Math.round(9999 * 52))).toBe(
        false
      );
    });

    it('drops unparseable points', () => {
      const response = blsResponse() as { Results: { series: { data: unknown[] }[] } };
      response.Results.series[0]!.data.push(
        { year: '2026', period: 'M11', value: '-' },
        { period: 'M11', value: '1' }
      );
      expect(parseBlsResponse(response as never)[0]!.history).toHaveLength(34);
    });

    it('fails when BLS did not process the request', () => {
      expect(() =>
        parseBlsResponse({ status: 'REQUEST_NOT_PROCESSED', message: ['Daily threshold'] })
      ).toThrow('BLS request failed: REQUEST_NOT_PROCESSED Daily threshold');
      expect(() => parseBlsResponse({})).toThrow('BLS request failed: no status');
    });

    it('fails on REQUEST_SUCCEEDED with 15 of 16 series', () => {
      expect(() => parseBlsResponse(blsResponse({ omit: ['CES4422000011'] }) as never)).toThrow(
        'missing series CES4422000011'
      );
    });
  });

  describe('countCategoryLookups', () => {
    it('counts cache docs per industry for one country, ignoring unknown and other countries', () => {
      const counts = countCategoryLookups(
        [
          { categoryTag: 'it-jobs', searchParams: { country: 'GB' } },
          { categoryTag: 'it-jobs', searchParams: { country: 'gb' } },
          { categoryTag: 'it-jobs', searchParams: { country: 'us' } },
          { categoryTag: 'unknown', searchParams: { country: 'gb' } },
          { searchParams: { country: 'gb' } },
          { categoryTag: 'retail-jobs' }
        ],
        'gb'
      );
      expect(Object.fromEntries(counts)).toEqual({ 'it-jobs': 2 });
    });
  });

  describe('syncUkIndustryTrends', () => {
    it('backfills every UK industry and the meta doc on a first run', async () => {
      cacheDocs = [{ categoryTag: 'it-jobs', searchParams: { country: 'gb' } }];
      const result = await syncUkIndustryTrends({ now: NOW });

      expect(result).toEqual({
        country: 'gb',
        status: 'ok',
        skipped: false,
        latestMonth: '2026-09',
        industryCount: 19
      });
      expect(trendWrites('gb')).toHaveLength(19);
      expect(store.get('industry_trends/gb_it-jobs')).toMatchObject({
        country: 'gb',
        categoryTag: 'it-jobs',
        label: 'IT & Communications',
        sicSection: 'J',
        lookupCount: 1,
        updatedAt: NOW
      });
      expect(store.get('industry_trends/gb_retail-jobs')).toMatchObject({ lookupCount: 0 });
      expect(store.get('industry_trends_meta/gb')).toEqual({
        source: 'ons_awe',
        country: 'gb',
        seasonallyAdjusted: false,
        latestMonth: '2026-09',
        industryCount: 19,
        lastSyncedAt: NOW,
        lastCheckedAt: NOW,
        lastError: null
      });
    });

    it('skips the industry writes on a quiet day', async () => {
      store.set('industry_trends_meta/gb', { latestMonth: '2026-09', industryCount: 19 });
      const result = await syncUkIndustryTrends({ now: NOW });

      expect(result).toMatchObject({ status: 'ok', skipped: true, latestMonth: '2026-09' });
      expect(trendWrites('gb')).toHaveLength(0);
      expect(metaWrites('gb')).toEqual([
        {
          path: 'industry_trends_meta/gb',
          data: { lastCheckedAt: NOW, lastError: null },
          merge: true
        }
      ]);
    });

    it('writes when a new month is out', async () => {
      store.set('industry_trends_meta/gb', { latestMonth: '2026-08', industryCount: 19 });
      expect(await syncUkIndustryTrends({ now: NOW })).toMatchObject({ skipped: false });
      expect(trendWrites('gb')).toHaveLength(19);
    });

    it('rewrites the same month when forced', async () => {
      store.set('industry_trends_meta/gb', { latestMonth: '2026-09', industryCount: 19 });
      expect(await syncUkIndustryTrends({ force: true, now: NOW })).toMatchObject({
        skipped: false
      });
      expect(trendWrites('gb')).toHaveLength(19);
    });

    it.each([
      ['a rate-limited dataset page', { earn03Page: httpError(429, ONS_PAGES.earn03) }, '429'],
      ['a failing workbook download', { earn02Book: httpError(503, 'https://ons/earn02') }, '503'],
      ['a page with no workbook link', { earn02Page: '<p>moved</p>' }, 'No workbook link'],
      ['a workbook missing a CDID', { earn03Book: earn03({ omit: ['K58B'] }) }, 'CDID K58B'],
      ['too few months', { earn03Book: earn03({ months: 11 }) }, 'need 12'],
      ['an implausible value', { earn03Book: earn03({ awe: 5000 }) }, 'outside 10000']
    ])('fails closed on %s, leaving the docs untouched', async (_case, routes, message) => {
      store.set('industry_trends_meta/gb', { latestMonth: '2026-08', industryCount: 19 });
      route(routes as Routes);
      const result = await syncUkIndustryTrends({ now: NOW });

      expect(result.status).toBe('error');
      expect(result.status === 'error' && result.error).toContain(message);
      expect(trendWrites('gb')).toHaveLength(0);
      expect(store.get('industry_trends_meta/gb')).toMatchObject({
        latestMonth: '2026-08',
        lastError: expect.stringContaining(message),
        lastCheckedAt: NOW
      });
    });

    it('fails without writing when the cache read for lookup counts fails', async () => {
      failCacheRead = true;
      expect(await syncUkIndustryTrends({ now: NOW })).toMatchObject({
        status: 'error',
        error: 'cache read failed'
      });
      expect(trendWrites('gb')).toHaveLength(0);
    });

    it('still reports the failure when the meta doc cannot be written either', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      failCommit = true;
      failMetaSet = true;
      expect(await syncUkIndustryTrends({ now: NOW })).toEqual({
        country: 'gb',
        status: 'error',
        error: 'commit failed'
      });
      expect(consoleError).toHaveBeenCalledWith(
        '[industry-trends] could not record the gb failure:',
        'firestore down'
      );
      consoleError.mockRestore();
    });
  });

  describe('syncUsIndustryTrends', () => {
    it('backfills every US industry from one BLS request', async () => {
      const result = await syncUsIndustryTrends({ now: NOW });

      expect(result).toEqual({
        country: 'us',
        status: 'ok',
        skipped: false,
        latestMonth: '2026-10',
        industryCount: 16
      });
      const blsCalls = $fetch.mock.calls.filter(([url]) => url === BLS_URL);
      expect(blsCalls).toHaveLength(1);
      expect(blsCalls[0]![1]).toEqual({
        method: 'POST',
        body: {
          seriesid: US.map(({ us }) => us!.cesSeriesId),
          startyear: '2023',
          endyear: '2026',
          registrationkey: 'bls-secret-key'
        }
      });
      expect(trendWrites('us')).toHaveLength(16);
      expect(store.get('industry_trends/us_it-jobs')).toMatchObject({
        country: 'us',
        naicsLabel: 'Information'
      });
      expect(store.get('industry_trends_meta/us')).toMatchObject({
        source: 'bls_ces',
        seasonallyAdjusted: true,
        industryCount: 16
      });
    });

    it('uses the current year when no date is given', async () => {
      await syncUsIndustryTrends();
      const year = new Date().getUTCFullYear();
      expect($fetch.mock.calls[0]![1].body.endyear).toBe(String(year));
    });

    it('skips the industry writes on a quiet day', async () => {
      store.set('industry_trends_meta/us', { latestMonth: '2026-10', industryCount: 16 });
      expect(await syncUsIndustryTrends({ now: NOW })).toMatchObject({ skipped: true });
      expect(trendWrites('us')).toHaveLength(0);
    });

    it('fails when the API key is missing, without calling BLS', async () => {
      runtimeConfig.blsApiKey = '';
      expect(await syncUsIndustryTrends({ now: NOW })).toMatchObject({
        status: 'error',
        error: 'BLS API key is not configured.'
      });
      expect($fetch).not.toHaveBeenCalled();
    });

    it.each([
      ['a 429', httpError(429, BLS_URL)],
      ['a 500', httpError(500, BLS_URL)]
    ])('fails closed on %s and redacts the key from the stored error', async (_case, error) => {
      route({ bls: error });
      const result = await syncUsIndustryTrends({ now: NOW });

      expect(result.status).toBe('error');
      const stored = String(store.get('industry_trends_meta/us')?.lastError);
      expect(stored).toContain('registrationkey=REDACTED');
      expect(stored).not.toContain('bls-secret-key');
      expect(JSON.stringify(result)).not.toContain('bls-secret-key');
      expect(trendWrites('us')).toHaveLength(0);
    });

    it('fails on a response missing one series', async () => {
      route({ bls: blsResponse({ omit: ['CES1021000011'] }) });
      expect(await syncUsIndustryTrends({ now: NOW })).toMatchObject({
        status: 'error',
        error: 'BLS response is missing series CES1021000011.'
      });
      expect(trendWrites('us')).toHaveLength(0);
    });

    it('records a non-Error rejection as text', async () => {
      route({ bls: undefined });
      $fetch.mockImplementation(async () => Promise.reject('socket hang up'));
      expect(await syncUsIndustryTrends({ now: NOW })).toMatchObject({
        status: 'error',
        error: 'socket hang up'
      });
    });
  });

  describe('runIndustryTrendsSync', () => {
    it('syncs both countries, reads the cache once and invalidates the endpoint cache', async () => {
      const summary = await runIndustryTrendsSync({ now: NOW });

      expect(summary).toEqual({
        results: [
          expect.objectContaining({ country: 'gb', status: 'ok', skipped: false }),
          expect.objectContaining({ country: 'us', status: 'ok', skipped: false })
        ],
        wrote: true,
        failed: 0
      });
      expect(invalidate).toHaveBeenCalledOnce();
    });

    it('writes one country while the other fails', async () => {
      route({ bls: blsResponse({ omit: ['CES8000000011'] }) });
      const summary = await runIndustryTrendsSync({ now: NOW });

      expect(summary.failed).toBe(1);
      expect(summary.wrote).toBe(true);
      expect(summary.results[1]).toMatchObject({ country: 'us', status: 'error' });
      expect(trendWrites('gb')).toHaveLength(19);
      expect(trendWrites('us')).toHaveLength(0);
      expect(invalidate).toHaveBeenCalledOnce();
    });

    it('does not invalidate on a quiet day', async () => {
      store.set('industry_trends_meta/gb', { latestMonth: '2026-09', industryCount: 19 });
      store.set('industry_trends_meta/us', { latestMonth: '2026-10', industryCount: 16 });
      const summary = await runIndustryTrendsSync({ now: NOW });

      expect(summary).toMatchObject({ wrote: false, failed: 0 });
      expect(writes.every(({ path }) => path.startsWith('industry_trends_meta/'))).toBe(true);
      expect(invalidate).not.toHaveBeenCalled();
    });

    it('keeps the run result when cache invalidation fails', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      invalidate.mockRejectedValueOnce(new Error('storage down'));
      const summary = await runIndustryTrendsSync({ force: true, now: NOW });

      expect(summary).toMatchObject({ wrote: true, failed: 0 });
      expect(consoleError).toHaveBeenCalledWith(
        '[industry-trends] cache invalidation failed:',
        'storage down'
      );
      consoleError.mockRestore();
    });
  });
});
