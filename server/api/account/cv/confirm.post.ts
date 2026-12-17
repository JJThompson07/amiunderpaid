// POST /api/account/cv/confirm (openspec cv-upload): applies the user's confirmed name and
// employer choice to the text the upload returned, and returns the anonymised text for the page to
// show. The server redoes every step itself rather than trusting the page. Nothing from the CV is
// saved (Josh, 2026-12-15); the only write is a changed pay-data choice on the profile.
import type { CvConfirmResponse } from '../../../../shared/utils/cvUpload';
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled,
  updateConsumerProfile
} from '../../../utils/consumer/account';
import { anonymiseCvRequest, parseCvConfirmRequest } from '../../../utils/cv/anonymise';

export default defineConsumerHandler(async (event): Promise<CvConfirmResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvConfirm');
  const { uid } = await requireConsumer(event);
  const request = parseCvConfirmRequest(await readBody(event).catch(() => null));
  const response = anonymiseCvRequest(request);

  if (request.payDataConsent !== undefined) {
    const profile = await getConsumerAccount(uid);
    // the time records when the choice changed (consumer-profile), so an unchanged one isn't written
    if (profile && profile.payDataConsent !== request.payDataConsent) {
      await updateConsumerProfile(uid, { payDataConsent: request.payDataConsent });
    }
  }
  return response;
});
