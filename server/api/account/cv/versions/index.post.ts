// POST /api/account/cv/versions (openspec cv-confirm-form): save the confirmed career profile as a
// new numbered version. Every field is checked again here; any band or matched role the page sends
// is dropped, and the server works both out itself. Free: no credits, no AI call.
import { parseCvVersionSaveRequest } from '../../../../../shared/utils/cvConfirm';
import type { CvVersionSaveResponse } from '../../../../../shared/utils/cvConfirm';
import {
  defineConsumerHandler,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer,
  requireConsumerAccountsEnabled
} from '../../../../utils/consumer/account';
import { cvError } from '../../../../utils/cv/errors';
import { saveCvVersion } from '../../../../utils/cv/versions';

export default defineConsumerHandler(async (event): Promise<CvVersionSaveResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvVersionSave');
  const { uid } = await requireConsumer(event);
  await limitConsumerByUser(event, uid, 'cvVersionSave');

  const body: unknown = await readBody(event).catch(() => null);
  const request = parseCvVersionSaveRequest(body);
  if (!request) {
    throw cvError('invalid-cv-profile');
  }
  const result = await saveCvVersion(uid, request);
  setResponseStatus(event, 201);
  return result;
});
