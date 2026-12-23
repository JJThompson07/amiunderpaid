// GET /api/admin/consumer-credits?email= (openspec credits, design §6): one consumer's balance and
// every ledger entry, found by sign-in email, with which purchases support can still refund.
import { getAuth } from 'firebase-admin/auth';
import { redactCredentials } from '../../../../shared/utils/sanitize';
import { lookupAdminConsumerCreditsByEmail } from '../../../utils/consumer/credits';
import type { AdminConsumerCredits } from '../../../utils/consumer/credits';

export default defineEventHandler(async (event): Promise<AdminConsumerCredits> => {
  await verifyAdmin(event);
  // a person's payments: never kept by any cache
  setResponseHeader(event, 'Cache-Control', 'no-store');
  try {
    return await lookupAdminConsumerCreditsByEmail(getQuery(event).email, {
      db: useAdminFirestore(),
      auth: getAuth(useAdminApp())
    });
  } catch (error) {
    if (isError(error)) {
      throw error;
    }
    // eslint-disable-next-line no-console -- a failed lookup must show in the function logs
    console.error(
      'Consumer credits lookup failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
  }
});
