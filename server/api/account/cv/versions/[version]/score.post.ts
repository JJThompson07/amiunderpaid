// POST /api/account/cv/versions/[version]/score (openspec cv-score): score the latest version now.
// The page calls it for "Try scoring again", for the consent card on a version saved before 3b,
// and in the background when the list says `autoScoreDue`. May run one billed scoring read and
// use one of the month's scored saves; answers with the versions and the scoring state.
import type { CvVersionSaveResponse } from '../../../../../../shared/utils/cvConfirm';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../../utils/consumer/account';
import { cvError } from '../../../../../utils/cv/errors';
import { scoreCvVersion } from '../../../../../utils/cv/versions';
import { requireCvVersionNumber } from '../../../../../utils/cv/versionParam';

export default defineConsumerHandler(async (event): Promise<CvVersionSaveResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvScore');
  const { uid } = await requireConsumer(event);
  await limitConsumerByUser(event, uid, 'cvScore');

  const version = requireCvVersionNumber(getRouterParam(event, 'version'));
  const body: unknown = await readBody(event).catch(() => null);
  const aiConsent =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).aiConsent
      : undefined;
  if (aiConsent !== undefined && typeof aiConsent !== 'boolean') {
    throw cvError('invalid-score-answer');
  }
  return scoreCvVersion(uid, version, { aiConsent: aiConsent === true });
});
