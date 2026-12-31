// PATCH /api/admin/ai-usage/prices (openspec ai-usage-tracking, design §9): saves new credit prices
// from the next midnight UK time and cancels pending ones, with a history entry naming the admin.
// Body: `{ prices?: { [toolId]: number | { base, deeper, deepest } }, cancel?: toolId[] }`.
import { getAuth } from 'firebase-admin/auth';
import { validateCreditPriceUpdate } from '../../../../shared/utils/aiUsage';
import { redactCredentials } from '../../../../shared/utils/sanitize';
import { updateToolCreditPrices } from '../../../utils/consumer/creditPrices';

export default defineEventHandler(async (event): Promise<{ effectiveFrom: string | null }> => {
  const { uid } = await verifyAdmin(event);
  setResponseHeader(event, 'Cache-Control', 'no-store');
  const update = validateCreditPriceUpdate(await readBody(event).catch(() => null));
  if (!update) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Prices must be whole numbers of at least 1.'
    });
  }
  try {
    const email = await getAuth(useAdminApp())
      .getUser(uid)
      .then(
        (user) => user.email ?? null,
        () => null
      );
    return await updateToolCreditPrices(update, { uid, email }, { db: useAdminFirestore() });
  } catch (error) {
    // eslint-disable-next-line no-console -- a failed save must show in the function logs
    console.error(
      'Credit price save failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
  }
});
