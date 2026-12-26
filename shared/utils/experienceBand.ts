// The experience band (openspec cv-confirm-form): effective years in the current line of work,
// worked out from a career profile's roles. Pure and deterministic, so the browser's live preview
// and the server's authoritative save run exactly the same sums. The server is the one that counts:
// it fetches the transfer factors itself and never trusts a band the browser sends.

import { MAX_TRANSFER, MIN_TRANSFER } from './skills';
import { isAnySocCode } from './consumerAccount';

export const EXPERIENCE_BANDS = ['junior', 'intermediate', 'senior', 'veteran'] as const;
export type ExperienceBand = (typeof EXPERIENCE_BANDS)[number];

/** Effective years at which each band starts (user-login-feature.md, "Experience band"). */
export const EXPERIENCE_BAND_THRESHOLDS = { intermediate: 3, senior: 6, veteran: 10 } as const;

export type ExperienceBandRoleInput = {
  start: string | null;
  end: string | null;
  partTime: boolean;
  socCode: string | null;
};

export type ExperienceBandInput = {
  roles: readonly ExperienceBandRoleInput[];
  /** Transfer factor from each other SOC code to the current one, as `getTransferFactorForSocs` gives it. */
  transferFactors: Readonly<Record<string, number>>;
  /** The account profile's matched role, used when no dated role has a SOC code. */
  fallbackSocCode: string | null;
};

export type ExperienceBandRoleBreakdown = {
  /** Calendar months the role's dates cover, before overlaps are taken out. */
  months: number;
  /** Months this role is the one counted for (overlapping months count once). */
  countedMonths: number;
  /** 1 for the current line of work, else the transfer factor (0.1–0.5). */
  fieldMultiplier: number;
  /** `fieldMultiplier`, halved for part-time. */
  monthlyWeight: number;
  currentLine: boolean;
  /** No usable start or end date, or the end comes before the start: counts nothing. */
  missingDates: boolean;
};

export type ExperienceBandResult = {
  band: ExperienceBand;
  /** Rounded to one decimal place for display; the band uses the unrounded value. */
  effectiveYears: number;
  currentSoc: string | null;
  /** Months covered by more than one role. */
  overlapMonths: number;
  roles: ExperienceBandRoleBreakdown[];
};

const YEAR_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;
const YEAR = /^\d{4}$/;

/** Months since year 0, so two dates subtract to a month count. */
const monthIndex = (date: Date): number => date.getUTCFullYear() * 12 + date.getUTCMonth();

/**
 * A profile date as a month index, or null when it can't be read. `YYYY` alone is January on a
 * start and December on an end; `"present"` (end only) is today's month. Nothing after today's
 * month counts, so an end in the future is capped at today.
 */
export const parseYearMonth = (
  value: string | null,
  edge: 'start' | 'end',
  now: Date = new Date()
): number | null => {
  if (value === null) {
    return null;
  }
  const today = monthIndex(now);
  const text = value.trim().toLowerCase();
  if (text === 'present') {
    return edge === 'end' ? today : null;
  }
  const full = YEAR_MONTH.exec(text);
  if (full) {
    const month = Number(full[1]) * 12 + Number(full[2]) - 1;
    return edge === 'end' ? Math.min(month, today) : month;
  }
  if (YEAR.test(text)) {
    const year = Number(text);
    return edge === 'start' ? year * 12 : Math.min(year * 12 + 11, today);
  }
  return null;
};

type DatedRole = { index: number; first: number; last: number };

const datedRange = (role: ExperienceBandRoleInput, index: number, now: Date): DatedRole | null => {
  const first = parseYearMonth(role.start, 'start', now);
  const last = parseYearMonth(role.end, 'end', now);
  if (first === null || last === null || first > last) {
    return null;
  }
  return { index, first, last };
};

// a UK or US job group code (openspec us-accounts-profile)
const validSoc = (soc: string | null): string | null => (isAnySocCode(soc) ? soc : null);

/**
 * The latest of these dated roles: the one that ends latest, a later start breaking a tie, then the
 * earlier role on the form.
 */
const latestOf = (dated: readonly (DatedRole | null)[]): DatedRole | null => {
  let best: DatedRole | null = null;
  for (const range of dated) {
    if (
      range !== null &&
      (best === null ||
        range.last > best.last ||
        (range.last === best.last && range.first > best.first))
    ) {
      best = range;
    }
  }
  return best;
};

/**
 * The role the form tags "Most recent": the latest role with valid dates, by the same rule the
 * current line of work uses, matched or not. -1 when no role has valid dates.
 */
export const latestDatedRoleIndex = (
  roles: readonly ExperienceBandRoleInput[],
  now: Date = new Date()
): number => latestOf(roles.map((role, index) => datedRange(role, index, now)))?.index ?? -1;

/**
 * The current line of work: the SOC code of the latest dated role that has one (see latestOf),
 * else the account profile's.
 */
const currentSocOf = (
  roles: readonly ExperienceBandRoleInput[],
  dated: readonly (DatedRole | null)[],
  fallbackSocCode: string | null
): string | null => {
  const best = latestOf(
    dated.map((range) =>
      range !== null && validSoc(roles[range.index]!.socCode) !== null ? range : null
    )
  );
  return best ? roles[best.index]!.socCode : validSoc(fallbackSocCode);
};

// Weights in whole units: 200 is a full month in the current line of work. Transfer factors have two
// decimal places and part-time halves them, so every weight is a whole number of units and the
// totals add up exactly, with no 2.9999… landing on the wrong side of a band boundary.
const FULL_UNITS = 200;

const clampFactor = (factor: number | undefined): number => {
  const value = typeof factor === 'number' && Number.isFinite(factor) ? factor : MIN_TRANSFER;
  return Math.round(Math.min(Math.max(value, MIN_TRANSFER), MAX_TRANSFER) * 100) / 100;
};

const bandFor = (years: number): ExperienceBand => {
  if (years >= EXPERIENCE_BAND_THRESHOLDS.veteran) {
    return 'veteran';
  }
  if (years >= EXPERIENCE_BAND_THRESHOLDS.senior) {
    return 'senior';
  }
  if (years >= EXPERIENCE_BAND_THRESHOLDS.intermediate) {
    return 'intermediate';
  }
  return 'junior';
};

/**
 * Effective years = months in the current line of work, plus other months times their transfer
 * factor; part-time counts at half; a month two roles share counts once, under whichever role
 * counts for more there (the current line of work first on a tie, then the earlier role).
 */
export const calculateExperienceBand = (
  input: ExperienceBandInput,
  now: Date = new Date()
): ExperienceBandResult => {
  const { roles } = input;
  const dated = roles.map((role, index) => datedRange(role, index, now));
  const currentSoc = currentSocOf(roles, dated, input.fallbackSocCode);

  const weights = roles.map((role) => {
    const soc = validSoc(role.socCode);
    const currentLine = soc !== null && soc === currentSoc;
    const fieldMultiplier = currentLine
      ? 1
      : clampFactor(soc ? input.transferFactors[soc] : undefined);
    const units = Math.round(fieldMultiplier * 100) * (role.partTime ? 1 : 2);
    return { currentLine, fieldMultiplier, units };
  });

  const winner = new Map<number, number>();
  const coverCount = new Map<number, number>();
  for (const range of dated) {
    if (range === null) {
      continue;
    }
    for (let month = range.first; month <= range.last; month++) {
      coverCount.set(month, (coverCount.get(month) ?? 0) + 1);
      const held = winner.get(month);
      if (held === undefined || beats(weights[range.index]!, weights[held]!)) {
        winner.set(month, range.index);
      }
    }
  }

  const countedMonths = roles.map(() => 0);
  let totalUnits = 0;
  for (const index of winner.values()) {
    countedMonths[index]! += 1;
    totalUnits += weights[index]!.units;
  }
  let overlapMonths = 0;
  for (const count of coverCount.values()) {
    if (count > 1) {
      overlapMonths += 1;
    }
  }

  const rawYears = totalUnits / FULL_UNITS / 12;
  return {
    band: bandFor(rawYears),
    effectiveYears: Math.round(rawYears * 10) / 10,
    currentSoc,
    overlapMonths,
    roles: roles.map((_, index) => {
      const range = dated[index];
      const weight = weights[index]!;
      return {
        months: range ? range.last - range.first + 1 : 0,
        countedMonths: countedMonths[index]!,
        fieldMultiplier: weight.fieldMultiplier,
        monthlyWeight: weight.units / FULL_UNITS,
        currentLine: weight.currentLine,
        missingDates: range === null
      };
    })
  };
};

type Weight = { currentLine: boolean; units: number };

/** Whether a later role takes a shared month from the one holding it (earlier roles win ties). */
const beats = (challenger: Weight, holder: Weight): boolean =>
  challenger.units > holder.units ||
  (challenger.units === holder.units && challenger.currentLine && !holder.currentLine);
