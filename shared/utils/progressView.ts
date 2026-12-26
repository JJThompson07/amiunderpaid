import type { CvScoreReason, CvScoreStatus } from './cvScore';
import type {
  SalaryHistoryEntry,
  SalaryHistoryEntryView,
  SalaryHistorySource
} from './salaryHistory';
import type { Currency } from './exchangeRate';
import type { CvVersion } from './cvConfirm';
import type { ReportListItem, ReportToolId } from './reports';
import type { SavedCv } from './cvUpload';
import { fullCvScore } from './cvScore';
import { parseYearMonth } from './experienceBand';

/**
 * What `/account/progress` and the dashboard's progress card show (openspec dashboard-history):
 * chart points, the career timeline and the history list, worked out from data the pages already
 * load. Pure; the components only translate and draw.
 */

/** History items shown at first, and added per "Show older". */
export const HISTORY_PAGE_SIZE = 5;

/** Reasons that point at one role and become a tip beside it on the timeline. */
const ROLE_TIP_CODES = new Set([
  'achievements_role_no_results',
  'achievements_role_no_numbers',
  'timeline_missing_dates'
]);

const MONTH_YEAR = new Intl.DateTimeFormat('en-GB', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC'
});
const DAY_MONTH_YEAR = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC'
});

/** "14 Dec 2026" for a `YYYY-MM-DD` day or ISO date (UTC), or '' when it can't be read. */
export const dayMonthYearLabel = (iso: string): string => {
  const date = new Date(iso.length === 10 ? `${iso}T00:00:00.000Z` : iso);
  return Number.isNaN(date.getTime()) ? '' : DAY_MONTH_YEAR.format(date);
};

/** "Mar 2025" for an ISO date (UTC), or '' when it can't be read. */
export const monthYearLabel = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : MONTH_YEAR.format(date);
};

const CURRENCY_SYMBOL: Record<Currency, string> = { GBP: '£', USD: '$' };

/**
 * "£54k" or "$142k" for whole thousands, otherwise "£54,500" (and "£0", never "£0k"). Written the
 * same way in either currency, never by the page's locale (openspec us-accounts-profile).
 */
export const compactCurrency = (amount: number, currency: Currency = 'GBP'): string => {
  const symbol = CURRENCY_SYMBOL[currency];
  return amount !== 0 && amount % 1000 === 0
    ? `${symbol}${(amount / 1000).toLocaleString('en-GB')}k`
    : `${symbol}${amount.toLocaleString('en-GB')}`;
};

/** "+12", "−£1,500" or "0": a change since the first point, signed, formatted by `format`. */
export const formatSignedChange = (change: number, format: (value: number) => string): string =>
  change > 0 ? `+${format(change)}` : change < 0 ? `−${format(-change)}` : format(0);

/** One point as the progress line chart draws it. */
export type ProgressChartPoint = {
  /** Under the point: "Version 2", "Mar 2025". */
  label: string;
  value: number;
  /** Above the point: "42", "£54k". */
  valueLabel: string;
  /** Drawn hollow: a figure converted from another currency (openspec us-accounts-profile). */
  hollow?: boolean;
};
/** A dashed line at the point where the scoring rules changed. */
export type ProgressChartMarker = { index: number; label: string };

export type ScoreChartPoint = {
  version: number;
  total: number;
  rulesVersion: number;
  /** The rules changed since the point before, so the two aren't strictly comparable. */
  rulesChanged: boolean;
};

/** Each scored version, oldest first, with where the scoring rules changed. */
export const cvScoreChartPoints = (versions: CvVersion[]): ScoreChartPoint[] => {
  const scored = versions
    .filter((version) => version.score !== null)
    .sort((a, b) => a.version - b.version);
  return scored.map((version, index) => ({
    version: version.version,
    total: version.score!.total,
    rulesVersion: version.score!.rulesVersion,
    rulesChanged:
      index > 0 && scored[index - 1]!.score!.rulesVersion !== version.score!.rulesVersion
  }));
};

/** The change from the first point to the last, or null with fewer than two points. */
export const scoreChangeSinceFirst = (
  points: ScoreChartPoint[]
): { change: number; fromVersion: number } | null =>
  points.length < 2
    ? null
    : { change: points.at(-1)!.total - points[0]!.total, fromVersion: points[0]!.version };

export type SalaryChartPoint = {
  id: string;
  /** In the home currency: what the chart draws. */
  amount: number;
  /** What they were paid, in `currency` (openspec us-accounts-profile). */
  paidAmount: number;
  currency: Currency;
  /** Paid in another currency than the home one, so `amount` is a converted figure. */
  converted: boolean;
  rateUsed: { usdPerGbp: number; date: string } | null;
  date: string;
  source: SalaryHistorySource;
  /** "£54k" above the point. */
  valueLabel: string;
  /** "Mar 2025" under it, or "14 Dec 2026" when another entry shares the month. */
  dateLabel: string;
};

/**
 * Each salary entry, oldest first, labelled for the chart in the home currency: an entry the
 * server converted (`homeAmount`) is drawn at that figure.
 */
export const salaryChartPoints = (
  entries: (SalaryHistoryEntry & Partial<Omit<SalaryHistoryEntryView, keyof SalaryHistoryEntry>>)[],
  homeCurrency: Currency = 'GBP'
): SalaryChartPoint[] => {
  const sorted = [...entries].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)
  );
  const perMonth = new Map<string, number>();
  for (const entry of sorted) {
    const month = monthYearLabel(entry.date);
    perMonth.set(month, (perMonth.get(month) ?? 0) + 1);
  }
  return sorted.map((entry) => {
    const month = monthYearLabel(entry.date);
    const amount = entry.homeAmount ?? entry.amount;
    return {
      id: entry.id,
      amount,
      paidAmount: entry.amount,
      currency: entry.currency ?? 'GBP',
      converted: entry.converted ?? false,
      rateUsed: entry.rateUsed ?? null,
      date: entry.date,
      source: entry.source,
      valueLabel: compactCurrency(amount, homeCurrency),
      dateLabel: perMonth.get(month)! > 1 ? DAY_MONTH_YEAR.format(new Date(entry.date)) : month
    };
  });
};

/** The change from the first entry to the last, or null with fewer than two. */
export const salaryChangeSinceFirst = (
  points: SalaryChartPoint[]
): { change: number; fromDate: string } | null =>
  points.length < 2
    ? null
    : { change: points.at(-1)!.amount - points[0]!.amount, fromDate: points[0]!.dateLabel };

/** The date labels of "It hasn't changed" confirmations, for the note under the chart. */
export const unchangedConfirmations = (points: SalaryChartPoint[]): string[] =>
  points.filter((point) => point.source === 'unchanged').map((point) => point.dateLabel);

export type TimelineRole = {
  kind: 'role';
  roleIndex: number;
  title: string;
  employer: string | null;
  start: string | null;
  /** null when the role has no end date; `current` says when it's ongoing. */
  end: string | null;
  current: boolean;
  /** Whole months covered, when both ends can be read. */
  months: number | null;
  /** The latest score's reasons about this role, most points first. */
  tips: CvScoreReason[];
};
export type TimelineBreak = { kind: 'break'; start: string | null; end: string | null };
export type TimelineItem = TimelineRole | TimelineBreak;

/** "Nov 2026" for `2026-11`, "2026" for `2026`, or the text as written. */
export const profileMonthLabel = (value: string | null): string | null => {
  if (value === null) {
    return null;
  }
  const full = /^(\d{4})-(\d{2})$/.exec(value.trim());
  return full
    ? MONTH_YEAR.format(new Date(Date.UTC(Number(full[1]), Number(full[2]) - 1, 1)))
    : value;
};

/**
 * The latest career profile's roles and breaks, newest first (latest end, then latest start;
 * undated last, roles before breaks on a tie), with each role's tips from the latest full score.
 */
export const buildCareerTimeline = (
  version: CvVersion | null,
  now: Date = new Date()
): TimelineItem[] => {
  if (!version) {
    return [];
  }
  const score = version.scoreStatus === 'scored' ? fullCvScore(version.score) : null;
  const tipsFor = (roleIndex: number): CvScoreReason[] =>
    (score?.areas ?? [])
      .flatMap((area) => area.reasons)
      .filter((reason) => ROLE_TIP_CODES.has(reason.code) && reason.params.roleIndex === roleIndex)
      .sort((a, b) => b.pointsLost - a.pointsLost);

  type Sortable = { item: TimelineItem; last: number | null; first: number | null; rank: number };
  const rows: Sortable[] = [
    ...version.profile.roles.map((role, roleIndex): Sortable => {
      const first = parseYearMonth(role.start, 'start', now);
      const last = parseYearMonth(role.end, 'end', now);
      const current = role.end?.trim().toLowerCase() === 'present';
      return {
        item: {
          kind: 'role',
          roleIndex,
          title: role.title,
          employer: role.employer,
          start: role.start,
          end: current ? null : role.end,
          current,
          months: first !== null && last !== null && last >= first ? last - first + 1 : null,
          tips: tipsFor(roleIndex)
        },
        last,
        first,
        rank: 0
      };
    }),
    ...version.profile.careerBreaks.map((gap): Sortable => ({
      item: { kind: 'break', start: gap.start, end: gap.end },
      last: parseYearMonth(gap.end, 'end', now),
      first: parseYearMonth(gap.start, 'start', now),
      rank: 1
    }))
  ];
  const key = (row: Sortable): number => row.last ?? row.first ?? -Infinity;
  return rows
    .sort(
      (a, b) =>
        key(b) - key(a) || (b.first ?? -Infinity) - (a.first ?? -Infinity) || a.rank - b.rank
    )
    .map((row) => row.item);
};

export type HistoryItem =
  | {
      kind: 'version';
      id: string;
      date: string;
      version: number;
      total: number | null;
      scoreStatus: CvScoreStatus | null;
    }
  | {
      kind: 'salary';
      id: string;
      date: string;
      /** What was paid, in `currency` (openspec us-accounts-profile). */
      amount: number;
      currency: Currency;
      /** In the home currency, when it was converted from another one. */
      homeAmount: number | null;
      source: SalaryHistorySource;
    }
  | { kind: 'cv'; id: string; date: string; cvId: string; name: string }
  | {
      kind: 'report';
      id: string;
      date: string;
      reportId: string;
      toolId: ReportToolId;
      title: string;
      total: number | null;
      isPaid: boolean;
    };

const KIND_ORDER: Record<HistoryItem['kind'], number> = {
  version: 0,
  salary: 1,
  cv: 2,
  report: 3
};

/**
 * Career profile versions, salary entries, saved CVs and reports (openspec report-framework) in
 * one list, newest first. A report is listed on the day it was made.
 */
export const buildProgressHistory = ({
  versions,
  salaryEntries,
  savedCvs,
  reports = []
}: {
  versions: CvVersion[];
  salaryEntries: (SalaryHistoryEntry & Partial<Pick<SalaryHistoryEntryView, 'converted'>>)[];
  savedCvs: SavedCv[];
  reports?: ReportListItem[];
}): HistoryItem[] => {
  const items: HistoryItem[] = [
    ...versions.map((version): HistoryItem => ({
      kind: 'version',
      id: `version:${version.version}`,
      date: version.createdAt,
      version: version.version,
      total: version.score?.total ?? null,
      scoreStatus: version.scoreStatus
    })),
    ...salaryEntries.map((entry): HistoryItem => ({
      kind: 'salary',
      id: `salary:${entry.id}`,
      date: entry.date,
      amount: entry.amount,
      currency: entry.currency ?? 'GBP',
      homeAmount: entry.converted ? (entry.homeAmount ?? null) : null,
      source: entry.source
    })),
    ...savedCvs.map((cv): HistoryItem => ({
      kind: 'cv',
      id: `cv:${cv.id}`,
      date: cv.createdAt,
      cvId: cv.id,
      name: cv.name
    })),
    ...reports.map((report): HistoryItem => ({
      kind: 'report',
      id: `report:${report.id}`,
      date: report.createdAt,
      reportId: report.id,
      toolId: report.toolId,
      title: report.title,
      total: report.total,
      isPaid: report.isPaid
    }))
  ];
  const time = (item: HistoryItem): number => Date.parse(item.date) || 0;
  return items.sort(
    (a, b) =>
      time(b) - time(a) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.id.localeCompare(b.id)
  );
};
