// POST /api/account/cv/confirm (openspec cv-upload, saved-cvs): applies the user's confirmed name
// and employer choice to the text the upload returned, and returns the anonymised text for the
// page to show, with a suggested name for saving it. The server redoes every step itself rather
// than trusting the page. Confirm saves no CV: POST /api/account/cv does that once the user is
// happy with the preview. Its only write is a changed pay-data choice on the profile.
import { proposeCvTitle } from '../../../../shared/utils/cvUpload';
import type { CvConfirmResponse } from '../../../../shared/utils/cvUpload';
import type { ConsumerAccountProfile } from '../../../../shared/utils/consumerAccount';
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

  // the profile is read only when needed: for the pay-data choice, or a name the CV doesn't give
  let profile: ConsumerAccountProfile | null | undefined;
  if (request.payDataConsent !== undefined) {
    profile = await getConsumerAccount(uid);
    // the time records when the choice changed (consumer-profile), so an unchanged one isn't written
    if (profile && profile.payDataConsent !== request.payDataConsent) {
      await updateConsumerProfile(uid, { payDataConsent: request.payDataConsent });
    }
  }
  let proposedTitle = proposeCvTitle(response.anonymisedText);
  if (!proposedTitle) {
    // undefined is "not read yet"; null is "read, and there's no account", so not read again
    if (profile === undefined) {
      profile = await getConsumerAccount(uid);
    }
    // the title they typed reads better as a CV name than the group's ONS name (design 6)
    proposedTitle = proposeCvTitle(
      response.anonymisedText,
      profile?.jobTitle ?? profile?.matchedRole
    );
  }
  return { ...response, proposedTitle };
});
