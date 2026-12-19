// GET /api/account/cv (openspec saved-cvs): the signed-in user's saved CVs, newest first. The
// employer maps stay on the server.
import type { SavedCvListResponse } from '../../../../shared/utils/cvUpload';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { listSavedCvs } from '../../../utils/cv/saved';

export default defineConsumerHandler(async (event): Promise<SavedCvListResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvList');
  const { uid } = await requireConsumer(event);
  return { cvs: await listSavedCvs(uid) };
});
