// POST /api/account/cv (openspec saved-cvs): save a confirmed CV. It takes confirm's request plus
// a name and whether it's the CV in use, anonymises the text again on the server (never trusting
// the page's copy of the preview) and saves that, within the 10-CV limit. Never the file or
// contact details; the employer map is kept so a later read can put real names back.
import { normalizeSavedCvName } from '../../../../shared/utils/cvUpload';
import type { SavedCvSaveResponse } from '../../../../shared/utils/cvUpload';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { anonymiseCvRequest, parseCvConfirmRequest } from '../../../utils/cv/anonymise';
import { cvError } from '../../../utils/cv/errors';
import { saveSavedCv } from '../../../utils/cv/saved';

export default defineConsumerHandler(async (event): Promise<SavedCvSaveResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvSave');
  const { uid } = await requireConsumer(event);
  await limitConsumerByUser(event, uid, 'cvSave');

  const body: unknown = await readBody(event).catch(() => null);
  const request = parseCvConfirmRequest(body);
  const { name: rawName, inUse } = body as { name?: unknown; inUse?: unknown };
  const name = normalizeSavedCvName(rawName);
  if (!name) {
    throw cvError('invalid-cv-name');
  }
  if (inUse !== undefined && typeof inUse !== 'boolean') {
    throw createError({ statusCode: 400, statusMessage: 'Nothing to save.' });
  }
  const { anonymisedText, employerMode, employerMap } = anonymiseCvRequest(request);
  const cv = await saveSavedCv(uid, {
    name,
    anonymisedText,
    employerMode,
    employerMap,
    ...(inUse === undefined ? {} : { inUse })
  });
  setResponseStatus(event, 201);
  return { cv };
});
