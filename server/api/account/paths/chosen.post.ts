// POST /api/account/paths/chosen (openspec paths-unlock): saves, replaces or clears the chosen path
// on the caller's unlocked tree. The route must be one of the tree's: the server rebuilds it from
// the stored tree, never from what the page sends.
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { parseChosenPathInput, saveConsumerChosenPath } from '../../../utils/consumer/paths';

export default defineConsumerHandler(async (event) => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'pathsChosen');
  const { uid } = await requireConsumer(event);
  const input = parseChosenPathInput(await readBody(event).catch(() => null));
  if (!input) {
    throw createError({ statusCode: 400, statusMessage: 'Choose one of your paths.' });
  }
  const account = await getConsumerAccount(uid);
  if (!account) {
    throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
  }
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return saveConsumerChosenPath(account, input);
});
