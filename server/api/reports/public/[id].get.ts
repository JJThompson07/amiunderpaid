// GET /api/reports/public/[id] (openspec report-framework, design 5): a shared report's headline
// results, signed out. Every link that isn't live gets the same 404, so ids can't be probed.
// Never cached or indexed: turning a link off must end it at once.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { resolvePublicReport } from '../../../utils/reports/store';
import type { PublicReportView } from '../../../../shared/utils/reports';

export default defineConsumerHandler(async (event): Promise<PublicReportView> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'publicReportRead');
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseHeader(event, 'X-Robots-Tag', 'noindex, nofollow');
  const view = await resolvePublicReport(getRouterParam(event, 'id') ?? '');
  if (!view) {
    throw createError({ statusCode: 404, statusMessage: 'Report not available.' });
  }
  return view;
});
