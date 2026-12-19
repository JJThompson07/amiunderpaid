// PATCH /api/account/cv/[id] (openspec saved-cvs): rename a saved CV, or make it the one in use.
// Returns the CV and the whole list, since moving "in use" changes another CV too.
import type { SavedCvUpdateResponse } from '../../../../shared/utils/cvUpload';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../utils/consumer/account';
import { parseCvUpdateRequest, requireSavedCvId, updateSavedCv } from '../../../utils/cv/saved';

export default defineConsumerHandler(async (event): Promise<SavedCvUpdateResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvUpdate');
  const { uid } = await requireConsumer(event);
  const cvId = requireSavedCvId(getRouterParam(event, 'id'));
  const update = parseCvUpdateRequest(await readBody(event).catch(() => null));
  return updateSavedCv(uid, cvId, update);
});
