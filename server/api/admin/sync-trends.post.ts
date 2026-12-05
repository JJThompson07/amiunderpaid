// The admin page's "Sync industry trends" button: the same ONS + BLS sync as the daily cron, but
// forced by default so an admin can re-pull a revised month on demand. Body: { force?: boolean }.
import { runIndustryTrendsSync } from '../../utils/industryTrendsSync';
import type { IndustryTrendsSyncSummary } from '../../utils/industryTrendsSync';

export default defineEventHandler(async (event): Promise<IndustryTrendsSyncSummary> => {
  await verifyAdmin(event);

  const body = await readBody<{ force?: unknown }>(event).catch(() => null);
  return await runIndustryTrendsSync({ force: body?.force !== false });
});
