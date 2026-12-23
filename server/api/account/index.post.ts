// POST /api/account (openspec consumer-auth): after sign-up or sign-in, creates the caller's
// consumer profile if they have none (with the sign-up's display name, or none for a login made
// on BenchmarkMyRole). Idempotent: an existing profile comes back unchanged.
import {
  createConsumerAccount,
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import { normalizeDisplayName } from '../../../shared/utils/consumerAccount';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'create');
  const { uid, email } = await requireConsumer(event);
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { displayName?: unknown };
  let displayName: string | null = null;
  if (body.displayName !== undefined && body.displayName !== null) {
    displayName = normalizeDisplayName(body.displayName);
    if (!displayName) {
      throw createError({ statusCode: 400, statusMessage: 'Enter a display name.' });
    }
  }
  const { profile, created } = await createConsumerAccount(uid, { displayName, email });
  setResponseStatus(event, created ? 201 : 200);
  return { profile, created };
});
