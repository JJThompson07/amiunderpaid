/**
 * The confirm step's checks and anonymisation (openspec cv-upload, cv-ai-reading), shared by
 * `POST /api/account/cv/confirm` and `POST /api/account/cv/read`. Both take the text the upload
 * returned and redo every step on the server, so a page that skipped or altered one (a bug or a
 * tampered request) can never send contact details or names on to the AI read.
 */
import {
  CV_MAX_NAME_LENGTH,
  CV_MAX_TEXT_LENGTH,
  EMPLOYER_MODES,
  hasEnoughCvText
} from '../../../shared/utils/cvUpload';
import type {
  CvConfirmRequest,
  CvConfirmResponse,
  EmployerMode
} from '../../../shared/utils/cvUpload';
import { applyEmployerChoice } from './employers';
import { cvError } from './errors';
import { replaceCandidateName, stripContactDetails } from './stripPersonalDetails';

const invalid = (): Error => createError({ statusCode: 400, statusMessage: 'Nothing to confirm.' });

const isCvText = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= CV_MAX_TEXT_LENGTH && hasEnoughCvText(value);

/** Confirm's request body, checked field by field, or a 400 before anything runs. */
export const parseCvConfirmRequest = (body: unknown): CvConfirmRequest => {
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

/**
 * Contact details stripped, the confirmed name replaced with `[Candidate]`, and the employer
 * choice applied, with the placeholder map for putting employer names back afterwards.
 */
export const anonymiseCvRequest = (request: CvConfirmRequest): CvConfirmResponse => {
  const anonymise = (input: string): string =>
    replaceCandidateName(stripContactDetails(input), request.candidateName);
  // remove_myself works on the user's own edit alone, so the original isn't processed for it
  const { anonymisedText, employerMap } =
    request.employerMode === 'remove_myself'
      ? applyEmployerChoice('', 'remove_myself', {
          editedText: anonymise(request.editedText ?? request.text)
        })
      : applyEmployerChoice(anonymise(request.text), request.employerMode);
  return { anonymisedText, employerMode: request.employerMode, employerMap };
};
