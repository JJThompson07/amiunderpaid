// POST /api/admin/api-accounts/{uid}/bonus { change }: add (positive) or remove (negative) bonus
// calls on the account's current UTC month (openspec admin-api-accounts, design D2). The month
// comes from the server clock, never the request.
import { redactCredentials } from '../../../../../shared/utils/sanitize';
import {
  adjustBonusCalls,
  isValidBonusChange,
  MAX_BONUS_CHANGE
} from '../../../../utils/api/adminAccounts';
import type { BonusAdjustment } from '../../../../utils/api/adminAccounts';

export default defineEventHandler(async (event): Promise<BonusAdjustment> => {
  const { uid: adminUid } = await verifyAdmin(event);
  const uid = getRouterParam(event, 'uid');
  const body = (await readBody<{ change?: unknown } | null>(event).catch(() => null)) ?? {};
  if (!uid || !isValidBonusChange(body.change)) {
    throw createError({
      statusCode: 400,
      statusMessage: `Enter a whole number of calls from 1 to ${MAX_BONUS_CHANGE.toLocaleString('en-GB')}.`
    });
  }
  try {
    return await adjustBonusCalls({
      db: useAdminFirestore(),
      uid,
      change: body.change,
      adminUid,
      now: Date.now()
    });
  } catch (error) {
    if (isError(error)) {
      throw error;
    }
    // eslint-disable-next-line no-console -- a failed adjustment must show in the function logs
    console.error(
      'Bonus calls adjustment failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Temporarily unavailable.' });
  }
});
