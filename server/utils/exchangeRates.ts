// cspell:ignore csvdata eurofxref upserts
// Exchange rates for US accounts (openspec us-accounts-profile, exchange-rates spec; design
// Decision 4): the ECB's euro reference rates for USD and GBP, stored per day in
// `ecb_exchange_rates` (server-only, CODE_STANDARDS §7) with `usdPerGbp` derived from the two.
// A daily cron keeps the store current; lookups read the store, fetch a missing window on demand,
// and fall back to a stored rate up to 7 days old if the ECB can't be reached. No user data is
// ever sent: the request carries only the series and dates.
import { redactCredentials } from '../../shared/utils/sanitize';
import { addDays, daysBetween, parseEcbCsv, rateOnOrBefore } from '../../shared/utils/exchangeRate';
import type { DailyRate, RateUsed } from '../../shared/utils/exchangeRate';
import { useAdminFirestore } from './firebase';

export const EXCHANGE_RATES_COLLECTION = 'ecb_exchange_rates';
export const FALLBACK_MAX_DAYS = 7;
export const SYNC_WINDOW_DAYS = 30;
export const LOOKUP_WINDOW_DAYS = 14;
export const FETCH_TIMEOUT_MS = 5_000;
export const RATE_CACHE_TTL_MS = 60 * 60 * 1000;
export const RATE_CACHE_MAX_ENTRIES = 200;
// the ECB publishes at about 16:00 CET (15:00 UTC in winter, 14:00 in summer); after 16:00 UTC
// today's rate is there in either
const PUBLISHED_BY_UTC_HOUR = 16;

export const ecbUrl = (start: string, end: string): string =>
  `https://data-api.ecb.europa.eu/service/data/EXR/D.USD+GBP.EUR.SP00.A?startPeriod=${start}&endPeriod=${end}&format=csvdata`;

export const rateDocId = (date: string): string => `eurofxref-${date}`;

export type StoredRate = DailyRate & { source: 'ECB'; updatedAt: string };

const unavailable = (): Error =>
  createError({ statusCode: 503, statusMessage: 'Exchange rate data temporarily unavailable.' });

const cache = new Map<string, { value: RateUsed; expiresAt: number }>();

/** Test hook. */
export const clearExchangeRateCache = (): void => {
  cache.clear();
};

const remember = (key: string, value: RateUsed, now: number): void => {
  cache.delete(key);
  cache.set(key, { value, expiresAt: now + RATE_CACHE_TTL_MS });
  while (cache.size > RATE_CACHE_MAX_ENTRIES) {
    cache.delete(cache.keys().next().value as string);
  }
};

/** The weekday on or before `date` (ISO): the day the ECB would have published for it. */
const weekdayOnOrBefore = (date: string): string => {
  let day = date;
  while ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) {
    day = addDays(day, -1);
  }
  return day;
};

/** Today's date (UTC) and the newest date the ECB should have published by `now` (weekdays). */
export const expectedLatestDate = (now: Date): string => {
  const today = now.toISOString().slice(0, 10);
  // back over the weekend; holidays are found out by the fetch returning nothing newer
  return weekdayOnOrBefore(now.getUTCHours() >= PUBLISHED_BY_UTC_HOUR ? today : addDays(today, -1));
};

/** The ECB's rates for `start`..`end`. Throws on any failure (network, status, timeout, shape). */
export const fetchEcbRates = async (start: string, end: string): Promise<DailyRate[]> => {
  const csv = await $fetch<string>(ecbUrl(start, end), {
    responseType: 'text',
    timeout: FETCH_TIMEOUT_MS,
    retry: 0
  });
  return parseEcbCsv(csv);
};

/** Upserts each day under its deterministic id; other days are left alone. */
export const storeRates = async (rates: readonly DailyRate[], now: Date): Promise<void> => {
  if (!rates.length) {
    return;
  }
  const db = useAdminFirestore();
  const batch = db.batch();
  for (const rate of rates) {
    const doc: StoredRate = { ...rate, source: 'ECB', updatedAt: now.toISOString() };
    batch.set(db.collection(EXCHANGE_RATES_COLLECTION).doc(rateDocId(rate.date)), doc);
  }
  await batch.commit();
};

const toRateUsed = (rate: Pick<DailyRate, 'usdPerGbp' | 'date'>): RateUsed => ({
  usdPerGbp: rate.usdPerGbp,
  date: rate.date
});

/** The newest stored rate on or before `date`, or null. */
export const readStoredRate = async (date: string): Promise<RateUsed | null> => {
  const snap = await useAdminFirestore()
    .collection(EXCHANGE_RATES_COLLECTION)
    .where('date', '<=', date)
    .orderBy('date', 'desc')
    .limit(1)
    .get();
  const data = snap.docs[0]?.data() as Partial<StoredRate> | undefined;
  return data && typeof data.date === 'string' && typeof data.usdPerGbp === 'number'
    ? toRateUsed({ date: data.date, usdPerGbp: data.usdPerGbp })
    : null;
};

/**
 * The rate for `date` (ISO): the newest published rate on or before it, so a weekend or holiday
 * takes the last working day's. Reads the store, fetching from the ECB when the store is behind;
 * if the ECB fails, a stored rate up to 7 days old is used (its own date is returned, so the page
 * shows it). Otherwise an opaque 503.
 */
export const getExchangeRateForDate = async (
  date: string,
  now: Date = new Date()
): Promise<RateUsed> => {
  const cached = cache.get(date);
  if (cached && cached.expiresAt > now.getTime()) {
    return cached.value;
  }
  const expected = expectedLatestDate(now);
  const stored = await readStoredRate(date);
  const isPast = date < expected;
  // a past date is covered once the store has its weekday (a weekend takes Friday's); an older
  // stored rate for a weekday means a fetch, which also finds a holiday (and is then cached)
  if (stored && stored.date >= (isPast ? weekdayOnOrBefore(date) : expected)) {
    remember(date, stored, now.getTime());
    return stored;
  }

  let best: RateUsed | null = null;
  try {
    const end = isPast ? date : expected;
    const fetched = await fetchEcbRates(addDays(end, -LOOKUP_WINDOW_DAYS), end);
    await storeRates(fetched, now);
    const fresh = rateOnOrBefore(fetched, date);
    best = fresh && (!stored || fresh.date >= stored.date) ? toRateUsed(fresh) : stored;
  } catch (error) {
    // eslint-disable-next-line no-console -- the provider's failure, never the request's data
    console.warn(
      'Exchange rate fetch failed; using the stored rate if recent',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    best = stored;
  }
  if (!best || daysBetween(best.date, date) > FALLBACK_MAX_DAYS) {
    throw unavailable();
  }
  remember(date, best, now.getTime());
  return best;
};

/** Today's rate (see getExchangeRateForDate). */
export const getLatestExchangeRate = (now: Date = new Date()): Promise<RateUsed> =>
  getExchangeRateForDate(now.toISOString().slice(0, 10), now);

export type ExchangeRateSyncSummary = { count: number; latest: string | null };

/** The cron's run: the last 30 days fetched and stored. Throws on failure. */
export const syncExchangeRates = async (
  now: Date = new Date()
): Promise<ExchangeRateSyncSummary> => {
  const end = now.toISOString().slice(0, 10);
  const rates = await fetchEcbRates(addDays(end, -SYNC_WINDOW_DAYS), end);
  if (!rates.length) {
    throw new Error('No exchange rates in the response');
  }
  await storeRates(rates, now);
  clearExchangeRateCache();
  return { count: rates.length, latest: rates[rates.length - 1]!.date };
};
