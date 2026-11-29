// Monthly refresh of UK inflation (CPIH) and private rents (PIPR) from the ONS (openspec
// uk-geo-economics-ingestion, design D4). Each source validates its parsed data before writing
// anything, so a changed ONS format fails closed: the last good data stays, and the source's
// metadata doc records a redacted lastError.
import * as XLSX from 'xlsx';
import { useAdminFirestore } from './firebase';

export const CPIH_URL =
  'https://www.ons.gov.uk/economy/inflationandpriceindices/timeseries/l522/mm23/data';
export const RENTS_PAGE_URL =
  'https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics';
const ONS_ORIGIN = 'https://www.ons.gov.uk';

export const INDICATORS_COLLECTION = 'uk_economic_indicators';
export const RENTS_COLLECTION = 'uk_rents';

// Shape checks (design D4): fewer than this and the source counts as failed
export const MIN_CPIH_MONTHS = 12;
export const MIN_RENT_AREAS = 300;
const CPIH_SERIES_MONTHS = 25;
const BATCH_SIZE = 500;

export type CpihPoint = { month: string; index: number };

export type SourceResult =
  | { source: 'cpih' | 'rents'; status: 'ok'; month: string; count: number }
  | { source: 'cpih' | 'rents'; status: 'error'; error: string };

export type RentRecord = {
  gss: string;
  name: string;
  month: string;
  average: number;
  annualChangePct: number | null;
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

/** Credential-shaped query params never reach logs, emails or Firestore (CODE_STANDARDS §9.6). */
export const redactCredentials = (message: string): string =>
  message.replace(/\b(app_id|app_key|api_key|apikey|key|token)=[^&"\s]+/gi, '$1=REDACTED');

const errorMessage = (error: unknown): string =>
  redactCredentials(error instanceof Error ? error.message : String(error));

const toMonth = (year: number, monthIndex: number): string =>
  `${year}-${String(monthIndex + 1).padStart(2, '0')}`;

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
      return monthIndex === -1 || !Number.isInteger(year) || !(index > 0)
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

const recordFailure = async (docId: 'cpih' | 'rents', error: unknown): Promise<SourceResult> => {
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
        series: points.slice(-CPIH_SERIES_MONTHS),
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
        annualChangePct: typeof annual === 'number' ? round1(annual) : null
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
    const month = records.reduce((max, record) => (record.month > max ? record.month : max), '');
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

export type EconomicsSyncSummary = { results: SourceResult[]; failed: number };

/**
 * Both sources, independently: each sync catches its own failure and reports it as a result
 * (design D4's allSettled semantics), so one failing never stops or rolls back the other.
 */
export const runEconomicsSync = async (): Promise<EconomicsSyncSummary> => {
  const results = await Promise.all([syncCpih(), syncRents()]);
  return { results, failed: results.filter((result) => result.status === 'error').length };
};
