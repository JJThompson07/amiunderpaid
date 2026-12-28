// The job card's four figures (openspec jobs-and-salary-pages, living.html screen 4): the monthly
// take-home difference in a coloured band, then Pay, After rent and Against typical pay. The server
// sends exact figures, in the currency of where the user lives (us-job-comparisons); this rounds
// them to the whole pound or dollar for display only (as 9a does), and the colour follows the
// rounded figure, so a few pence either way reads as £0, never "-£0".
import { type Currency, rateForDisplay, type RateUsed } from '~~/shared/utils/exchangeRate';
import type { AdvertComparison, ComparisonReason } from '~~/shared/utils/jobComparison';
import { displayNumber, displayPounds } from '~~/shared/utils/moneyAndPlace';
import { formatCurrency, formatShortDate } from './utility';

type Translate = (key: string, params?: Record<string, unknown>) => string;

export type FigureTone = 'positive' | 'negative' | 'neutral' | 'missing';

export type CardFigure = {
  key: 'pay' | 'after-rent' | 'typical';
  label: string;
  /** `+£310`, `−$260`, `£0`, or `–` when there's no figure. */
  value: string;
  /** `a year` / `a month`; empty with no figure. */
  unit: string;
  note: string;
  tone: FigureTone;
};

export type CardFigures = {
  /** `reason` says why there's no take-home figure (tone `missing`); null otherwise. */
  band: { value: string; unit: string; tone: FigureTone; reason: string | null };
  rows: CardFigure[];
  /** `From $25 an hour, full-time` for an hourly advert (compared as full-time); null otherwise. */
  hourlyNote: string | null;
};

const KEY = 'card.role.compare';

const toneOf = (rounded: number): Exclude<FigureTone, 'missing'> =>
  rounded > 0 ? 'positive' : rounded < 0 ? 'negative' : 'neutral';

/**
 * A difference to the whole pound or dollar with its sign: `+£310`, `−$140` (a true minus sign),
 * `£0`.
 */
export const formatSignedCurrency = (value: number, currency: Currency): string => {
  const rounded = displayPounds(value);
  const amount = formatCurrency(Math.abs(rounded), currency);
  return rounded > 0 ? `+${amount}` : rounded < 0 ? `\u2212${amount}` : amount;
};

/** A whole figure in its currency, for a note: `£58,000`, `$142,000`. */
const whole = (value: number, currency: Currency): string =>
  formatCurrency(displayPounds(value), currency);

/** An hourly rate: whole when it is (`$25`), to the cent when it isn't (`$25.50`). */
const hourly = (rate: number, currency: Currency): string => {
  const cents = displayNumber(rate, 2);
  return formatCurrency(cents, currency, Number.isInteger(cents) ? 0 : 2);
};

const reasonNote = (
  t: Translate,
  reason: ComparisonReason | null,
  comparison: AdvertComparison
): string =>
  t(
    `${KEY}.reason.${
      reason === 'unplaced' && comparison.advertCountry === 'usa'
        ? 'unplaced_us'
        : (reason ?? 'no_figure')
    }`
  );

const figure = (
  t: Translate,
  key: CardFigure['key'],
  value: number | null,
  unit: 'year' | 'month',
  note: string,
  currency: Currency
): CardFigure => {
  if (value === null) {
    return { key, label: t(`${KEY}.${key}`), value: '–', unit: '', note, tone: 'missing' };
  }
  return {
    key,
    label: t(`${KEY}.${key}`),
    value: formatSignedCurrency(value, currency),
    unit: t(`${KEY}.per-${unit}`),
    note,
    tone: toneOf(displayPounds(value))
  };
};

/** The card's band and three rows for one advert, in the page's words. */
export const advertCardFigures = (comparison: AdvertComparison, t: Translate): CardFigures => {
  const currency = comparison.homeCurrency;
  const salary = comparison.advertPay - comparison.payDiffAnnual;
  const afterRentNote =
    comparison.afterRentDiffMonthly === null
      ? reasonNote(t, comparison.afterRentReason, comparison)
      : comparison.isMove
        ? t(`${KEY}.after-rent-move`, { region: comparison.regionName })
        : t(`${KEY}.after-rent-same`);
  let typicalNote: string;
  if (comparison.typicalDiffAnnual === null || comparison.typicalAnnual === null) {
    typicalNote = reasonNote(t, comparison.typicalReason, comparison);
  } else if (comparison.typicalNational) {
    typicalNote = t(`${KEY}.${comparison.advertCountry === 'usa' ? 'typical-us' : 'typical-uk'}`, {
      amount: whole(comparison.typicalAnnual, currency)
    });
  } else {
    typicalNote = t(`${KEY}.typical-in`, {
      amount: whole(comparison.typicalAnnual, currency),
      region: comparison.typicalRegionName
    });
  }
  const typical = figure(
    t,
    'typical',
    comparison.typicalAnnual === null ? null : comparison.typicalDiffAnnual,
    'year',
    typicalNote,
    currency
  );
  if (typical.tone === 'neutral') {
    // the design's words for an advert paying exactly the typical figure
    typical.value = t(`${KEY}.same-typical`);
    typical.unit = '';
  }
  const takeHome = comparison.takeHomeDiffMonthly;
  return {
    band:
      takeHome === null
        ? {
            value: '–',
            unit: t(`${KEY}.take-home`),
            tone: 'missing',
            reason: reasonNote(t, comparison.takeHomeReason, comparison)
          }
        : {
            value: formatSignedCurrency(takeHome, currency),
            unit: t(`${KEY}.take-home`),
            tone: toneOf(displayPounds(takeHome)),
            reason: null
          },
    rows: [
      figure(
        t,
        'pay',
        comparison.payDiffAnnual,
        'year',
        t(`${KEY}.pay-note`, { salary: whole(salary, currency) }),
        currency
      ),
      figure(t, 'after-rent', comparison.afterRentDiffMonthly, 'month', afterRentNote, currency),
      typical
    ],
    hourlyNote:
      comparison.hourlyRate === null
        ? null
        : t(`${KEY}.hourly-note`, {
            rate: hourly(comparison.hourlyRate, comparison.advertCurrency)
          })
  };
};

/**
 * The line under converted adverts (us-job-comparisons): the ECB is named with the rate and its
 * date, and that the dollar/pound rate is worked out from its euro rates (the ECB's reuse terms;
 * openspec exchange-rates). The job summary and the salary page's job cards both show it.
 */
export const advertRateLine = (
  rate: RateUsed,
  from: Currency,
  to: Currency,
  t: Translate,
  locale: string
): string =>
  t('sections.jobs.compared.rate', {
    rateLine: `${formatCurrency(1, from)} = ${formatCurrency(rateForDisplay(from, to, rate.usdPerGbp), to, 4)}`,
    date: formatShortDate(`${rate.date}T00:00:00Z`, locale, { timeZone: 'UTC' })
  });

/** The most a typed salary may be, as the comparison endpoint allows. */
const MAX_TYPED_SALARY = 10_000_000;

/**
 * A salary typed with "Try another figure": `£65,000`, `65000` and `65k` all mean 65,000 in the
 * page's currency, and on a US page `$65,000` does too. Null for anything that isn't a positive
 * figure up to 10m.
 */
export const parseTypedSalary = (input: string): number | null => {
  // a pound or dollar sign: the bar takes a figure in the page's currency (us-take-home-living)
  const text = input.replace(/[£$,\s]/g, '').toLowerCase();
  if (!text) {
    return null;
  }
  const value = text.endsWith('k') ? Number(text.slice(0, -1)) * 1000 : Number(text);
  return Number.isFinite(value) && value > 0 && value <= MAX_TYPED_SALARY
    ? Math.round(value)
    : null;
};
