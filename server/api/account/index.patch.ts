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
import { getDashboardChosenPath } from '../../utils/consumer/paths';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'update');
  const { uid } = await requireConsumer(event);
  const body: unknown = (await readBody(event).catch(() => null)) ?? {};
  const profile = await updateConsumerProfile(uid, body);
  // a new job group shows its own tree's chosen path, or none (openspec paths-unlock)
  return { profile: { ...profile, chosenPath: await getDashboardChosenPath(profile) } };
});
