// Monthly official industry earnings (openspec remove-adzuna-official-industry-trends, design D3):
// UK regular pay from ONS AWE (EARN03, plus EARN02 for manufacturing), US average weekly
// earnings from BLS CES. Each country validates everything it parsed before writing, so a
// changed workbook or a dropped series fails closed: the last good data stays and the country's
// meta doc records a redacted lastError. One country failing never stops the other.
import * as XLSX from 'xlsx';
import { useAdminFirestore } from './firebase';
import {
  invalidateIndustryTrendsCache,
  TRENDS_COLLECTION,
  TRENDS_META_COLLECTION
} from './industryTrendsCache';
import { MARKET_JOBS_CACHE } from './marketCachePolicy';
import { getIndustriesForCountry } from '~~/shared/utils/industries';
import type { IndustryCountry, IndustryDefinition } from '~~/shared/utils/industries';
import type { HistoryPoint } from '~~/shared/utils/market-data';
import { redactCredentials } from '~~/shared/utils/sanitize';

const ONS_ORIGIN = 'https://www.ons.gov.uk';
const ONS_DATASETS = `${ONS_ORIGIN}/employmentandlabourmarket/peopleinwork/earningsandworkinghours/datasets`;
export const ONS_PAGES = {
  earn03: `${ONS_DATASETS}/averageweeklyearningsbyindustryearn03`,
  earn02: `${ONS_DATASETS}/averageweeklyearningsbysectorearn02`
} as const;
// The monthly-figures sheet in each workbook; the number prefix is matched loosely
const ONS_SHEETS = {
  earn03: /^\d+\.\s*NSA ind monthly figs$/i,
  earn02: /^\d+\.\s*NSA\s*sect monthly figs$/i
} as const;
export const BLS_URL = 'https://api.bls.gov/publicAPI/v2/timeseries/data/';

const HISTORY_MONTHS = 36;
const MIN_MONTHS = 12;
const UK_RANGE: [number, number] = [10_000, 250_000];
const US_RANGE: [number, number] = [15_000, 350_000];
const WEEKS_PER_YEAR = 52;

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// "2026 Sep (p)" provisional, "2026 Aug (r)" revised (pre-flight 1.2)
const ONS_MONTH_LABEL = /^(\d{4}) ([A-Z][a-z]{2})( \([pr]\))?$/;

export type SyncOptions = { force?: boolean; now?: Date };

export type SourceResult =
  | {
      country: IndustryCountry;
      status: 'ok';
      /** True when the newest month was already stored, so no industry doc was written. */
      skipped: boolean;
      latestMonth: string;
      industryCount: number;
    }
  | { country: IndustryCountry; status: 'error'; error: string };

export type IndustryTrendsSyncSummary = {
  results: SourceResult[];
  /** At least one country wrote its industry docs this run. */
  wrote: boolean;
  failed: number;
};

type Series = { industry: IndustryDefinition; history: HistoryPoint[] };

type Cell = string | number | null | undefined;

const toMonth = (year: number | string, monthIndex: number): string =>
  `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

const errorMessage = (error: unknown): string =>
  redactCredentials(error instanceof Error ? error.message : String(error));

const newestMonth = (series: Series[]): string =>
  series.reduce((max, { history }) => {
    const last = history.at(-1)?.month ?? '';
    return last > max ? last : max;
  }, '');

// Every configured industry needs enough plausible months, or nothing is written
const validate = (series: Series[], [min, max]: [number, number]): void => {
  for (const { industry, history } of series) {
    if (history.length < MIN_MONTHS) {
      throw new Error(`${industry.tag} has ${history.length} months (need ${MIN_MONTHS}).`);
    }
    const bad = history.find(({ average }) => average < min || average > max);
    if (bad) {
      throw new Error(
        `${industry.tag} ${bad.month} value ${bad.average} is outside ${min}–${max}.`
      );
    }
  }
};

// ---------- UK: ONS AWE ----------

/** The current workbook link on an ONS dataset page (`.xls` today, `.xlsx` as ONS migrates). */
export const findOnsWorkbookLink = (html: string): string => {
  const href = /href="(\/file\?uri=[^"]*\/current\/[^"]+\.xlsx?)"/i.exec(html)?.[1];
  if (!href) {
    throw new Error('No workbook link found on the ONS dataset page.');
  }
  return `${ONS_ORIGIN}${href}`;
};

/** CDID → `YYYY-MM` → weekly £ from a workbook's monthly-figures sheet. */
export const parseOnsWorkbook = (
  data: ArrayBuffer,
  sheetPattern: RegExp
): Map<string, Map<string, number>> => {
  const workbook = XLSX.read(data, { type: 'array', cellFormula: false, cellHTML: false });
  const sheetName = workbook.SheetNames.find((name) => sheetPattern.test(name));
  if (!sheetName) {
    throw new Error('ONS workbook has no monthly figures sheet.');
  }
  const rows = XLSX.utils.sheet_to_json<Cell[]>(workbook.Sheets[sheetName]!, { header: 1 });
  const header = rows.find((row) => String(row?.[0] ?? '').trim() === 'CDID');
  if (!header) {
    throw new Error('ONS workbook has no CDID row.');
  }

  const columns = new Map<string, Map<string, number>>();
  header.forEach((cdid, i) => {
    if (i > 0 && typeof cdid === 'string' && cdid.trim()) {
      columns.set(cdid.trim(), new Map());
    }
  });
  const cdids = header.map((cdid) => (typeof cdid === 'string' ? cdid.trim() : ''));

  for (const row of rows) {
    const label = ONS_MONTH_LABEL.exec(String(row?.[0] ?? '').trim());
    const monthIndex = label ? MONTHS.indexOf(label[2]!) : -1;
    if (!label || monthIndex === -1) {
      continue;
    }
    const month = toMonth(label[1]!, monthIndex);
    row.forEach((value, i) => {
      if (i > 0 && typeof value === 'number' && Number.isFinite(value)) {
        columns.get(cdids[i]!)?.set(month, value);
      }
    });
  }
  return columns;
};

const column = (columns: Map<string, Map<string, number>>, cdid: string): Map<string, number> => {
  const values = columns.get(cdid);
  if (!values) {
    throw new Error(`ONS workbook is missing CDID ${cdid}.`);
  }
  return values;
};

/** Regular pay (AWE − bonuses − arrears) × 52, newest 36 months, per UK industry. */
export const buildUkSeries = (
  workbooks: Record<'earn03' | 'earn02', Map<string, Map<string, number>>>
): Series[] =>
  getIndustriesForCountry('gb').map((industry) => {
    const { aweCdid, bonusCdid, arrearsCdid, workbook } = industry.uk!;
    const columns = workbooks[workbook];
    const [awe, bonus, arrears] = [aweCdid, bonusCdid, arrearsCdid].map((cdid) =>
      column(columns, cdid)
    ) as [Map<string, number>, Map<string, number>, Map<string, number>];

    const history = [...awe]
      .filter(([month]) => bonus.has(month) && arrears.has(month))
      .map(([month, weekly]) => ({
        month,
        average: Math.round((weekly - bonus.get(month)! - arrears.get(month)!) * WEEKS_PER_YEAR)
      }))
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-HISTORY_MONTHS);
    return { industry, history };
  });

const fetchOnsWorkbook = async (
  name: 'earn03' | 'earn02'
): Promise<Map<string, Map<string, number>>> => {
  const link = findOnsWorkbookLink(await $fetch<string>(ONS_PAGES[name], { responseType: 'text' }));
  return parseOnsWorkbook(
    await $fetch<ArrayBuffer>(link, { responseType: 'arrayBuffer' }),
    ONS_SHEETS[name]
  );
};

const fetchUkSeries = async (): Promise<Series[]> => {
  const [earn03, earn02] = await Promise.all([
    fetchOnsWorkbook('earn03'),
    fetchOnsWorkbook('earn02')
  ]);
  const series = buildUkSeries({ earn03, earn02 });
  validate(series, UK_RANGE);
  return series;
};

// ---------- US: BLS CES ----------

type BlsResponse = {
  status?: string;
  message?: string[];
  Results?: {
    series?: { seriesID?: string; data?: { year?: string; period?: string; value?: string }[] }[];
  };
};

/** Weekly $ × 52 per configured CES series, newest 36 months. Throws on any missing series. */
export const parseBlsResponse = (response: BlsResponse): Series[] => {
  if (response.status !== 'REQUEST_SUCCEEDED') {
    throw new Error(
      `BLS request failed: ${response.status ?? 'no status'} ${(response.message ?? []).join(' ')}`.trim()
    );
  }
  const byId = new Map((response.Results?.series ?? []).map((s) => [s.seriesID, s.data ?? []]));

  const series = getIndustriesForCountry('us').map((industry) => {
    const id = industry.us!.cesSeriesId;
    // BLS answers REQUEST_SUCCEEDED and just omits a series ID it doesn't know
    const data = byId.get(id);
    if (!data) {
      throw new Error(`BLS response is missing series ${id}.`);
    }
    const history = data
      .map(({ year, period, value }) => {
        const monthIndex = /^M(0[1-9]|1[0-2])$/.test(period ?? '')
          ? Number(period!.slice(1)) - 1
          : -1;
        const weekly = Number.parseFloat(value ?? '');
        return monthIndex === -1 || !year || !Number.isFinite(weekly)
          ? null
          : { month: toMonth(year, monthIndex), average: Math.round(weekly * WEEKS_PER_YEAR) };
      })
      .filter((point): point is HistoryPoint => point !== null)
      .sort((a, b) => a.month.localeCompare(b.month))
      .slice(-HISTORY_MONTHS);
    return { industry, history };
  });
  validate(series, US_RANGE);
  return series;
};

const fetchUsSeries = async (now: Date): Promise<Series[]> => {
  const { blsApiKey } = useRuntimeConfig();
  if (!blsApiKey) {
    throw new Error('BLS API key is not configured.');
  }
  const year = now.getUTCFullYear();
  const response = await $fetch<BlsResponse>(BLS_URL, {
    method: 'POST',
    body: {
      seriesid: getIndustriesForCountry('us').map((industry) => industry.us!.cesSeriesId),
      startyear: String(year - 3),
      endyear: String(year),
      registrationkey: blsApiKey
    }
  });
  return parseBlsResponse(response);
};

// ---------- Shared ----------

const SOURCES = {
  gb: { source: 'ons_awe', seasonallyAdjusted: false },
  us: { source: 'bls_ces', seasonallyAdjusted: true }
} as const;

/**
 * market_jobs_cache docs per industry for one country: distinct searches (title, location,
 * type, contract), not raw search volume. Drives the chart's default industries.
 */
export const countCategoryLookups = (
  docs: { categoryTag?: string; searchParams?: { country?: string } }[],
  country: IndustryCountry
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const { categoryTag, searchParams } of docs) {
    const docCountry = searchParams?.country?.toLowerCase();
    if (categoryTag && categoryTag !== 'unknown' && docCountry === country) {
      counts.set(categoryTag, (counts.get(categoryTag) ?? 0) + 1);
    }
  }
  return counts;
};

const syncCountry = async (
  country: IndustryCountry,
  fetchSeries: () => Promise<Series[]>,
  lookups: () => Promise<Map<string, number>>,
  { force = false, now = new Date() }: SyncOptions
): Promise<SourceResult> => {
  const db = useAdminFirestore();
  const metaRef = db.collection(TRENDS_META_COLLECTION).doc(country);
  try {
    const series = await fetchSeries();
    const latestMonth = newestMonth(series);
    const meta = (await metaRef.get()).data();

    if (!force && meta?.latestMonth === latestMonth && meta?.industryCount === series.length) {
      await metaRef.set({ lastCheckedAt: now, lastError: null }, { merge: true });
      return { country, status: 'ok', skipped: true, latestMonth, industryCount: series.length };
    }

    const counts = await lookups();
    const batch = db.batch();
    for (const { industry, history } of series) {
      batch.set(db.collection(TRENDS_COLLECTION).doc(`${country}_${industry.tag}`), {
        country,
        categoryTag: industry.tag,
        label: industry.label,
        ...(country === 'gb'
          ? { sicSection: industry.uk!.sicSection }
          : { naicsLabel: industry.us!.naicsLabel }),
        history,
        lookupCount: counts.get(industry.tag) ?? 0,
        updatedAt: now
      });
    }
    batch.set(metaRef, {
      ...SOURCES[country],
      country,
      latestMonth,
      industryCount: series.length,
      lastSyncedAt: now,
      lastCheckedAt: now,
      lastError: null
    });
    await batch.commit();
    return { country, status: 'ok', skipped: false, latestMonth, industryCount: series.length };
  } catch (error) {
    const message = errorMessage(error);
    try {
      await metaRef.set({ lastError: message, lastCheckedAt: now }, { merge: true });
    } catch (writeError) {
      // eslint-disable-next-line no-console -- the run still reports the source failure
      console.error(
        `[industry-trends] could not record the ${country} failure:`,
        errorMessage(writeError)
      );
    }
    return { country, status: 'error', error: message };
  }
};

// Read lazily, once per run, and only when a country has something to write
const lookupLoader = (): ((country: IndustryCountry) => Promise<Map<string, number>>) => {
  let docs: Promise<{ categoryTag?: string; searchParams?: { country?: string } }[]> | undefined;
  return async (country) => {
    docs ??= useAdminFirestore()
      .collection(MARKET_JOBS_CACHE)
      .select('categoryTag', 'searchParams')
      .get()
      .then((snap) => snap.docs.map((doc) => doc.data()));
    return countCategoryLookups(await docs, country);
  };
};

const usFetcher = (options: SyncOptions) => (): Promise<Series[]> =>
  fetchUsSeries(options.now ?? new Date());

export const syncUkIndustryTrends = (options: SyncOptions = {}): Promise<SourceResult> => {
  const lookups = lookupLoader();
  return syncCountry('gb', fetchUkSeries, () => lookups('gb'), options);
};

export const syncUsIndustryTrends = (options: SyncOptions = {}): Promise<SourceResult> => {
  const lookups = lookupLoader();
  return syncCountry('us', usFetcher(options), () => lookups('us'), options);
};

/**
 * Both countries, independently (design D3's allSettled semantics): each sync catches its own
 * failure and reports it as a result, so one failing never stops or rolls back the other. Shared
 * by the daily cron and the admin button.
 */
export const runIndustryTrendsSync = async (
  options: SyncOptions = {}
): Promise<IndustryTrendsSyncSummary> => {
  const lookups = lookupLoader();
  const results = await Promise.all([
    syncCountry('gb', fetchUkSeries, () => lookups('gb'), options),
    syncCountry('us', usFetcher(options), () => lookups('us'), options)
  ]);

  const wrote = results.some((result) => result.status === 'ok' && !result.skipped);
  if (wrote) {
    try {
      // Otherwise the public endpoint serves its pre-sync snapshot for up to 24h
      await invalidateIndustryTrendsCache();
    } catch (error) {
      // eslint-disable-next-line no-console -- the data is written; a stale cache self-heals
      console.error('[industry-trends] cache invalidation failed:', errorMessage(error));
    }
  }
  return { results, wrote, failed: results.filter((result) => result.status === 'error').length };
};
