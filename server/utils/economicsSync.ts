// Monthly refresh of UK inflation (CPIH) and private rents (PIPR) from the ONS (openspec
// uk-geo-economics-ingestion, design D4), and house prices from HM Land Registry's UK HPI
// (openspec amiunderpaid-seo-funnel, design D1). The US sources are in `usEconomicsSync.ts` and
// run alongside (openspec us-take-home-living). Each source validates its parsed data before writing
// anything, so a changed ONS format fails closed: the last good data stays, and the source's
// metadata doc records a redacted lastError.
import * as XLSX from 'xlsx';
import { redactCredentials } from '~~/shared/utils/sanitize';
import { syncUsCpi, syncUsHousing } from './usEconomicsSync';
import { useAdminFirestore } from './firebase';

export const CPIH_URL =
  'https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/l522/mm23/data';
export const RENTS_PAGE_URL =
  'https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics';
const ONS_ORIGIN = 'https://www.ons.gov.uk';

export const INDICATORS_COLLECTION = 'uk_economic_indicators';
export const RENTS_COLLECTION = 'uk_rents';
export const HOUSE_PRICES_COLLECTION = 'uk_house_prices';

export const HPI_FILE_URL = (month: string): string =>
  `https://publicdata.landregistry.gov.uk/market-trend-data/house-price-index-data/UK-HPI-full-file-${month}.csv`;

// Shape checks (design D4): fewer than this and the source counts as failed
export const MIN_CPIH_MONTHS = 12;
export const MIN_RENT_AREAS = 300;
export const MIN_HOUSE_PRICE_AREAS = 300;
// The current month and the 4 before it (Land Registry publishes about 2 months behind)
export const HPI_PROBE_MONTHS = 5;
export const HPI_MAX_AGE_MONTHS = 6;
const BATCH_SIZE = 500;

export type CpihPoint = { month: string; index: number };

export type UkEconomicsSource = 'cpih' | 'rents' | 'house-prices';
/** US sources (openspec us-take-home-living): their metadata is in `us_economic_indicators`. */
export type UsEconomicsSource = 'us-housing' | 'us-cpi';
export type EconomicsSource = UkEconomicsSource | UsEconomicsSource;

export type SourceResult =
  | { source: EconomicsSource; status: 'ok'; month: string; count: number }
  | { source: EconomicsSource; status: 'error'; error: string };

export type RentRecord = {
  gss: string;
  name: string;
  month: string;
  average: number;
  annualChangePct: number | null;
};

export type HousePriceRecord = {
  gss: string;
  name: string;
  /** YYYY-MM */
  month: string;
  averagePrice: number;
};

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december'
];

const GSS_CODE = /^[EKNSW]\d{8}$/;

const errorMessage = (error: unknown): string =>
  redactCredentials(error instanceof Error ? error.message : String(error));

const toMonth = (year: number, monthIndex: number): string =>
  `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

const latestMonth = (records: { month: string }[]): string =>
  records.reduce((max, record) => (record.month > max ? record.month : max), '');

const round1 = (value: number): number => Math.round(value * 10) / 10;

// ---------- CPIH ----------

type CpihJson = { months?: { year?: string; month?: string; value?: string }[] };

/** ONS L522 `months[]` (all strings) → chronological points. Throws when the shape is wrong. */
export const parseCpih = (json: CpihJson): CpihPoint[] => {
  const points = (json.months ?? [])
    .map((row): CpihPoint | null => {
      const monthIndex = MONTHS.indexOf(String(row.month ?? '').toLowerCase());
      const year = Number(row.year);
      const index = Number(row.value);
      return monthIndex === -1 || !Number.isInteger(year) || !Number.isFinite(index) || index <= 0
        ? null
        : { month: toMonth(year, monthIndex), index };
    })
    .filter((point): point is CpihPoint => point !== null)
    .sort((a, b) => a.month.localeCompare(b.month));
  if (points.length < MIN_CPIH_MONTHS) {
    throw new Error(`CPIH series has ${points.length} usable months (need ${MIN_CPIH_MONTHS}).`);
  }
  return points;
};

/** % change from the same month a year earlier, or null when that month is missing. */
export const annualChange = (points: CpihPoint[]): number | null => {
  const latest = points[points.length - 1]!;
  const [year, month] = latest.month.split('-');
  const yearAgo = points.find((point) => point.month === `${Number(year) - 1}-${month}`);
  return yearAgo ? round1((latest.index / yearAgo.index - 1) * 100) : null;
};

const recordFailure = async (docId: UkEconomicsSource, error: unknown): Promise<SourceResult> => {
  const message = errorMessage(error);
  try {
    await useAdminFirestore()
      .collection(INDICATORS_COLLECTION)
      .doc(docId)
      .set({ lastError: message, lastErrorAt: new Date() }, { merge: true });
  } catch (writeError) {
    // eslint-disable-next-line no-console -- the run still reports the source failure
    console.error(`[economics] could not record the ${docId} failure:`, errorMessage(writeError));
  }
  return { source: docId, status: 'error', error: message };
};

export const syncCpih = async (): Promise<SourceResult> => {
  try {
    const points = parseCpih(await $fetch<CpihJson>(CPIH_URL, { responseType: 'json' }));
    const latest = points[points.length - 1]!;
    await useAdminFirestore()
      .collection(INDICATORS_COLLECTION)
      .doc('cpih')
      .set({
        source: 'ONS CPIH index (L522, MM23), 2015=100',
        latest,
        annualChangePct: annualChange(points),
        // the whole series back to 1988 (about 470 points, ~15 KB): "Your pay vs prices"
        // (openspec money-and-place) compares salaries from any year, and it's already fetched
        series: points,
        updatedAt: new Date(),
        lastError: null
      });
    return { source: 'cpih', status: 'ok', month: latest.month, count: points.length };
  } catch (error) {
    return recordFailure('cpih', error);
  }
};

// ---------- Private rents ----------

// "/file?uri=…/18november2026/priceindexofprivaterentsukmonthlypricestatistics10.xlsx": the
// filename's suffix changes per release, so the newest link is chosen by its release folder date
export const findLatestRentsLink = (html: string): string => {
  const links = [
    ...html.matchAll(/href="(\/file\?uri=[^"]+?\/(\d{1,2})([a-z]+)(\d{4})\/[^"]+\.xlsx)"/g)
  ]
    .map(([, href, day, month, year]) => ({
      href: href!,
      monthIndex: MONTHS.indexOf(month!),
      day,
      year
    }))
    .filter((link) => link.monthIndex !== -1)
    .map((link) => ({
      href: link.href,
      date: Number(link.year) * 10000 + (link.monthIndex + 1) * 100 + Number(link.day)
    }));
  if (links.length === 0) {
    throw new Error('No private rents workbook link found on the dataset page.');
  }
  const newest = links.reduce((best, link) => (link.date > best.date ? link : best));
  return `${ONS_ORIGIN}${newest.href}`;
};

type Cell = string | number | null | undefined;

/**
 * PIPR "Table 1" → each area's newest month with a published rent. Northern Ireland lags by two
 * months (`[x]`), so it keeps an older month rather than disappearing. Throws below the minimum.
 */
export const parseRents = (data: ArrayBuffer): RentRecord[] => {
  const workbook = XLSX.read(data, {
    type: 'array',
    dense: true,
    cellFormula: false,
    cellHTML: false,
    cellText: false
  });
  const sheet = workbook.Sheets['Table 1'];
  if (!sheet) {
    throw new Error('Private rents workbook has no "Table 1" sheet.');
  }
  const rows = XLSX.utils.sheet_to_json<Cell[]>(sheet, { header: 1 });
  const headerIndex = rows.slice(0, 10).findIndex((row) => row?.includes('Area code'));
  const header = rows[headerIndex] ?? [];
  const col = {
    time: header.indexOf('Time period'),
    code: header.indexOf('Area code'),
    name: header.indexOf('Area name'),
    rent: header.indexOf('Rental price'),
    annual: header.indexOf('Annual change')
  };
  if (headerIndex === -1 || Object.values(col).some((index) => index === -1)) {
    throw new Error('Private rents workbook header not recognised.');
  }

  const newest = new Map<string, RentRecord>();
  for (const row of rows.slice(headerIndex + 1)) {
    const gss = String(row?.[col.code] ?? '').trim();
    const serial = row?.[col.time];
    const rent = row?.[col.rent];
    if (
      !GSS_CODE.test(gss) ||
      typeof serial !== 'number' ||
      typeof rent !== 'number' ||
      !Number.isFinite(rent) ||
      rent <= 0
    ) {
      continue;
    }
    const date = XLSX.SSF.parse_date_code(serial);
    const month = toMonth(date.y, date.m - 1);
    const existing = newest.get(gss);
    if (!existing || month > existing.month) {
      const annual = row[col.annual];
      newest.set(gss, {
        gss,
        name: String(row[col.name] ?? '').trim(),
        month,
        average: Math.round(rent),
        annualChangePct:
          typeof annual === 'number' && Number.isFinite(annual) ? round1(annual) : null
      });
    }
  }

  const records = [...newest.values()];
  if (records.length < MIN_RENT_AREAS) {
    throw new Error(`Private rents parsed ${records.length} areas (need ${MIN_RENT_AREAS}).`);
  }
  return records;
};

export const syncRents = async (): Promise<SourceResult> => {
  try {
    const link = findLatestRentsLink(
      await $fetch<string>(RENTS_PAGE_URL, { responseType: 'text' })
    );
    const records = parseRents(await $fetch<ArrayBuffer>(link, { responseType: 'arrayBuffer' }));
    const db = useAdminFirestore();
    const updatedAt = new Date();
    // only after the whole file validated: a failed parse writes nothing
    for (let i = 0; i < records.length; i += BATCH_SIZE) {
      const batch = db.batch();
      for (const record of records.slice(i, i + BATCH_SIZE)) {
        batch.set(db.collection(RENTS_COLLECTION).doc(record.gss), { ...record, updatedAt });
      }
      await batch.commit();
    }
    const month = latestMonth(records);
    await db.collection(INDICATORS_COLLECTION).doc('rents').set({
      source: 'ONS Price Index of Private Rents (PIPR)',
      file: link,
      month,
      count: records.length,
      updatedAt,
      lastError: null
    });
    return { source: 'rents', status: 'ok', month, count: records.length };
  } catch (error) {
    return recordFailure('rents', error);
  }
};

// ---------- House prices (UK HPI) ----------

const monthsBefore = (now: Date, count: number): string => {
  const total = now.getUTCFullYear() * 12 + now.getUTCMonth() - count;
  return toMonth(Math.floor(total / 12), total % 12);
};

/**
 * The newest published full file: the current month, then up to 4 months back while each is a
 * 404. Returns the response so its body can be streamed; throws on any other failed response or
 * when none of them exists.
 */
export const findLatestHpiFile = async (
  now: Date = new Date()
): Promise<{ month: string; url: string; body: ReadableStream<Uint8Array> }> => {
  for (let back = 0; back < HPI_PROBE_MONTHS; back++) {
    const month = monthsBefore(now, back);
    const url = HPI_FILE_URL(month);
    const response = await fetch(url);
    if (response.ok && response.body) {
      return { month, url, body: response.body };
    }
    await response.body?.cancel();
    // Only "not published yet" steps back a month. Anything else (a 503, a 429) fails the
    // source, so an outage never replaces newer stored prices with an older month's
    if (response.status !== 404) {
      throw new Error(`UK HPI request for ${month} failed (HTTP ${response.status}).`);
    }
  }
  throw new Error(`No UK HPI file published in the last ${HPI_PROBE_MONTHS} months.`);
};

/** Splits one CSV line, honouring double-quoted fields (no embedded newlines in this file). */
export const splitCsvLine = (line: string): string[] => {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quoted) {
      if (char === '"' && line[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === ',') {
      fields.push(field);
      field = '';
    } else {
      field += char;
    }
  }
  fields.push(field);
  return fields;
};

/** `DD/MM/YYYY` → `YYYY-MM-DD`, or null. A raw string compare of the former isn't chronological. */
export const isoDate = (value: string): string | null => {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value.trim());
  return match ? `${match[3]}-${match[2]}-${match[1]}` : null;
};

/**
 * Yields each line of a byte stream, carrying partial lines across chunk boundaries. The decoder
 * runs in streaming mode, so a multi-byte character split between chunks is held until complete.
 */
async function* streamLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let carry = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        carry += decoder.decode();
        break;
      }
      const parts = (carry + decoder.decode(value, { stream: true })).split('\n');
      carry = parts.pop()!;
      for (const part of parts) {
        yield part.replace(/\r$/, '');
      }
    }
    if (carry) {
      yield carry.replace(/\r$/, '');
    }
  } finally {
    // A caller that stops early (e.g. an unrecognised header) must not leave the ~35 MB
    // response open and locked until the socket times out
    await reader.cancel().catch(() => undefined);
  }
}

/**
 * The UK HPI full file → the newest row per area, without the shape checks. Columns are found by
 * header name; throws only when the header isn't recognised.
 */
export const readHousePrices = async (
  body: ReadableStream<Uint8Array>
): Promise<HousePriceRecord[]> => {
  const newest = new Map<string, { date: string; record: HousePriceRecord }>();
  let col: { date: number; code: number; name: number; price: number } | null = null;

  for await (const line of streamLines(body)) {
    if (!line.trim()) {
      continue;
    }
    const fields = splitCsvLine(line);
    if (!col) {
      const header = fields.map((field) => field.replace(/^\uFEFF/, '').trim());
      col = {
        date: header.indexOf('Date'),
        code: header.indexOf('AreaCode'),
        name: header.indexOf('RegionName'),
        price: header.indexOf('AveragePrice')
      };
      if (Object.values(col).some((index) => index === -1)) {
        throw new Error('UK HPI file header not recognised.');
      }
      continue;
    }
    const gss = (fields[col.code] ?? '').trim();
    const date = isoDate(fields[col.date] ?? '');
    const price = Number(fields[col.price]);
    if (!GSS_CODE.test(gss) || !date || !Number.isFinite(price) || price <= 0) {
      continue;
    }
    const existing = newest.get(gss);
    if (!existing || date > existing.date) {
      newest.set(gss, {
        date,
        record: {
          gss,
          name: (fields[col.name] ?? '').trim(),
          month: date.slice(0, 7),
          averagePrice: Math.round(price)
        }
      });
    }
  }

  return [...newest.values()].map((entry) => entry.record);
};

/** {@link readHousePrices}, then the shape checks: too few areas or a stale newest month throws. */
export const parseHousePrices = async (
  body: ReadableStream<Uint8Array>,
  now: Date = new Date()
): Promise<HousePriceRecord[]> => {
  const records = await readHousePrices(body);
  if (records.length < MIN_HOUSE_PRICE_AREAS) {
    throw new Error(`UK HPI parsed ${records.length} areas (need ${MIN_HOUSE_PRICE_AREAS}).`);
  }
  const month = latestMonth(records);
  if (month < monthsBefore(now, HPI_MAX_AGE_MONTHS)) {
    throw new Error(`UK HPI newest month ${month} is more than ${HPI_MAX_AGE_MONTHS} months old.`);
  }
  return records;
};

export const syncHousePrices = async (now: Date = new Date()): Promise<SourceResult> => {
  try {
    const file = await findLatestHpiFile(now);
    const records = await parseHousePrices(file.body, now);
    const db = useAdminFirestore();
    const updatedAt = new Date();
    // only after the whole file validated: a failed parse writes nothing
    for (let i = 0; i < records.length; i += BATCH_SIZE) {
      const batch = db.batch();
      for (const record of records.slice(i, i + BATCH_SIZE)) {
        batch.set(db.collection(HOUSE_PRICES_COLLECTION).doc(record.gss), {
          ...record,
          updatedAt
        });
      }
      await batch.commit();
    }
    const month = latestMonth(records);
    await db.collection(INDICATORS_COLLECTION).doc('house-prices').set({
      source: 'HM Land Registry UK House Price Index',
      file: file.url,
      month,
      count: records.length,
      updatedAt,
      lastError: null
    });
    return { source: 'house-prices', status: 'ok', month, count: records.length };
  } catch (error) {
    return recordFailure('house-prices', error);
  }
};

export type EconomicsSyncSummary = { results: SourceResult[]; failed: number };

/**
 * Every source, UK and US, independently: each sync catches its own failure and reports it as a
 * result (design D4's allSettled semantics), so one failing never stops or rolls back another.
 */
export const runEconomicsSync = async (now: Date = new Date()): Promise<EconomicsSyncSummary> => {
  const results = await Promise.all([
    syncCpih(),
    syncRents(),
    syncHousePrices(now),
    syncUsHousing(now),
    syncUsCpi(now)
  ]);
  return { results, failed: results.filter((result) => result.status === 'error').length };
};
