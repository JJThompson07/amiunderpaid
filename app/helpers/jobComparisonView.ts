// The job card's four figures (openspec jobs-and-salary-pages, living.html screen 4): the monthly
// take-home difference in a coloured band, then Pay, After rent and Against typical pay. The server
// sends exact figures; this rounds them to the pound for display only (as 9a does), and the colour
// follows the rounded figure, so a few pence either way reads as £0, never "-£0".
import type { AdvertComparison, ComparisonReason } from '~~/shared/utils/jobComparison';
import { displayPounds } from '~~/shared/utils/moneyAndPlace';
import { formatPounds } from './utility';

type Translate = (key: string, params?: Record<string, unknown>) => string;

export type FigureTone = 'positive' | 'negative' | 'neutral' | 'missing';

export type CardFigure = {
  key: 'pay' | 'after-rent' | 'typical';
  label: string;
  /** `+£310`, `−£260`, `£0`, or `–` when there's no figure. */
  value: string;
  /** `a year` / `a month`; empty with no figure. */
  unit: string;
  note: string;
  tone: FigureTone;
};

export type CardFigures = {
  band: { value: string; unit: string; tone: Exclude<FigureTone, 'missing'> };
  rows: CardFigure[];
};

const KEY = 'card.role.compare';

const toneOf = (rounded: number): Exclude<FigureTone, 'missing'> =>
  rounded > 0 ? 'positive' : rounded < 0 ? 'negative' : 'neutral';

/** A difference to the pound with its sign: `+£310`, `−£140` (a true minus sign), `£0`. */
export const formatSignedPounds = (value: number): string => {
  const rounded = displayPounds(value);
  const amount = formatPounds(Math.abs(rounded));
  return rounded > 0 ? `+${amount}` : rounded < 0 ? `\u2212${amount}` : amount;
};

const reasonNote = (t: Translate, reason: ComparisonReason | null): string =>
  t(`${KEY}.reason.${reason ?? 'no_figure'}`);

const figure = (
  t: Translate,
  key: CardFigure['key'],
  value: number | null,
  unit: 'year' | 'month',
  note: string
): CardFigure => {
  if (value === null) {
    return { key, label: t(`${KEY}.${key}`), value: '–', unit: '', note, tone: 'missing' };
  }
  return {
    key,
    label: t(`${KEY}.${key}`),
    value: formatSignedPounds(value),
    unit: t(`${KEY}.per-${unit}`),
    note,
    tone: toneOf(displayPounds(value))
  };
};

/** The card's band and three rows for one advert, in the page's words. */
export const advertCardFigures = (comparison: AdvertComparison, t: Translate): CardFigures => {
  const salary = comparison.advertPay - comparison.payDiffAnnual;
  const afterRentNote =
    comparison.afterRentDiffMonthly === null
      ? reasonNote(t, comparison.afterRentReason)
      : comparison.isMove
        ? t(`${KEY}.after-rent-move`, { region: comparison.regionName })
        : t(`${KEY}.after-rent-same`);
  let typicalNote: string;
  if (comparison.typicalDiffAnnual === null || comparison.typicalAnnual === null) {
    typicalNote = reasonNote(t, comparison.typicalReason);
  } else if (comparison.typicalNational) {
    typicalNote = t(`${KEY}.typical-uk`, {
      amount: formatPounds(displayPounds(comparison.typicalAnnual))
    });
  } else {
    typicalNote = t(`${KEY}.typical-in`, {
      amount: formatPounds(displayPounds(comparison.typicalAnnual)),
      region: comparison.typicalRegionName
    });
  }
  const typical = figure(
    t,
    'typical',
    comparison.typicalAnnual === null ? null : comparison.typicalDiffAnnual,
    'year',
    typicalNote
  );
  if (typical.tone === 'neutral') {
    // the design's words for an advert paying exactly the typical figure
    typical.value = t(`${KEY}.same-typical`);
    typical.unit = '';
  }
  return {
    band: {
      value: formatSignedPounds(comparison.takeHomeDiffMonthly),
      unit: t(`${KEY}.take-home`),
      tone: toneOf(displayPounds(comparison.takeHomeDiffMonthly))
    },
    rows: [
      figure(
        t,
        'pay',
        comparison.payDiffAnnual,
        'year',
        t(`${KEY}.pay-note`, { salary: formatPounds(displayPounds(salary)) })
      ),
      figure(t, 'after-rent', comparison.afterRentDiffMonthly, 'month', afterRentNote),
      typical
    ]
  };
};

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
