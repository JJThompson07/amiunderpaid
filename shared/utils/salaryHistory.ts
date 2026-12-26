import type { Currency } from './exchangeRate';
import type { ConsumerAccountProfile } from './consumerAccount';
import type { ConfirmedCvProfile } from './cvConfirm';
import { normalizeConsumerSalary } from './consumerAccount';
import { parseYearMonth } from './experienceBand';

/**
 * Salary history and the "Update your salary" nudge (openspec dashboard-history, Phase 4b).
 * Pure: shared by the server (which records and dismisses) and the dashboard (which decides
 * whether to show the strip).
 */

/** Entries kept per account; the oldest go first past this. */
export const SALARY_HISTORY_MAX_KEEP = 100;
/** A salary this many calendar months old is due an update. */
export const SALARY_NUDGE_MONTHS = 12;
/** The doc id of the one entry made for an account that saved a salary before 4b. */
export const SALARY_HISTORY_BACKFILL_ID = 'backfill';

export const SALARY_HISTORY_SOURCES = [
  'onboarding',
  'settings',
  'nudge',
  'unchanged',
  'backfill',
  'previous'
] as const;
export type SalaryHistorySource = (typeof SALARY_HISTORY_SOURCES)[number];

export type SalaryHistoryEntry = {
  id: string;
  /** Whole units of `currency` a year: what the user was paid. */
  amount: number;
  /** The currency `amount` is in; an entry without one is pounds (openspec us-accounts-profile). */
  currency?: Currency;
  /**
   * Saved while paid in another currency than the home one: the gross the user confirmed in the
   * home currency then, and the ECB-derived rate (US dollars per pound) and its date.
   */
  homeAmount?: number;
  homeCurrency?: Currency;
  fxUsdPerGbp?: number;
  fxRateDate?: string;
  /** ISO-8601 UTC. */
  date: string;
  source: SalaryHistorySource;
  /**
   * The career profile's current role when the salary was saved, or null when there was no
   * career profile or it had no current role. Never the typed job title: a CV words the same job
   * differently, which would read as a new role.
   */
  roleTitle: string | null;
};

export type SalaryNudgeReason = 'role' | 'year';

/** A dismissed nudge, kept on the account so it holds on every device until the next trigger. */
export type SalaryNudgeDismissal = {
  reason: SalaryNudgeReason;
  /** The normalised new role dismissed, or null when the role hadn't changed. */
  roleTitle: string | null;
  /** The latest entry's date when dismissed: a new entry ends the dismissal. */
  lastEntryDate: string;
  /** Whole 12-month periods since that entry when dismissed. */
  yearCycle: number;
  dismissedAt: string;
};

/**
 * An entry as the account sees it now (openspec us-accounts-profile): its amount in the home
 * currency, converted when it was paid in another one, with the rate used (the confirmed figure's
 * own rate when it was saved for this home currency, else the ECB-derived rate on its day).
 */
export type SalaryHistoryEntryView = SalaryHistoryEntry & {
  homeAmount: number;
  converted: boolean;
  rateUsed: { usdPerGbp: number; date: string } | null;
};

/** What `GET /api/account/salary-history` returns: entries newest first. */
export type SalaryHistoryResponse = {
  entries: SalaryHistoryEntryView[];
  /** The currency `homeAmount` is in: where the user lives. */
  homeCurrency: Currency;
  dismissal: SalaryNudgeDismissal | null;
};

/**
 * An earlier salary added from "Your pay vs prices" (openspec money-and-place): dated the 1st of
 * `month` (`YYYY-MM`), which must be before the latest entry's month. It never changes the
 * account's current salary.
 */
export type PreviousSalaryRequest = { action: 'previous'; salary: number; month: string };

/** What `POST /api/account/salary-history` takes. */
/**
 * `salary` is what they're paid, in the account's pay currency. Paid in another currency than the
 * home one, a save carries `confirmHomeSalary`: the gross in the home currency the user confirmed
 * (openspec us-accounts-profile), never a converted figure saved for them.
 */
export type SalaryHistoryWriteRequest =
  | { action: 'save'; salary: number; confirmHomeSalary?: number }
  | { action: 'unchanged' }
  | PreviousSalaryRequest;

const YEAR_MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** A `YYYY-MM` month from 1900-01 to 9999-12, or null. */
export const parseSalaryMonth = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const match = YEAR_MONTH.exec(value);
  return match && Number(match[1]) >= 1900 ? value : null;
};

/**
 * What `POST /api/account/salary-history` returns. A save or "unchanged" ends any dismissal
 * (null); an earlier salary (openspec money-and-place) leaves it as it was.
 */
export type SalaryHistoryWriteResponse = {
  profile: ConsumerAccountProfile;
  entries: SalaryHistoryEntryView[];
  homeCurrency: Currency;
  dismissal: SalaryNudgeDismissal | null;
};

/** What `POST /api/account/salary-nudge/dismiss` returns. */
export type SalaryNudgeDismissResponse = { dismissal: SalaryNudgeDismissal | null };

export type SalaryNudge =
  | { due: false }
  | {
      due: true;
      reason: SalaryNudgeReason;
      currentSalary: number;
      /** The career profile's new current role, when that's the reason. */
      newRoleTitle: string | null;
      yearCycle: number;
      lastEntryDate: string;
    };

/** A role title made comparable: trimmed, single-spaced, lower case. */
export const normalizeRoleTitle = (value: string | null): string | null => {
  const text = value?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '';
  return text ? text : null;
};

/**
 * The career profile's current role: one ending `present`, full-time before part-time, then the
 * latest start, then the earlier in the list. Null when there's no profile or no current role.
 */
export const currentRoleTitleOf = (
  profile: ConfirmedCvProfile | null,
  now: Date = new Date()
): string | null => {
  const current = (profile?.roles ?? [])
    .map((role, index) => ({ role, index, start: parseYearMonth(role.start, 'start', now) }))
    .filter(({ role }) => role.end?.trim().toLowerCase() === 'present' && role.title.trim());
  if (current.length === 0) {
    return null;
  }
  current.sort(
    (a, b) =>
      Number(a.role.partTime) - Number(b.role.partTime) ||
      (b.start ?? -Infinity) - (a.start ?? -Infinity) ||
      a.index - b.index
  );
  return current[0]!.role.title.trim();
};

/**
 * Whole calendar months from `fromIso` to `now` (UTC). A day past the end of a shorter month
 * counts at that month's last day, so 29 Feb to 28 Feb a year on is 12 months.
 */
export const monthsElapsedUtc = (fromIso: string, now: Date): number => {
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime())) {
    return 0;
  }
  let months =
    (now.getUTCFullYear() - from.getUTCFullYear()) * 12 + now.getUTCMonth() - from.getUTCMonth();
  const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  if (now.getUTCDate() < Math.min(from.getUTCDate(), lastDay)) {
    months -= 1;
  }
  return Math.max(0, months);
};

/**
 * Whether "Update your salary" is due: the latest salary is 12+ months old, or the career
 * profile's current role differs from the one recorded with that salary. A new role is the reason
 * shown when both apply. A matching dismissal hides it until a new role, a new 12-month period or
 * a new salary entry.
 */
export const evaluateSalaryNudge = ({
  latestEntry,
  latestProfile,
  now,
  dismissal
}: {
  latestEntry: SalaryHistoryEntry | null;
  latestProfile: ConfirmedCvProfile | null;
  now: Date;
  dismissal: SalaryNudgeDismissal | null;
}): SalaryNudge => {
  if (!latestEntry) {
    return { due: false };
  }
  const currentRole = normalizeRoleTitle(currentRoleTitleOf(latestProfile, now));
  const recordedRole = normalizeRoleTitle(latestEntry.roleTitle);
  const roleChanged = currentRole !== null && recordedRole !== null && currentRole !== recordedRole;
  const yearCycle = Math.floor(monthsElapsedUtc(latestEntry.date, now) / SALARY_NUDGE_MONTHS);
  if (!roleChanged && yearCycle < 1) {
    return { due: false };
  }
  const dismissed =
    dismissal !== null &&
    dismissal.lastEntryDate === latestEntry.date &&
    (!roleChanged || dismissal.roleTitle === currentRole) &&
    yearCycle <= dismissal.yearCycle;
  if (dismissed) {
    return { due: false };
  }
  return {
    due: true,
    reason: roleChanged ? 'role' : 'year',
    currentSalary: latestEntry.amount,
    newRoleTitle: roleChanged ? currentRoleTitleOf(latestProfile, now) : null,
    yearCycle,
    lastEntryDate: latestEntry.date
  };
};

/** The dismissal to store for a due nudge. */
export const dismissalFor = (
  nudge: Extract<SalaryNudge, { due: true }>,
  dismissedAt: string
): SalaryNudgeDismissal => ({
  reason: nudge.reason,
  roleTitle: normalizeRoleTitle(nudge.newRoleTitle),
  lastEntryDate: nudge.lastEntryDate,
  yearCycle: nudge.yearCycle,
  dismissedAt
});

/** A `POST /api/account/salary-history` body, or null when it isn't one. */
export const parseSalaryHistoryWriteRequest = (body: unknown): SalaryHistoryWriteRequest | null => {
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const { action, salary } = body as { action?: unknown; salary?: unknown };
  if (action === 'unchanged') {
    return { action };
  }
  if (action === 'save') {
    const pounds = normalizeConsumerSalary(salary);
    const { confirmHomeSalary } = body as { confirmHomeSalary?: unknown };
    if (pounds === null) {
      return null;
    }
    if (confirmHomeSalary === undefined) {
      return { action, salary: pounds };
    }
    const home = normalizeConsumerSalary(confirmHomeSalary);
    return home === null ? null : { action, salary: pounds, confirmHomeSalary: home };
  }
  if (action === 'previous') {
    const pounds = normalizeConsumerSalary(salary);
    const month = parseSalaryMonth((body as { month?: unknown }).month);
    return pounds === null || month === null ? null : { action, salary: pounds, month };
  }
  return null;
};

/** Entries newest first: by date, then id, so the order never depends on the store. */
export const sortSalaryEntries = (entries: SalaryHistoryEntry[]): SalaryHistoryEntry[] =>
  [...entries].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
