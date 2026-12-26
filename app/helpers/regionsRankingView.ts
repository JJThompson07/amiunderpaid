// "Where your job goes furthest" (openspec regions-ranking, Phase 9c): the page's words and links,
// built from the server's exact figures. Rounding happens here, for display only.
import type { RegionsRankingReady, RegionsRankingSummary } from '~~/shared/utils/regionsRanking';
import { formatMoney } from './moneyAndPlaceView';
import { buildConsumerJobsRoute } from './utility';

type Translate = (key: string, ...args: unknown[]) => string;

/** The one-line summary above the table, with the Northern Ireland note when it applies. */
export const regionsSummaryText = (summary: RegionsRankingSummary, t: Translate): string => {
  const now =
    summary.currentLeftAfterRent === null ? '' : formatMoney(summary.currentLeftAfterRent);
  const best = {
    region: summary.bestRegion?.name ?? '',
    amount: summary.bestLeftAfterRent === null ? '' : formatMoney(summary.bestLeftAfterRent)
  };
  const line = ((): string => {
    switch (summary.kind) {
      case 'some_more':
        return t(
          'account.regions.summary.some',
          { now, count: summary.moreCount, ...best },
          summary.moreCount
        );
      case 'none_more':
        return t('account.regions.summary.none', { now, ...best });
      case 'no_figures':
        return t('account.regions.summary.no-figures', { now });
      case 'no_current_rent':
        return t('account.regions.summary.no-current-rent', best);
      default:
        return t('account.regions.summary.no-figures-no-rent');
    }
  })();
  return summary.inNorthernIreland ? `${line} ${t('account.regions.summary.ni-note')}` : line;
};

/** Green when it shows more than they have now (whole pounds, as the summary counts). */
export const leavesMore = (value: number | null, now: number | null): boolean =>
  value !== null && now !== null && Math.round(value) > Math.round(now);

/** Each row's job search: the typed title (or matched job) in that region. */
export const regionJobsRoute = (ranking: RegionsRankingReady, regionName: string): string | null =>
  buildConsumerJobsRoute({
    jobTitle: ranking.jobTitle,
    matchedRole: ranking.matchedRole,
    location: regionName,
    country: ranking.country
  });
