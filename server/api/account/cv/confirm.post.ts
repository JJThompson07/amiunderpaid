// POST /api/account/cv/confirm (openspec cv-upload): applies the user's confirmed name and
// employer choice to the text the upload returned, and returns the anonymised text for the page to
// show. The server redoes every step itself rather than trusting the page. Nothing from the CV is
// saved (Josh, 2026-12-15); the only write is a changed pay-data choice on the profile.
import {
  CV_MAX_NAME_LENGTH,
  CV_MAX_TEXT_LENGTH,
  CV_MIN_TEXT_LENGTH,
  EMPLOYER_MODES
} from '../../../../shared/utils/cvUpload';
import type {
  CvConfirmRequest,
  CvConfirmResponse,
  EmployerMode
} from '../../../../shared/utils/cvUpload';
import {
  defineConsumerHandler,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer,
  requireConsumerAccountsEnabled,
  updateConsumerProfile
} from '../../../utils/consumer/account';
import { applyEmployerChoice } from '../../../utils/cv/employers';
import { cvError } from '../../../utils/cv/errors';
import { replaceCandidateName, stripContactDetails } from '../../../utils/cv/stripPersonalDetails';

const invalid = (): Error => createError({ statusCode: 400, statusMessage: 'Nothing to confirm.' });

const isCvText = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= CV_MAX_TEXT_LENGTH &&
  value.replace(/\s/g, '').length >= CV_MIN_TEXT_LENGTH;

/** The request body, checked field by field, or a 400 before anything runs. */
const parseRequest = (body: unknown): CvConfirmRequest => {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid();
  }
  const input = body as Record<string, unknown>;
  const { text, candidateName, employerMode, editedText, aiConsent, payDataConsent } = input;
  if (
    !isCvText(text) ||
    !(
      candidateName === null ||
      (typeof candidateName === 'string' && candidateName.length <= CV_MAX_NAME_LENGTH)
    ) ||
    !(EMPLOYER_MODES as readonly unknown[]).includes(employerMode) ||
    !(editedText === undefined || isCvText(editedText)) ||
    !(payDataConsent === undefined || typeof payDataConsent === 'boolean')
  ) {
    throw invalid();
  }
  if (aiConsent !== true) {
    throw cvError('ai-consent-required');
  }
  return {
    text,
    candidateName,
    employerMode: employerMode as EmployerMode,
    ...(editedText === undefined ? {} : { editedText }),
    aiConsent,
    ...(payDataConsent === undefined ? {} : { payDataConsent })
  };
};

export default defineConsumerHandler(async (event): Promise<CvConfirmResponse> => {
  requireConsumerAccountsEnabled();
  await limitConsumerByIp(event, 'cvConfirm');
  const { uid } = await requireConsumer(event);
  const request = parseRequest(await readBody(event).catch(() => null));

  const anonymise = (input: string): string =>
    replaceCandidateName(stripContactDetails(input), request.candidateName);
  // remove_myself works on the user's own edit alone, so the original isn't processed for it
  const { anonymisedText, employerMap } =
    request.employerMode === 'remove_myself'
      ? applyEmployerChoice('', 'remove_myself', {
          editedText: anonymise(request.editedText ?? request.text)
        })
      : applyEmployerChoice(anonymise(request.text), request.employerMode);

  if (request.payDataConsent !== undefined) {
    const profile = await getConsumerAccount(uid);
    // the time records when the choice changed (consumer-profile), so an unchanged one isn't written
    if (profile && profile.payDataConsent !== request.payDataConsent) {
      await updateConsumerProfile(uid, { payDataConsent: request.payDataConsent });
    }
  }
  return { anonymisedText, employerMode: request.employerMode, employerMap };
});
