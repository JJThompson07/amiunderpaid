// POST /api/auth/reset-password (openspec consumer-auth D9): the admin login's Forgot password.
// Sends an Am I Underpaid reset email through Resend (the admin login is on amiunderpaid; this
// path isn't served on benchmarkmyrole), with no continue link, so the reset page keeps its
// Back to home. It answers the same for every valid address (a Resend outage is a 503). Live in production, so it's not
// behind the consumer accounts switch.
import { getClientIP } from '../../utils/clientIp';
import { defineConsumerHandler } from '../../utils/consumer/account';
import {
  authEmailDeps,
  hashEmail,
  limitAuthEmail,
  parseEmail,
  RESET_EMAIL_LIMIT,
  sendPasswordResetEmail
} from '../../utils/authEmails';

/** Per IP: 10 reset requests per minute. */
const IP_LIMIT = 10;

// defineConsumerHandler is only the opaque-503 wrapper here
export default defineConsumerHandler(async (event) => {
  await limitAuthEmail(event, `ip:auth-reset-password:${getClientIP(event)}`, IP_LIMIT, 60);
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { email?: unknown };
  const email = parseEmail(body.email);
  if (!email) {
    throw createError({ statusCode: 400, statusMessage: 'Enter a valid email address.' });
  }
  const { limit, windowSeconds } = RESET_EMAIL_LIMIT;
  await limitAuthEmail(event, `email:reset-password:${hashEmail(email)}`, limit, windowSeconds);
  await sendPasswordResetEmail(authEmailDeps(), {
    brand: 'amiunderpaid',
    email,
    continueUrl: null
  });
  return { ok: true };
});
