// PATCH /api/account (openspec consumer-auth): saves the caller's display name.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled,
  updateConsumerDisplayName
} from '../../utils/consumer/account';
import { normalizeDisplayName } from '../../../shared/utils/consumerAccount';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'update');
  const { uid } = await requireConsumer(event);
  const body = ((await readBody(event).catch(() => null)) ?? {}) as { displayName?: unknown };
  const displayName = normalizeDisplayName(body.displayName);
  if (!displayName) {
    throw createError({ statusCode: 400, statusMessage: 'Enter a display name.' });
  }
  return { profile: await updateConsumerDisplayName(uid, displayName) };
});
