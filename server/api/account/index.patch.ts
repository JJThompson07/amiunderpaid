// PATCH /api/account (openspec consumer-auth, consumer-profile): saves part of the caller's
// profile (display name, salary, role, location, pay-data consent). Any wrong field is a 400 and
// nothing is saved.
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled,
  updateConsumerProfile
} from '../../utils/consumer/account';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'update');
  const { uid } = await requireConsumer(event);
  const body: unknown = (await readBody(event).catch(() => null)) ?? {};
  return { profile: await updateConsumerProfile(uid, body) };
});
