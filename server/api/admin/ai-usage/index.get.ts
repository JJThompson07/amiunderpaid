// GET /api/admin/ai-usage (openspec ai-usage-tracking): the admin AI requests page's figures, one
// row per tool and depth with this month's and all time's totals, what a credit sells for, the
// current and pending prices, and the latest price changes. Anonymous totals only, no records.
import type { AdminAiUsageResponse } from '../../../../shared/utils/aiUsage';
import { redactCredentials } from '../../../../shared/utils/sanitize';
import { getAdminAiUsage } from '../../../utils/aiUsageAdmin';

export default defineEventHandler(async (event): Promise<AdminAiUsageResponse> => {
  await verifyAdmin(event);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  try {
    return await getAdminAiUsage({ db: useAdminFirestore() });
  } catch (error) {
    if (isError(error)) {
      throw error;
    }
    // eslint-disable-next-line no-console -- a failed read must show in the function logs
    console.error(
      'AI usage read failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
  }
});
