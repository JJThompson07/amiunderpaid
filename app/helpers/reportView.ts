// What the report pages show (openspec report-framework), worked out from a report: the ✓ lines,
// dates and file downloads. Pure apart from the download, so the pages stay markup.
import type { CvScoreArea } from '~~/shared/utils/cvScore';
import { areaHighlightLines } from '~~/shared/utils/cvScoreMessages';
import type { Translate } from '~~/shared/utils/cvScoreMessages';
import type { ConsumerCountry } from '~~/shared/utils/consumerAccount';
import type { PublicReportView, ReportListItem } from '~~/shared/utils/reports';

/** An area's ✓ lines: its stored highlights, or a careful line for a score counted before them. */
export const highlightMessages = (area: CvScoreArea, t: Translate): string[] =>
  areaHighlightLines(area, t);

// dates follow the account's country (openspec paths-gaps-and-report): "23 Dec 2026" in London
// time for the UK, "Dec 23, 2026" in New York time for the US, as the PDF writes them
const LOCALES: Record<ConsumerCountry, { locale: string; timeZone: string }> = {
  uk: { locale: 'en-GB', timeZone: 'Europe/London' },
  usa: { locale: 'en-US', timeZone: 'America/New_York' }
};
const DATES = Object.fromEntries(
  Object.entries(LOCALES).map(([country, { locale, timeZone }]) => [
    country,
    {
      date: new Intl.DateTimeFormat(locale, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone
      }),
      month: new Intl.DateTimeFormat(locale, { month: 'short', timeZone })
    }
  ])
) as Record<ConsumerCountry, { date: Intl.DateTimeFormat; month: Intl.DateTimeFormat }>;

// a damaged report doc's date comes back as '', and Intl throws on an invalid date
const formatSafe = (formatter: Intl.DateTimeFormat, iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : formatter.format(date);
};

/** "23 Dec 2026" ("Dec 23, 2026" in the US), or '' when the date is missing or damaged. */
export const reportDate = (iso: string, country: ConsumerCountry = 'uk'): string =>
  formatSafe(DATES[country].date, iso);

/** "Dec", for the past-scores chart; '' when the date is missing or damaged. */
export const reportMonth = (iso: string, country: ConsumerCountry = 'uk'): string =>
  formatSafe(DATES[country].month, iso);

/** A list row's title: the tool and, when it has one, its score or its job group. */
export const reportRowTitle = (report: ReportListItem, t: Translate): string => {
  const tool = t(`account.reports.tools.${report.toolId}`);
  if (report.toolId === 'define_your_path') {
    return report.title
      ? t('account.reports.list.row-title-path', { tool, title: report.title })
      : tool;
  }
  return report.total === null
    ? t('account.reports.list.row-title-no-score', { tool })
    : t('account.reports.list.row-title', { tool, total: report.total });
};

/** The line under a list row's title: free (with a path report's kept count), or what it cost. */
export const reportRowMeta = (report: ReportListItem, t: Translate): string =>
  report.toolId === 'define_your_path' && report.keptCount
    ? t('account.reports.list.free-kept', { count: report.keptCount }, report.keptCount)
    : report.isPaid
      ? t('account.reports.list.paid', {
          versions: report.versionCount,
          depth: report.paidDepth ? t(`account.depths.${report.paidDepth}.label`) : '',
          credits: report.paidCredits
        })
      : t('account.reports.list.free');

/** The public page's headline: "A CV" or "Sam's CV" (a career path for a path), never the PDF name. */
export const publicHeadline = (view: PublicReportView, t: Translate): string => {
  const key = view.toolId === 'define_your_path' ? 'path-' : '';
  return view.who.showName && view.who.displayName
    ? t(`account.reports.public.${key}named`, { name: view.who.displayName })
    : t(`account.reports.public.${key}anonymous`);
};

/** Save a file the browser holds, through a link it clicks and lets go of straight away. */
export const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // after the click has been handled, so the download keeps its file
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

/** The past-scores chart's frame: points sit inside 35..265 of a 300-wide viewBox. */
export const PAST_CHART_LEFT = 35;
export const PAST_CHART_WIDTH = 230;
/** A label ("Dec · 77" at font-size 10) is about 45 units wide; labelled points keep this apart. */
export const PAST_LABEL_GAP = 50;

export type PastChartPoint = { x: number; y: number; showLabel: boolean; label: string };

/**
 * The points of the report's past-scores chart. The first and the last are always labelled; one
 * between is labelled only when it sits a label's width from the last labelled point and from
 * the last point, so labels never overlap however many scores there are. The chart's aria-label
 * still reads every score.
 */
export const pastChartPoints = (
  scores: readonly { total: number; scoredAt: string }[],
  t: Translate,
  country: ConsumerCountry = 'uk'
): PastChartPoint[] => {
  const last = scores.length - 1;
  const step = last > 0 ? PAST_CHART_WIDTH / last : 0;
  let labelledAt = -Infinity;
  return scores.map((entry, index) => {
    const x = PAST_CHART_LEFT + index * step;
    const showLabel =
      index === 0 ||
      index === last ||
      (x - labelledAt >= PAST_LABEL_GAP && (last - index) * step >= PAST_LABEL_GAP);
    if (showLabel) {
      labelledAt = x;
    }
    return {
      x,
      y: 70 - (entry.total / 100) * 60,
      showLabel,
      label: t('account.reports.cv.past-point', {
        month: reportMonth(entry.scoredAt, country),
        total: entry.total
      })
    };
  });
};
