// POST /api/admin/consumer-credits/{uid}/refund { entryId } (openspec credits, design §6): refund an
// unspent bundle bought in the last 14 days. The refund goes through first, then the credits are
// taken back; the webhook finishes the second step if it fails here.
import { redactCredentials } from '../../../../../shared/utils/sanitize';
import { refundConsumerPurchase } from '../../../../utils/consumer/credits';
import { getConsumerStripe } from '../../../../utils/consumer/stripe';
import { supportAlert } from '../../../../utils/supportAlert';

export default defineEventHandler(async (event): Promise<{ balance: number }> => {
  const { uid: adminUid } = await verifyAdmin(event);
  const uid = getRouterParam(event, 'uid');
  if (!uid) {
    throw createError({ statusCode: 400, statusMessage: 'Choose an account.' });
  }
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { entryId?: unknown };
  try {
    return await refundConsumerPurchase(uid, body.entryId, {
      adminUid,
      stripe: getConsumerStripe(),
      alert: supportAlert(useRuntimeConfig().resendApiKey as string | undefined),
      db: useAdminFirestore()
    });
  } catch (error) {
    if (isError(error)) {
      throw error;
    }
    // eslint-disable-next-line no-console -- a failed refund must show in the function logs
    console.error(
      'Consumer refund failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
  }
});
