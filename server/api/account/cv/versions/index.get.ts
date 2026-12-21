// GET /api/account/cv/versions (openspec cv-confirm-form): the signed-in user's confirmed career
// profile versions, newest first, at most the last 10, with the CV score state (openspec cv-score).
// Never calls the AI: `autoScoreDue` tells the page to score the latest version in the background.
import type { CvVersionListResponse } from '../../../../../shared/utils/cvConfirm';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { listCvVersions } from '../../../../utils/cv/versions';

export default defineConsumerHandler(async (event): Promise<CvVersionListResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvVersionList');
  const { uid } = await requireConsumer(event);
  return listCvVersions(uid);
});
