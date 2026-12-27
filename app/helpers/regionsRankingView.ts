// "Where your job goes furthest" (openspec regions-ranking, Phase 9c): the page's words and links,
// built from the server's exact figures. Rounding happens here, for display only.
import type {
  RegionsRankingReady,
  RegionsRankingSummary,
  UsRegionsRankingReady,
  UsRegionsRankingSummary
} from '~~/shared/utils/regionsRanking';
import { formatMoney } from './moneyAndPlaceView';
import { buildConsumerJobsRoute } from './utility';

type Translate = (key: string, ...args: unknown[]) => string;

/**
 * The one-line summary above the table, with the Northern Ireland note when it applies. A US
 * ranking (openspec us-take-home-living) speaks of states and dollars.
 */
export const regionsSummaryText = (
  summary: RegionsRankingSummary | UsRegionsRankingSummary,
  t: Translate,
  country: 'uk' | 'usa' = 'uk'
): string => {
  const currency = country === 'usa' ? 'USD' : 'GBP';
  const key = country === 'usa' ? 'account.regions.us-summary' : 'account.regions.summary';
  const now =
    summary.currentLeftAfterRent === null
      ? ''
      : formatMoney(summary.currentLeftAfterRent, 1, currency);
  const best = {
    region: summary.bestRegion?.name ?? '',
    amount:
      summary.bestLeftAfterRent === null ? '' : formatMoney(summary.bestLeftAfterRent, 1, currency)
  };
  const line = ((): string => {
    switch (summary.kind) {
      case 'some_more':
        return t(`${key}.some`, { now, count: summary.moreCount, ...best }, summary.moreCount);
      case 'none_more':
        return t(`${key}.none`, { now, ...best });
      case 'no_figures':
        return t(`${key}.no-figures`, { now });
      case 'no_current_rent':
        return t(`${key}.no-current-rent`, best);
      default:
        return t(`${key}.no-figures-no-rent`);
    }
  })();
  return 'inNorthernIreland' in summary && summary.inNorthernIreland
    ? `${line} ${t('account.regions.summary.ni-note')}`
    : line;
};

/** Green when it shows more than they have now (whole pounds or dollars, as the summary counts). */
export const leavesMore = (value: number | null, now: number | null): boolean =>
  value !== null && now !== null && Math.round(value) > Math.round(now);

/** Each row's job search: the typed title (or matched job) in that region or state. */
export const regionJobsRoute = (
  ranking: RegionsRankingReady | UsRegionsRankingReady,
  regionName: string
): string | null =>
  buildConsumerJobsRoute({
    jobTitle: ranking.jobTitle,
    matchedRole: ranking.matchedRole,
    location: regionName,
    country: ranking.country
  });
