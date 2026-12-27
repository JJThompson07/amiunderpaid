// Display helpers for "How far your pay goes" (openspec money-and-place). The server returns exact
// figures; everything here rounds for display only (Josh, 24 Dec 2026), never -0.
import {
  displayNumber,
  displayPct,
  displayPounds,
  type MoneyAndPlaceSummary,
  type PayVsPrices
} from '~~/shared/utils/moneyAndPlace';
import { formatCurrency } from './utility';

type Translate = (key: string, params?: Record<string, unknown>) => string;

const YEAR_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** `2025-03` as `Mar 2025` (short) or `March 2025` (long), in the page's locale. */
export const formatYearMonth = (
  month: string,
  locale: string,
  style: 'short' | 'long' = 'short'
): string => {
  const match = YEAR_MONTH.exec(month);
  if (!match) {
    return '';
  }
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1)).toLocaleDateString(locale, {
    month: style,
    year: 'numeric',
    timeZone: 'UTC'
  });
};

/**
 * Money rounded to `step` for display: `£3,350`, `£56,100`, or in dollars on a US reading
 * (openspec us-take-home-living): `$7,731`.
 */
export const formatMoney = (value: number, step = 1, currency: 'GBP' | 'USD' = 'GBP'): string =>
  formatCurrency(displayPounds(value, step), currency);

/** Previous-period money: to the nearest £100 from £1,000, else to the pound (as in living.html). */
export const previousMoneyStep = (value: number): number => (value >= 1000 ? 100 : 1);

/** A change in percent with its sign and one decimal: `+2.0%`, `-1.2%`, `0.0%`. */
export const formatSignedPct = (value: number, locale: string): string =>
  `${new Intl.NumberFormat(locale, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
    signDisplay: 'exceptZero'
  }).format(displayNumber(value, 1))}%`;

/** A percentage to one decimal without a sign, for "prices rose 3.4%". */
export const formatPctOne = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    displayNumber(value, 1)
  );

/**
 * How prices moved, for "Prices rose 2.2%" or "Prices fell 0.3%": decided on the figure shown, so
 * a tiny fall that shows as 0.0% still reads as "rose 0.0%", never "fell 0.0%".
 */
export const pricesChange = (value: number, locale: string): { fell: boolean; pct: string } => {
  const shown = displayNumber(value, 1);
  return { fell: shown < 0, pct: formatPctOne(Math.abs(shown), locale) };
};

/** A share of take-home as a whole percentage: `0.4418` → `44`. */
export const formatShare = (fraction: number): string => String(displayPct(fraction));

/** A multiple to one decimal: `6.7`. */
export const formatRatio = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    displayNumber(value, 1)
  );

/** A pension percentage as they entered it, up to 3 decimals: `5` → `5`, `7.456` → `7.456`. */
export const formatPensionPct = (value: number, locale: string): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(displayNumber(value, 3));

/**
 * Salary months that had no published prices, each with the month used in its place (US CPI for
 * October 2025, openspec us-take-home-living), for a note under "Your pay vs prices".
 */
export const missingPriceMonths = (pay: PayVsPrices): { requested: string; used: string }[] => {
  if (pay.status === 'ready') {
    return [
      ...(pay.startMonthSubstituted
        ? [{ requested: pay.previous.month, used: pay.cpihStartMonth }]
        : []),
      ...(pay.endMonthSubstituted ? [{ requested: pay.latest.month, used: pay.cpihEndMonth }] : [])
    ];
  }
  if (pay.status === 'no_rise' && pay.sinceMonthSubstituted) {
    return [{ requested: pay.sinceMonth, used: pay.cpihStartMonth }];
  }
  return [];
};

const KEY = 'account.money.summary';

/**
 * The one-line summary from its parts: pay and rent joined by "and" or "though", then the
 * inflation, no-rise or house-price sentence. Null when there's nothing to say. A US reading
 * says "across the US", and its house sentence has no lender guide (`withinGuide: null`).
 */
export const summaryText = (
  summary: MoneyAndPlaceSummary,
  t: Translate,
  locale: string,
  country: 'uk' | 'usa' = 'uk'
): string | null => {
  const sentences: string[] = [];
  const { pay, rent, connector, trailing } = summary;
  const payClause = pay
    ? t(`${KEY}.pay.${pay.comparison}`, {
        where: pay.national
          ? t(`${KEY}.${country === 'usa' ? 'across-us' : 'across-uk'}`)
          : t(`${KEY}.in-region`, { region: pay.workRegion })
      })
    : null;
  const pct = rent ? formatShare(rent.share) : '';
  if (payClause && rent) {
    const rentClause = t(`${KEY}.rent.${rent.withinGuide ? 'within' : 'over'}`, { pct });
    sentences.push(t(`${KEY}.both-${connector}`, { pay: payClause, rent: rentClause }));
  } else if (payClause) {
    sentences.push(t(`${KEY}.pay-only`, { pay: payClause }));
  } else if (rent) {
    sentences.push(t(`${KEY}.rent-only.${rent.withinGuide ? 'within' : 'over'}`, { pct }));
  }
  if (trailing?.kind === 'inflation') {
    sentences.push(t(`${KEY}.inflation.${trailing.verdict}`));
  } else if (trailing?.kind === 'no_rise') {
    sentences.push(
      t(`${KEY}.no-rise`, {
        month: formatYearMonth(trailing.sinceMonth, locale, 'long'),
        pct: formatPctOne(trailing.cpihChangePct, locale)
      })
    );
  } else if (trailing?.kind === 'house') {
    sentences.push(
      t(
        `${KEY}.house.${trailing.withinGuide === null ? 'home-value' : trailing.withinGuide ? 'within' : 'over'}`,
        {
          ratio: formatRatio(trailing.ratio, locale)
        }
      )
    );
  }
  return sentences.length ? sentences.join(' ') : null;
};
