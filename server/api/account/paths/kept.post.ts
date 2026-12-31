// POST /api/account/paths/kept (openspec paths-gaps-and-report): keeps a path on an unlocked tree
// ({ socs }), or removes one ({ remove }), on their current job group's tree or, from an older
// tree's report, the one `socCode` names. Up to 5 per tree. The server rebuilds a kept route from
// the stored tree, never from what the page sends.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { parseKeptPathInput, updateConsumerKeptPaths } from '../../../utils/consumer/paths';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsKept');
  const { uid } = await requireConsumer(event);
  const input = parseKeptPathInput(await readBody(event).catch(() => null));
  if (!input) {
    throw createError({ statusCode: 400, statusMessage: 'Choose one of your paths.' });
  }
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return updateConsumerKeptPaths(account, input);
});
