// POST /api/account/cv/read (openspec cv-ai-reading, saved-cvs): the AI read of a saved CV. It
// takes the saved CV's id and a depth, reads the anonymised text and employer map the server saved
// itself (never anything the page sends), reads it with the depth's model, and keeps the result
// with the CV. The free-read marker and the result are written together, after the read succeeds.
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
import { cvError } from '../../../utils/cv/errors';
import { acquireCvReadLock, releaseCvReadLock } from '../../../utils/cv/readLock';
import { readCvWithAi } from '../../../utils/cv/readWithAi';
import {
  claimFreeCvReadAndSaveResult,
  getSavedCvForServer,
  isValidSavedCvId
} from '../../../utils/cv/saved';

export default defineConsumerHandler(async (event): Promise<CvReadResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvRead');
  const { uid, emailVerified, email } = await requireConsumer(event);
  if (!emailVerified) {
    throw cvError('email-verification-required');
  }
  await limitConsumerByUser(event, uid, 'cvRead');

  const body: unknown = await readBody(event).catch(() => null);
  const { cvId, depth } = (body ?? {}) as { cvId?: unknown; depth?: unknown };
  if (!isAiDepth(depth) || !isValidSavedCvId(cvId)) {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to read.' });
  }

  const lock = await acquireCvReadLock(uid);
  try {
    // checked inside the lock, so a read that waited behind another sees that one's marker
    // with the email, a free read used on a deleted account counts (openspec credits): refused
    // here, before any AI call
    const profile = await getConsumerAccount(uid, { email });
    if (!profile) {
      throw createError({ statusCode: 404, statusMessage: 'Account not found.' });
    }
    if (profile.freeCvReadUsedAt !== null) {
      throw cvError('free-read-already-used');
    }
    const { anonymisedText, employerMap } = await getSavedCvForServer(uid, cvId);
    const cv = await readCvWithAi({ anonymisedText, employerMap, depth });
    const readAt = new Date().toISOString();
    if (!(await claimFreeCvReadAndSaveResult(uid, cvId, { data: cv, depth, readAt }, { email }))) {
      throw cvError('free-read-already-used');
    }
    return { cvId, cv, depth, readAt };
  } finally {
    await releaseCvReadLock(uid, lock);
  }
});
