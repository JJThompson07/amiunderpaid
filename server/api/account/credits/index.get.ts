// GET /api/account/credits (openspec credits, design §3, §5): the balance, gauge and history, for
// the header pill and the credits page. It grants the welcome credits when they're due, so a
// verified pre-5a account gets them on its next visit. With `?sessionId=` (the Checkout return),
// it says whether the webhook has added that purchase yet; it never calls the payment provider.
import type { ConsumerCreditsResponse } from '../../../../shared/utils/credits';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { getConsumerCredits } from '../../../utils/consumer/credits';

export default defineConsumerHandler(async (event): Promise<ConsumerCreditsResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'creditsRead');
  const { uid, email, emailVerified } = await requireConsumer(event);
  const { sessionId } = getQuery(event);
  const credits = await getConsumerCredits(uid, {
    email,
    emailVerified,
    checkoutSessionId: sessionId
  });
  // one person's balance and payments: never kept by a CDN or shared cache
  setResponseHeader(event, 'Cache-Control', 'private, no-store');
  return credits;
});
