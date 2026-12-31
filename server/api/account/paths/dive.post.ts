// POST /api/account/paths/dive (openspec paths-dive): starts "How do I get here?" for one of their
// paths, a first dive for its saved price or a free rewrite, and answers 202 with the job straight
// away. The AI runs after the answer under Vercel's `waitUntil` (design §1: checked on a preview,
// it runs to the function's 300 s limit after the connection closes); outside Vercel the promise
// just runs on. The toast follows the job through `GET /api/account/paths/dive/status`.
import { waitUntil } from '@vercel/functions';
import { parsePathDiveRequest } from '../../../../shared/utils/pathDive';
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getCurrentCreditsBalance } from '../../../utils/consumer/credits';
import { isAnySocCode } from '../../../../shared/utils/consumerAccount';
import { startPathDive } from '../../../utils/consumer/pathDive';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsDive');
  const { uid, emailVerified, email } = await requireConsumer(event);
  if (!emailVerified) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Please verify your email address first.',
      data: { reason: 'email-verification-required' }
    });
  }
  await limitConsumerByUser(event, uid, 'pathsDive');
  const input = parsePathDiveRequest(await readBody(event).catch(() => null), isAnySocCode);
  if (!input) {
    throw createError({ statusCode: 400, statusMessage: 'Choose one of your paths.' });
  }
  const account = await getConsumerAccount(uid, { email });
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // adds the welcome credits first when they're due, as every paid step does
  await getCurrentCreditsBalance(uid, { email, emailVerified });
  const { job, run } = await startPathDive(account, { email, emailVerified }, input);
  waitUntil(run());
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  setResponseStatus(event, 202);
  return { job };
});
