// POST /api/admin/consumer-credits/{uid}/goodwill { amount, reason } (openspec credits, design §6):
// add goodwill credits, recorded with the admin who gave them and why.
import { redactCredentials } from '../../../../../shared/utils/sanitize';
import { grantGoodwillCredits } from '../../../../utils/consumer/credits';

export default defineEventHandler(async (event): Promise<{ balance: number; entryId: string }> => {
  const { uid: adminUid } = await verifyAdmin(event);
  const uid = getRouterParam(event, 'uid');
  if (!uid) {
    throw createError({ statusCode: 400, statusMessage: 'Choose an account.' });
  }
  const body: unknown = await readBody(event).catch(() => null);
  try {
    return await grantGoodwillCredits(uid, body, adminUid, { db: useAdminFirestore() });
  } catch (error) {
    if (isError(error)) {
      throw error;
    }
    // eslint-disable-next-line no-console -- a failed grant must show in the function logs
    console.error(
      'Goodwill credits failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
  }
});
