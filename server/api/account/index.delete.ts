// DELETE /api/account (openspec consumer-profile): deletes the caller's consumer account after a
// fresh password entry. The Firebase login goes too, unless a developer account or admin role
// still uses it.
import {
  defineConsumerHandler,
  deleteConsumerAccount,
  limitConsumerByIp,
  requireConsumerAccountsEnabled,
  requireRecentConsumer
} from '../../utils/consumer/account';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'delete');
  const { uid } = await requireRecentConsumer(event);
  return deleteConsumerAccount(uid);
});
