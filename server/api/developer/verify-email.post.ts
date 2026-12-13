// POST /api/developer/verify-email (openspec consumer-auth D9): sends the signed-in developer a
// BenchmarkMyRole verification email through Resend, whose link comes back to /dashboard. Live in
// production, so it's not behind the consumer accounts switch.
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../utils/api/developer';
import {
  authEmailDeps,
  limitAuthEmail,
  sendVerificationEmail,
  VERIFY_EMAIL_LIMIT
} from '../../utils/authEmails';
import { buildContinueUrl, developerOrigin } from '../../../shared/utils/authContinueUrl';

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'verifyEmail');
  const { uid, email, emailVerified } = await requireDeveloper(event);
  if (emailVerified) {
    return { sent: false, alreadyVerified: true };
  }
  if (!email) {
    throw createError({ statusCode: 400, statusMessage: 'This account has no email address.' });
  }
  const { limit, windowSeconds } = VERIFY_EMAIL_LIMIT;
  await limitAuthEmail(event, `uid:verify-email:${uid}`, limit, windowSeconds);
  const deps = authEmailDeps();
  await sendVerificationEmail(deps, {
    brand: 'benchmarkmyrole',
    email,
    continueUrl: buildContinueUrl(developerOrigin(deps.dev), '/dashboard', deps.dev)
  });
  return { sent: true };
});
