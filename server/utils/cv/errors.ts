import type { CvErrorReason } from '../../../shared/utils/cvUpload';

const MESSAGES: Record<CvErrorReason, [status: number, message: string]> = {
  'ai-consent-required': [400, 'Please agree before continuing.'],
  'corrupt-file': [400, 'This file could not be read.'],
  'file-too-large': [413, 'File is too large.'],
  'no-extractable-text': [400, 'No text could be read from this file.'],
  'password-protected': [400, 'This file is password protected.'],
  'processing-timeout': [503, 'Could not process this file in time.'],
  'text-too-long': [400, 'This file has too much text.'],
  'too-many-pages': [400, 'This file has too many pages.'],
  'unsafe-archive': [400, 'This file could not be read.'],
  'unsupported-file-type': [400, 'This file type is not supported.']
};

/**
 * The h3 error for a CV upload failure: an opaque message (CODE_STANDARDS §9.3) and the
 * machine-readable `reason` the page turns into a translated explanation.
 */
export const cvError = (reason: CvErrorReason): Error => {
  const [statusCode, statusMessage] = MESSAGES[reason];
  return createError({ statusCode, statusMessage, data: { reason } });
};
