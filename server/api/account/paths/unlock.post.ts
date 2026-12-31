// POST /api/account/paths/unlock (openspec paths-unlock): unlocks every path for the caller's job
// group for its saved price, or free when a tree they paid for holds it. Everything comes from the
// account; the body carries only the price the page showed (`expectedCost`), and a higher price is
// a 409 (openspec ai-usage-tracking). A retry, a double click or a second tab spends nothing more.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getCurrentCreditsBalance, newCreditSpendId } from '../../../utils/consumer/credits';
import { unlockConsumerPaths } from '../../../utils/consumer/paths';
import { useAdminFirestore } from '../../../utils/firebase';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsUnlock');
  const { uid, emailVerified, email } = await requireConsumer(event);
  if (!emailVerified) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Please verify your email address first.',
      data: { reason: 'email-verification-required' }
    });
  }
  await limitConsumerByUser(event, uid, 'pathsUnlock');
  const account = await getConsumerAccount(uid, { email });
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // adds the welcome credits first when they're due, as every paid step does
  await getCurrentCreditsBalance(uid, { email, emailVerified });
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  // made once, before the transaction, so a retried transaction can't spend twice
  const body: unknown = await readBody(event).catch(() => null);
  const { expectedCost } = (body ?? {}) as { expectedCost?: unknown };
  return unlockConsumerPaths(account, newCreditSpendId(useAdminFirestore(), uid), {
    expectedCost
  });
});
