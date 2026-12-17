// POST /api/account/cv/read (openspec cv-ai-reading): the AI read of a confirmed CV. It takes
// confirm's request plus a depth, anonymises the text again on the server (never trusting the
// page's copy), reads it with the depth's model, and returns the structured CV. Nothing from the
// CV is saved; the only write is the free-read marker, made after the read succeeds.
import { isAiDepth } from '../../../../shared/utils/cvRead';
import type { CvReadResponse } from '../../../../shared/utils/cvRead';
import {
  claimFreeCvRead,
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { anonymiseCvRequest, parseCvConfirmRequest } from '../../../utils/cv/anonymise';
import { cvError } from '../../../utils/cv/errors';
import { acquireCvReadLock, releaseCvReadLock } from '../../../utils/cv/readLock';
import { readCvWithAi } from '../../../utils/cv/readWithAi';

export default defineConsumerHandler(async (event): Promise<CvReadResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvRead');
  const { uid, emailVerified } = await requireConsumer(event);
  if (!emailVerified) {
    throw cvError('email-verification-required');
  }
  await limitConsumerByUser(event, uid, 'cvRead');

  const body: unknown = await readBody(event).catch(() => null);
  const depth = (body as { depth?: unknown } | null)?.depth;
  if (!isAiDepth(depth)) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to read.' });
  }
  const request = parseCvConfirmRequest(body);

  const lock = await acquireCvReadLock(uid);
  try {
    // checked inside the lock, so a read that waited behind another sees that one's marker
    const profile = await getConsumerAccount(uid);
    if (!profile) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    if (profile.freeCvReadUsedAt !== null) {
      throw cvError('free-read-already-used');
    }
    const { anonymisedText, employerMap } = anonymiseCvRequest(request);
    const cv = await readCvWithAi({ anonymisedText, employerMap, depth });
    if (!(await claimFreeCvRead(uid, depth))) {
      throw cvError('free-read-already-used');
    }
    return { cv, depth };
  } finally {
    await releaseCvReadLock(uid, lock);
  }
});
