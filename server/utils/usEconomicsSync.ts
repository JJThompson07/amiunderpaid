// Refresh of US rent, home values and inflation (openspec us-take-home-living, design Decision 2):
// median gross rent and median home value per state from the Census Bureau's ACS 1-year
// table-based summary files (keyless, pre-flight 0.2), and CPI-U for the nine Census divisions
// from the BLS API (pre-flight 0.3). Like the UK sources, each validates everything it parsed
// before writing, so a changed file fails closed: the last good data stays, and the source's
// metadata doc records a redacted lastError.
import { US_DIVISIONS } from '../../shared/utils/usDivisions';
import { US_STATES, usStateByFips } from '../../shared/utils/usStates';
import { redactCredentials } from '../../shared/utils/sanitize';
import type { SourceResult } from './economicsSync';
import { useAdminFirestore } from './firebase';

export const US_HOUSING_COLLECTION = 'us_state_housing';
export const US_CPI_COLLECTION = 'us_cpi_divisions';
export const US_INDICATORS_COLLECTION = 'us_economic_indicators';

/** The 50 states and DC; fewer than this and the housing source counts as failed. */
export const MIN_US_STATES = 51;
export const MIN_US_CPI_MONTHS = 12;
/** ACS 1-year for year Y comes out in the autumn of Y+1, so look back from last year this far. */
export const ACS_PROBE_YEARS = 3;
/** The division series start in December 2017 (Dec 2017 = 100). */
export const CPI_FIRST_YEAR = 2017;
// BLS v2 answers at most 20 years in one request
const BLS_MAX_YEARS = 20;

export const ACS_TABLES = { rent: 'B25064', homeValue: 'B25077' } as const;
type AcsTable = (typeof ACS_TABLES)[keyof typeof ACS_TABLES];

export const ACS_FILE_URL = (year: number, table: AcsTable): string =>
  `https://www2.census.gov/programs-surveys/acs/summary_file/${year}/table-based-SF/data/1YRData/acsdt1y${year}-${table.toLowerCase()}.dat`;
export const BLS_URL = 'https://api.bls.gov/publicAPI/v2/timeseries/data/';

const STATE_GEO = /^0400000US(\d{2})$/;

const errorMessage = (error: unknown): string =>
  redactCredentials(error instanceof Error ? error.message : String(error));

type UsMetaDoc = 'acs-housing' | 'bls-cpi';

const recordFailure = async (
  source: 'us-housing' | 'us-cpi',
  docId: UsMetaDoc,
  error: unknown
): Promise<SourceResult> => {
  const message = errorMessage(error);
  try {
    await useAdminFirestore()
      .collection(US_INDICATORS_COLLECTION)
      .doc(docId)
      .set({ lastError: message, lastErrorAt: new Date() }, { merge: true });
  } catch (writeError) {
    // eslint-disable-next-line no-console -- the run still reports the source failure
    console.error(`[economics] could not record the ${docId} failure:`, errorMessage(writeError));
  }
  return { source, status: 'error', error: message };
};

// ---------- Census ACS housing ----------

export type UsHousingRecord = {
  stateCode: string;
  fips: string;
  name: string;
  year: number;
  medianGrossRent: number;
  medianHomeValue: number;
};

/**
 * One table-based summary file (`GEO_ID|<table>_E001|<table>_M001`, pipe-delimited) → each
 * state's estimate by FIPS code. Throws when the header isn't the table's.
 */
export const parseAcsTable = (text: string, table: AcsTable): Map<string, number> => {
  const lines = text.split(/\r?\n/);
  const header = (lines[0] ?? '').replace(/^\uFEFF/, '').split('|');
  const geo = header.indexOf('GEO_ID');
  const estimate = header.indexOf(`${table}_E001`);
  if (geo === -1 || estimate === -1) {
    throw new Error(`Census ${table} file header not recognised.`);
  }
  const byFips = new Map<string, number>();
  for (const line of lines.slice(1)) {
    const fields = line.split('|');
    const fips = STATE_GEO.exec(fields[geo] ?? '')?.[1];
    if (fips) {
      byFips.set(fips, Number(fields[estimate]));
    }
  }
  return byFips;
};

/** The two tables joined per state. Throws unless every one of the 51 has positive figures. */
export const buildHousingRecords = (
  rents: Map<string, number>,
  homeValues: Map<string, number>,
  year: number
): UsHousingRecord[] => {
  const records: UsHousingRecord[] = [];
  for (const [fips, rent] of rents) {
    const state = usStateByFips(fips);
    const value = homeValues.get(fips);
    // Puerto Rico (72) is in the files but not one of the places a user can choose
    if (!state || !isPositive(rent) || value === undefined || !isPositive(value)) {
      continue;
    }
    records.push({
      stateCode: state.code,
      fips,
      name: state.name,
      year,
      medianGrossRent: Math.round(rent),
      medianHomeValue: Math.round(value)
    });
  }
  if (records.length < MIN_US_STATES) {
    const have = new Set(records.map((record) => record.stateCode));
    const missing = US_STATES.filter((state) => !have.has(state.code)).map((s) => s.code);
    throw new Error(
      `Census ${year} housing has figures for ${records.length} states (need ${MIN_US_STATES}); missing ${missing.join(', ')}.`
    );
  }
  return records;
};

const isPositive = (value: number): boolean => Number.isFinite(value) && value > 0;

/** `null` when the file isn't published (404); throws on any other failed response. */
const fetchAcsFile = async (year: number, table: AcsTable): Promise<string | null> => {
  const response = await fetch(ACS_FILE_URL(year, table));
  if (response.ok) {
    return response.text();
  }
  await response.body?.cancel();
  if (response.status === 404) {
    return null;
  }
  throw new Error(`Census ${table} request for ${year} failed (HTTP ${response.status}).`);
};

/**
 * The newest year both files are published for: last year, then back one year at a time while
 * the rent file is a 404, at most {@link ACS_PROBE_YEARS} years. Anything but a 404 (a 503, a 429)
 * fails the source, so an outage never replaces newer stored figures with an older year's.
 */
export const findLatestAcsYear = async (
  now: Date = new Date()
): Promise<{ year: number; rents: string; homeValues: string }> => {
  const newest = now.getUTCFullYear() - 1;
  for (let year = newest; year > newest - ACS_PROBE_YEARS; year--) {
    const rents = await fetchAcsFile(year, ACS_TABLES.rent);
    if (rents === null) {
      continue;
    }
    const homeValues = await fetchAcsFile(year, ACS_TABLES.homeValue);
    if (homeValues === null) {
      throw new Error(`Census ${year} has a rent file but no home value file.`);
    }
    return { year, rents, homeValues };
  }
  throw new Error(
    `No Census ACS 1-year housing files published for ${newest - ACS_PROBE_YEARS + 1}–${newest}.`
  );
};

export const syncUsHousing = async (now: Date = new Date()): Promise<SourceResult> => {
  try {
    const files = await findLatestAcsYear(now);
    const records = buildHousingRecords(
      parseAcsTable(files.rents, ACS_TABLES.rent),
      parseAcsTable(files.homeValues, ACS_TABLES.homeValue),
      files.year
    );
    const db = useAdminFirestore();
    const updatedAt = new Date();
    const source = `Census Bureau ACS 1-year ${files.year} (B25064, B25077)`;
    // only after both files validated: a failed parse writes nothing. 51 docs fit one batch.
    const batch = db.batch();
    for (const record of records) {
      batch.set(
        db
          .collection(US_HOUSING_COLLECTION)
          .doc(`${record.stateCode.toLowerCase()}-${record.year}`),
        { ...record, source, updatedAt }
      );
    }
    await batch.commit();
    await db.collection(US_INDICATORS_COLLECTION).doc('acs-housing').set({
      source,
      year: files.year,
      count: records.length,
      updatedAt,
      lastError: null
    });
    return { source: 'us-housing', status: 'ok', month: String(files.year), count: records.length };
  } catch (error) {
    return recordFailure('us-housing', 'acs-housing', error);
  }
};

// ---------- BLS division CPI ----------

export type CpiMonth = { month: string; index: number };

export type UsCpiDoc = {
  divisionId: string;
  divisionName: string;
  seriesId: string;
  states: string[];
  year: number;
  months: CpiMonth[];
};

type BlsResponse = {
  status?: string;
  message?: string[];
  Results?: {
    series?: { seriesID?: string; data?: { year?: string; period?: string; value?: string }[] }[];
  };
};

/**
 * The BLS answer → one doc per division and year, months in order. A month BLS didn't publish
 * (`-`, e.g. October 2025 after the funding lapse) is left out. Throws on a failed request, a
 * missing series, or a series with fewer than {@link MIN_US_CPI_MONTHS} months.
 */
export const parseCpiResponse = (response: BlsResponse): UsCpiDoc[] => {
  if (response.status !== 'REQUEST_SUCCEEDED') {
    throw new Error(
      `BLS request failed: ${response.status ?? 'no status'} ${(response.message ?? []).join(' ')}`.trim()
    );
  }
  const byId = new Map((response.Results?.series ?? []).map((s) => [s.seriesID, s.data ?? []]));
  return US_DIVISIONS.flatMap((division) => {
    // BLS answers REQUEST_SUCCEEDED and just omits a series ID it doesn't know
    const data = byId.get(division.id);
    if (!data) {
      throw new Error(`BLS response is missing series ${division.id}.`);
    }
    const months = data
      .map(({ year, period, value }): CpiMonth | null => {
        // strict, as parseCpih is: a figure with anything after it ('320.5abc') is skipped
        const index = Number(value ?? '');
        // M13 is the annual average, not a month
        return /^\d{4}$/.test(year ?? '') &&
          /^M(0[1-9]|1[0-2])$/.test(period ?? '') &&
          Number.isFinite(index) &&
          index > 0
          ? { month: `${year}-${period!.slice(1)}`, index }
          : null;
      })
      .filter((point): point is CpiMonth => point !== null)
      .sort((a, b) => a.month.localeCompare(b.month));
    if (months.length < MIN_US_CPI_MONTHS) {
      throw new Error(
        `BLS series ${division.id} has ${months.length} usable months (need ${MIN_US_CPI_MONTHS}).`
      );
    }
    const years = [...new Set(months.map((point) => Number(point.month.slice(0, 4))))];
    return years.map((year) => ({
      divisionId: division.id,
      divisionName: division.name,
      seriesId: division.id,
      states: [...division.states],
      year,
      months: months.filter((point) => point.month.startsWith(`${year}-`))
    }));
  });
};

export const syncUsCpi = async (now: Date = new Date()): Promise<SourceResult> => {
  try {
    const { blsApiKey } = useRuntimeConfig();
    if (!blsApiKey) {
      throw new Error('BLS API key is not configured.');
    }
    const endYear = now.getUTCFullYear();
    const response = await $fetch<BlsResponse>(BLS_URL, {
      method: 'POST',
      body: {
        seriesid: US_DIVISIONS.map((division) => division.id),
        startyear: String(Math.max(CPI_FIRST_YEAR, endYear - BLS_MAX_YEARS + 1)),
        endyear: String(endYear),
        registrationkey: blsApiKey
      }
    });
    const docs = parseCpiResponse(response);
    const db = useAdminFirestore();
    const updatedAt = new Date();
    // 9 divisions × about 10 years: well under a batch's 500 writes and its size limit
    const batch = db.batch();
    for (const doc of docs) {
      batch.set(db.collection(US_CPI_COLLECTION).doc(`${doc.seriesId.toLowerCase()}-${doc.year}`), {
        ...doc,
        updatedAt
      });
    }
    await batch.commit();
    const latestMonth = docs.reduce(
      (max, doc) => doc.months.reduce((m, point) => (point.month > m ? point.month : m), max),
      ''
    );
    await db.collection(US_INDICATORS_COLLECTION).doc('bls-cpi').set({
      source: 'BLS CPI-U, all items, Census divisions, not seasonally adjusted (Dec 2017 = 100)',
      latestMonth,
      count: US_DIVISIONS.length,
      updatedAt,
      lastError: null
    });
    return { source: 'us-cpi', status: 'ok', month: latestMonth, count: US_DIVISIONS.length };
  } catch (error) {
    return recordFailure('us-cpi', 'bls-cpi', error);
  }
};
