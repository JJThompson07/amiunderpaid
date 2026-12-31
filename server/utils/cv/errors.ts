import type { CvErrorReason } from '../../../shared/utils/cvUpload';

const MESSAGES: Record<CvErrorReason, [status: number, message: string]> = {
  'ai-consent-required': [400, 'Please agree before continuing.'],
  'ai-output-invalid': [503, 'Your CV could not be read just now.'],
  'ai-timeout': [503, 'Reading your CV took too long.'],
  'ai-unavailable': [503, 'CV reading is temporarily unavailable.'],
  'corrupt-file': [400, 'This file could not be read.'],
  'cv-limit-reached': [409, 'You have saved the most CVs allowed.'],
  'cv-not-found': [404, 'CV not found.'],
  'cv-profile-too-large': [400, 'Your profile is too long to save.'],
  'email-verification-required': [403, 'Please verify your email address first.'],
  'file-too-large': [413, 'File is too large.'],
  'free-read-already-used': [403, 'Your free CV read has been used.'],
  'insufficient-credits': [402, 'Not enough credits.'],
  'invalid-cv-name': [400, 'Enter a name for your CV.'],
  'invalid-cv-profile': [400, 'Some profile details are not valid.'],
  'invalid-score-answer': [400, 'That answer is not valid.'],
  'invalid-soc-code': [400, 'Choose a matched role.'],
  'no-extractable-text': [400, 'No text could be read from this file.'],
  'password-protected': [400, 'This file is password protected.'],
  'price-changed': [409, 'The price has changed.'],
  'processing-timeout': [503, 'Could not process this file in time.'],
  'read-in-progress': [409, 'Your CV is already being read.'],
  'score-cap-reached': [429, "You have used this month's scored saves."],
  'score-in-progress': [409, 'Your profile is already being scored.'],
  'score-not-available': [409, 'This score cannot be changed.'],
  'text-too-long': [400, 'This file has too much text.'],
  'too-many-pages': [400, 'This file has too many pages.'],
  'unsafe-archive': [400, 'This file could not be read.'],
  'unsupported-file-type': [400, 'This file type is not supported.']
};

/**
 * The h3 error for a CV upload failure: an opaque message (CODE_STANDARDS §9.3) and the
 * machine-readable `reason` the page turns into a translated explanation, with any figure that
 * explanation needs (a changed price's new `cost`).
 */
export const cvError = (reason: CvErrorReason, details: { cost?: number } = {}): Error =>
  createError({
    statusCode: MESSAGES[reason][0],
    statusMessage: MESSAGES[reason][1],
    data: { reason, ...details }
  });
