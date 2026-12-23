// What the report pages show (openspec report-framework), worked out from a report: the ✓ lines,
// dates and file downloads. Pure apart from the download, so the pages stay markup.
import type { CvScoreArea } from '~~/shared/utils/cvScore';
import { areaHighlightLines } from '~~/shared/utils/cvScoreMessages';
import type { Translate } from '~~/shared/utils/cvScoreMessages';
import type { PublicReportView, ReportListItem } from '~~/shared/utils/reports';

/** An area's ✓ lines: its stored highlights, or a careful line for a score counted before them. */
export const highlightMessages = (area: CvScoreArea, t: Translate): string[] =>
  areaHighlightLines(area, t);

const DATE = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'Europe/London'
});
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'Europe/London' });

// a damaged report doc's date comes back as '', and Intl throws on an invalid date
const formatSafe = (formatter: Intl.DateTimeFormat, iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : formatter.format(date);
};

/** "23 Dec 2026", or '' when the date is missing or damaged. */
export const reportDate = (iso: string): string => formatSafe(DATE, iso);

/** "Dec", for the past-scores chart; '' when the date is missing or damaged. */
export const reportMonth = (iso: string): string => formatSafe(MONTH, iso);

/** A list row's title: the tool and, when it has one, its score. */
export const reportRowTitle = (report: ReportListItem, t: Translate): string => {
  const tool = t(`account.reports.tools.${report.toolId}`);
  return report.total === null
    ? t('account.reports.list.row-title-no-score', { tool })
    : t('account.reports.list.row-title', { tool, total: report.total });
};

/** The line under a list row's title: free, or what a paid report cost. */
export const reportRowMeta = (report: ReportListItem, t: Translate): string =>
  report.isPaid
    ? t('account.reports.list.paid', {
        versions: report.versionCount,
        depth: report.paidDepth ? t(`account.depths.${report.paidDepth}.label`) : '',
        credits: report.paidCredits
      })
    : t('account.reports.list.free');

/** The public page's headline: "A CV" or "Sam's CV", never the PDF name. */
export const publicHeadline = (view: PublicReportView, t: Translate): string =>
  view.who.showName && view.who.displayName
    ? t('account.reports.public.named', { name: view.who.displayName })
    : t('account.reports.public.anonymous');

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
