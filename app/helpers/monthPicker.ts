// The month picker's grid (AmIInputMonth): twelve months of one year, each with its
// `YYYY-MM` value, short name, and whether it's outside the allowed range or picked.

const YEAR_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

export type MonthCell = {
  value: string;
  label: string;
  disabled: boolean;
  selected: boolean;
};

export type MonthBounds = {
  /** The earliest month allowed, `YYYY-MM`, or empty for none. */
  min?: string;
  /** The latest month allowed, `YYYY-MM`, or empty for none. */
  max?: string;
};

/** `YYYY-MM` for a year and a 1-based month. */
export const yearMonth = (year: number, month: number): string =>
  `${year}-${String(month).padStart(2, '0')}`;

/** The year of a `YYYY-MM` value, or null when it isn't one. */
export const yearOf = (value: string | null | undefined): number | null => {
  const match = YEAR_MONTH.exec(value ?? '');
  return match ? Number(match[1]) : null;
};

// `YYYY-MM` strings sort in date order, so bounds compare as text
const inBounds = (value: string, { min, max }: MonthBounds): boolean =>
  !(min && YEAR_MONTH.test(min) && value < min) && !(max && YEAR_MONTH.test(max) && value > max);

/** The twelve months of `year`, in order, for the picker's grid. */
export const monthGrid = (
  year: number,
  selected: string,
  bounds: MonthBounds,
  locale: string
): MonthCell[] =>
  Array.from({ length: 12 }, (_, index) => {
    const value = yearMonth(year, index + 1);
    return {
      value,
      label: new Date(Date.UTC(year, index, 1)).toLocaleDateString(locale, {
        month: 'short',
        timeZone: 'UTC'
      }),
      disabled: !inBounds(value, bounds),
      selected: value === selected
    };
  });

/** Whether the year after (`1`) or before (`-1`) still has a month that can be picked. */
export const canStepYear = (year: number, step: 1 | -1, bounds: MonthBounds): boolean => {
  const next = year + step;
  return step === 1
    ? !(bounds.max && YEAR_MONTH.test(bounds.max) && yearMonth(next, 1) > bounds.max)
    : !(bounds.min && YEAR_MONTH.test(bounds.min) && yearMonth(next, 12) < bounds.min);
};

/**
 * The year the picker opens on: the picked month's, else the latest allowed one's (so an
 * earlier-salary picker opens next to the newest salary), else this year, kept within the
 * allowed years so it never opens on one where nothing can be picked.
 */
export const startYear = (selected: string, bounds: MonthBounds, today: Date): number => {
  const year = yearOf(selected) ?? yearOf(bounds.max) ?? today.getUTCFullYear();
  const minYear = yearOf(bounds.min);
  const maxYear = yearOf(bounds.max);
  if (minYear !== null && year < minYear) {
    return minYear;
  }
  return maxYear !== null && year > maxYear ? maxYear : year;
};
