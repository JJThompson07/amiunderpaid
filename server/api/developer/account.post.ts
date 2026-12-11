// POST /api/developer/account (openspec api-keys-metering-billing, design D6): called after
// sign-up; creates the caller's free API account if they have none. Idempotent.
import { createAccount } from '../../utils/api/plans';
import { defineDeveloperHandler, limitByIp, requireDeveloper } from '../../utils/api/developer';

export default defineDeveloperHandler(async (event) => {
  await limitByIp(event, 'account');
  const { uid } = await requireDeveloper(event);
  const { account, created } = await createAccount(uid);
  setResponseStatus(event, created ? 201 : 200);
  return { plan: account.plan, activeKeyCount: account.activeKeyCount };
});
