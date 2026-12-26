// POST /api/account/verify-email (openspec consumer-auth D9): sends the signed-in consumer an
// Am I Underpaid verification email through Resend, whose link comes back to /account.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import {
  authEmailDeps,
  limitAuthEmail,
  sendVerificationEmail,
  VERIFY_EMAIL_LIMIT
} from '../../utils/authEmails';
import { buildContinueUrl, consumerOrigin } from '../../../shared/utils/authContinueUrl';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'verifyEmail');
  const { uid, email, emailVerified } = await requireConsumer(event);
  if (emailVerified) {
    return { sent: false, alreadyVerified: true };
  }
  if (!email) {
    throw createError({ statusCode: 400, statusMessage: 'This account has no email address.' });
  }
  const { limit, windowSeconds } = VERIFY_EMAIL_LIMIT;
  await limitAuthEmail(event, `uid:verify-email:${uid}`, limit, windowSeconds);
  const deps = authEmailDeps(event);
  await sendVerificationEmail(deps, {
    brand: 'amiunderpaid',
    email,
    continueUrl: buildContinueUrl(consumerOrigin(deps.dev, deps.us), '/account', deps.dev, deps.us)
  });
  return { sent: true };
});
