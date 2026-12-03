// GET /api/admin/api-accounts?month=current|previous: every API account with the month's usage,
// allowance, bonus calls, overage and keys, plus totals per plan (openspec admin-api-accounts).
// Read-only; money stays in Stripe's dashboard. Only the current and previous month exist,
// because Redis keeps usage counters for 60 days.
import { getAuth } from 'firebase-admin/auth';
import { redactCredentials } from '../../../shared/utils/sanitize';
import { buildAdminAccountsReport, reportMonth } from '../../utils/api/adminAccounts';
import type { AdminAccountsReport, ReportMonth } from '../../utils/api/adminAccounts';
import { getRedis } from '../../utils/api/redis';

const MONTHS: readonly ReportMonth[] = ['current', 'previous'];

export default defineEventHandler(async (event): Promise<AdminAccountsReport> => {
  await verifyAdmin(event);
  const which = getQuery(event).month ?? 'current';
  if (!MONTHS.includes(which as ReportMonth)) {
    throw createError({ statusCode: 400, statusMessage: 'Choose the current or previous month.' });
  }
  setResponseHeader(event, 'Cache-Control', 'no-store');
  try {
    return await buildAdminAccountsReport({
      db: useAdminFirestore(),
      redis: getRedis(),
      auth: getAuth(useAdminApp()),
      month: reportMonth(which as ReportMonth, Date.now())
    });
  } catch (error) {
    // eslint-disable-next-line no-console -- a failed admin report must show in the function logs
    console.error(
      'API accounts report failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
  }
});
