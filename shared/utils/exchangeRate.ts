// cspell:ignore csvdata
// Exchange rates for US accounts (openspec us-accounts-profile, exchange-rates spec). The source is
// the European Central Bank's euro foreign exchange reference rates (Josh, 2026-12-26: free to
// reuse with the ECB cited and any change stated; the Bank of England's spot rates may be
// third-party data). The ECB publishes US dollars and pounds per euro; the dollars-per-pound rate
// is worked out from the two, which is the change the site states wherever it shows one.
// Browser-safe: pure parsing and arithmetic, no fetching.

export const CURRENCIES = ['GBP', 'USD'] as const;
export type Currency = (typeof CURRENCIES)[number];

export const isCurrency = (value: unknown): value is Currency =>
  typeof value === 'string' && (CURRENCIES as readonly string[]).includes(value);

/**
 * An amount in its own currency (openspec us-accounts-profile): formatted by the currency, never
 * the page's locale, so dollars read `$142,000` on the UK site too (en-GB would write
 * `US$142,000`). Whole units unless `fractionDigits` is given, e.g. 4 for a rate (`£0.7828`).
 */
export const formatCurrency = (
  amount: number | null,
  currency: Currency,
  fractionDigits = 0
): string =>
  new Intl.NumberFormat(currency === 'USD' ? 'en-US' : 'en-GB', {
    style: 'currency',
    currency,
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits
  }).format(amount ?? 0);

/** One day's rates: `usdPerGbp` is derived as `usdPerEur / gbpPerEur`, at full precision. */
export type DailyRate = { date: string; usdPerEur: number; gbpPerEur: number; usdPerGbp: number };

/** The rate a figure was converted at, as shown to the user. */
export type RateUsed = { usdPerGbp: number; date: string };

const SERIES: Record<string, 'USD' | 'GBP'> = {
  'EXR.D.USD.EUR.SP00.A': 'USD',
  'EXR.D.GBP.EUR.SP00.A': 'GBP'
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Fields of one CSV line, honouring double quotes (the ECB's titles hold commas). */
export const parseCsvLine = (line: string): string[] => {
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

/**
 * The ECB Data Portal's `format=csvdata` answer for `EXR/D.USD+GBP.EUR.SP00.A`, as one rate per
 * date that has BOTH currencies, oldest first. Throws when the header lacks the columns we read;
 * rows with an unknown series, a malformed date or a value that isn't a positive number are skipped.
 */
export const parseEcbCsv = (csv: string): DailyRate[] => {
  const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '');
  const header = parseCsvLine(lines[0] ?? '');
  const keyAt = header.indexOf('KEY');
  const dateAt = header.indexOf('TIME_PERIOD');
  const valueAt = header.indexOf('OBS_VALUE');
  if (keyAt < 0 || dateAt < 0 || valueAt < 0) {
    throw new Error('Unexpected exchange rate response');
  }
  const byDate = new Map<string, { USD?: number; GBP?: number }>();
  for (const line of lines.slice(1)) {
    const fields = parseCsvLine(line);
    const currency = SERIES[fields[keyAt] ?? ''];
    const date = fields[dateAt] ?? '';
    const value = Number(fields[valueAt]);
    if (!currency || !ISO_DATE.test(date) || !Number.isFinite(value) || value <= 0) {
      continue;
    }
    byDate.set(date, { ...byDate.get(date), [currency]: value });
  }
  return [...byDate.entries()]
    .filter((entry): entry is [string, { USD: number; GBP: number }] =>
      Boolean(entry[1].USD && entry[1].GBP)
    )
    .map(([date, { USD: usd, GBP: gbp }]) => ({
      date,
      usdPerEur: usd,
      gbpPerEur: gbp,
      usdPerGbp: usd / gbp
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
};

/** `amount` in `from` as `to`, at `usdPerGbp` dollars to the pound. Exact; round only on screen. */
export const convertCurrency = (
  amount: number,
  from: Currency,
  to: Currency,
  usdPerGbp: number
): number => {
  if (from === to) {
    return amount;
  }
  return from === 'USD' ? amount / usdPerGbp : amount * usdPerGbp;
};

/** How many `to` one `from` buys (e.g. USD→GBP at 1.2775 is 0.7828: "$1 = £0.7828"). */
export const rateForDisplay = (from: Currency, to: Currency, usdPerGbp: number): number =>
  convertCurrency(1, from, to, usdPerGbp);

/** The most recent rate on or before `date` (ISO), or null. `rates` in any order. */
export const rateOnOrBefore = <T extends { date: string }>(
  rates: readonly T[],
  date: string
): T | null =>
  rates.reduce<T | null>(
    (best, rate) => (rate.date <= date && (!best || rate.date > best.date) ? rate : best),
    null
  );

/** `date` (ISO) moved by `days`. */
export const addDays = (date: string, days: number): string => {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
};

/** Whole calendar days from `from` to `to` (ISO dates). */
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
