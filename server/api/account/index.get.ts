// GET /api/account (openspec consumer-auth): the caller's consumer profile, or 404 when they have
// none yet (the page then creates it with POST /api/account).
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../utils/consumer/account';
import { getDashboardChosenPath } from '../../utils/consumer/paths';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'read');
  const { uid, email } = await requireConsumer(event);
  // with the email, a free CV read used on a deleted account shows as used (openspec credits)
  const profile = await getConsumerAccount(uid, { email });
  if (!profile) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  // the dashboard's Your next move card (openspec paths-unlock): one doc read
  return { profile: { ...profile, chosenPath: await getDashboardChosenPath(profile) } };
});
