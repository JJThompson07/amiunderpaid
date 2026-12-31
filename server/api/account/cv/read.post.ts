// POST /api/account/cv/read (openspec cv-ai-reading, saved-cvs): the AI read of a saved CV. It
// takes the saved CV's id and a depth, reads the anonymised text and employer map the server saved
// itself (never anything the page sends), reads it with the depth's model, and keeps the result
// with the CV. The free-read marker and the result are written together, after the read succeeds.
// After the free read, every read costs credits by depth (openspec spend-credits): the price is
// worked out here, checked before the AI is called, and spent in the same transaction that saves
// the result, so a failed read takes nothing. The price is the one saved on the admin page, and a
// price above the one the page showed (`expectedCost`) is refused with a 409 before the AI is
// called; every read is recorded for its AI cost (openspec ai-usage-tracking).
import { isAiDepth } from '../../../../shared/utils/cvRead';
import type { CvReadResponse } from '../../../../shared/utils/cvRead';
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { NO_CHARGE } from '../../../utils/aiUsage';
import type { UsageCharge } from '../../../utils/aiUsage';
import { getToolCreditCost, isPriceAboveExpected } from '../../../utils/consumer/creditPrices';
import { getCurrentCreditsBalance, newCreditSpendId } from '../../../utils/consumer/credits';
import { cvError } from '../../../utils/cv/errors';
import { acquireCvReadLock, releaseCvReadLock } from '../../../utils/cv/readLock';
import { readCvWithAi } from '../../../utils/cv/readWithAi';
import {
  claimFreeCvReadAndSaveResult,
  getSavedCvForServer,
  isValidSavedCvId,
  spendCreditsAndSaveCvRead
} from '../../../utils/cv/saved';
import { useAdminFirestore } from '../../../utils/firebase';

export default defineConsumerHandler(async (event): Promise<CvReadResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvRead');
  const { uid, emailVerified, email } = await requireConsumer(event);
  if (!emailVerified) {
    throw cvError('email-verification-required');
  }
  await limitConsumerByUser(event, uid, 'cvRead');

  const body: unknown = await readBody(event).catch(() => null);
  const { cvId, depth, makeDefault, expectedCost } = (body ?? {}) as {
    cvId?: unknown;
    depth?: unknown;
    makeDefault?: unknown;
    expectedCost?: unknown;
  };
  if (
    !isAiDepth(depth) ||
    !isValidSavedCvId(cvId) ||
    (makeDefault !== undefined && typeof makeDefault !== 'boolean')
  ) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to read.' });
  }
  const asDefault = makeDefault === true;

  const lock = await acquireCvReadLock(uid);
  try {
    // checked inside the lock, so a read that waited behind another sees that one's marker or
    // spend. With the email, a free read used on a deleted account counts (openspec credits).
    const profile = await getConsumerAccount(uid, { email });
    if (!profile) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    const isFreeRead = profile.freeCvReadUsedAt === null;
    // worked out once: a price that starts while the AI runs doesn't change this read's
    const cost = isFreeRead ? 0 : await getToolCreditCost('cv_reread', depth);
    if (isPriceAboveExpected(cost, expectedCost)) {
      throw cvError('price-changed', { cost });
    }
    // a paid read the balance can't cover is refused before the AI is called
    if (!isFreeRead && (await getCurrentCreditsBalance(uid, { email, emailVerified })) < cost) {
      throw cvError('insufficient-credits');
    }
    const { anonymisedText, employerMap } = await getSavedCvForServer(uid, cvId);
    let readAt = '';
    let creditsBalance: number | undefined;
    const commit = async (cv: CvReadResponse['cv']): Promise<UsageCharge> => {
      readAt = new Date().toISOString();
      const read = { data: cv, depth, readAt };
      if (isFreeRead) {
        // another account with this email used the free read meanwhile: refused, never charged,
        // since this read was offered as free
        if (
          !(await claimFreeCvReadAndSaveResult(uid, cvId, read, { email, makeDefault: asDefault }))
        ) {
          throw cvError('free-read-already-used');
        }
        return NO_CHARGE;
      }
      // made once, before the transaction, so a retried transaction can't spend twice
      const spendId = newCreditSpendId(useAdminFirestore(), uid);
      const spent = await spendCreditsAndSaveCvRead(uid, cvId, read, {
        cost,
        spendId,
        makeDefault: asDefault
      });
      creditsBalance = spent.balanceAfter;
      return { creditsCharged: cost, ...spent.income };
    };
    const cv = await readCvWithAi(
      { anonymisedText, employerMap, depth },
      { country: profile.country, commit }
    );
    return creditsBalance === undefined
      ? { cvId, cv, depth, readAt }
      : { cvId, cv, depth, readAt, creditsBalance };
  } finally {
    await releaseCvReadLock(uid, lock);
  }
});
