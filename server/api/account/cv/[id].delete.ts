// DELETE /api/account/cv/[id] (openspec saved-cvs): delete a saved CV and its AI read. When it was
// the CV in use, the newest remaining one takes over. The free read is not given back.
import type { SavedCvDeleteResponse } from '../../../../shared/utils/cvUpload';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { deleteSavedCv, requireSavedCvId } from '../../../utils/cv/saved';

export default defineConsumerHandler(async (event): Promise<SavedCvDeleteResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvDelete');
  const { uid } = await requireConsumer(event);
  return deleteSavedCv(uid, requireSavedCvId(getRouterParam(event, 'id')));
});
