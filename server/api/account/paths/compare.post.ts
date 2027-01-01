// POST /api/account/paths/compare (openspec paths-compare): starts a detailed comparison summary of
// two of their paths, a first one or a rewrite, at the saved price, and answers 202 with the job
// straight away. The AI runs after the answer under Vercel's `waitUntil`, as a path plan does
// (`dive.post.ts`), in the same job slot, and the same toast follows it.
import { waitUntil } from '@vercel/functions';
import { isAnySocCode } from '../../../../shared/utils/consumerAccount';
import { parsePathCompareRequest } from '../../../../shared/utils/pathCompare';
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getCurrentCreditsBalance } from '../../../utils/consumer/credits';
import { startPathCompare } from '../../../utils/consumer/pathCompare';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsCompare');
  const { uid, emailVerified, email } = await requireConsumer(event);
  if (!emailVerified) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Please verify your email address first.',
      data: { reason: 'email-verification-required' }
    });
  }
  await limitConsumerByUser(event, uid, 'pathsCompare');
  const input = parsePathCompareRequest(await readBody(event).catch(() => null), isAnySocCode);
  if (!input) {
    throw createError({ statusCode: 400, statusMessage: 'Choose two of your paths.' });
  }
  const account = await getConsumerAccount(uid, { email });
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // adds the welcome credits first when they're due, as every paid step does
  await getCurrentCreditsBalance(uid, { email, emailVerified });
  const { job, run } = await startPathCompare(account, { email, emailVerified }, input);
  waitUntil(run());
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseStatus(event, 202);
  return { job };
});
