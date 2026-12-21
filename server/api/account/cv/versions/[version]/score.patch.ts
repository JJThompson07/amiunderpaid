// PATCH /api/account/cv/versions/[version]/score (openspec cv-score): an in-place answer on the
// latest scored version (not relevant, sort or keep the role order, a word that is correct, the
// skills checklist). Counted again by our rules alone: no AI call and no scored save. Anything
// but the latest scored version is a 409.
import type { CvVersionSaveResponse } from '../../../../../../shared/utils/cvConfirm';
import { parseCvScoreAnswerRequest } from '../../../../../../shared/utils/cvScore';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../../utils/consumer/account';
import { cvError } from '../../../../../utils/cv/errors';
import { answerCvScore } from '../../../../../utils/cv/versions';
import { requireCvVersionNumber } from '../../../../../utils/cv/versionParam';

export default defineConsumerHandler(async (event): Promise<CvVersionSaveResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvScoreAnswer');
  const { uid } = await requireConsumer(event);
  await limitConsumerByUser(event, uid, 'cvScoreAnswer');

  const version = requireCvVersionNumber(getRouterParam(event, 'version'));
  const answer = parseCvScoreAnswerRequest(await readBody(event).catch(() => null));
  if (!answer) {
    throw cvError('invalid-score-answer');
  }
  return answerCvScore(uid, version, answer);
});
