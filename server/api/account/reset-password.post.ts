// POST /api/account/reset-password (openspec consumer-auth D9): sends an Am I Underpaid password
// reset email through Resend, whose link comes back to /account/login. It answers the same for
// every valid address, so nobody can use it to find out who has an account; only a Resend outage
// (an opaque 503, with support alerted) differs.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import {
  authEmailDeps,
  hashEmail,
  limitAuthEmail,
  parseEmail,
  RESET_EMAIL_LIMIT,
  sendPasswordResetEmail
} from '../../utils/authEmails';
import { buildContinueUrl, consumerOrigin } from '../../../shared/utils/authContinueUrl';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'resetPassword');
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { email?: unknown };
  const email = parseEmail(body.email);
  if (!email) {
    throw createError({ statusCode: 400, statusMessage: 'Enter a valid email address.' });
  }
  const { limit, windowSeconds } = RESET_EMAIL_LIMIT;
  await limitAuthEmail(event, `email:reset-password:${hashEmail(email)}`, limit, windowSeconds);
  const deps = authEmailDeps(event);
  await sendPasswordResetEmail(deps, {
    brand: 'amiunderpaid',
    email,
    continueUrl: buildContinueUrl(
      consumerOrigin(deps.dev, deps.us),
      '/account/login',
      deps.dev,
      deps.us
    )
  });
  return { ok: true };
});
