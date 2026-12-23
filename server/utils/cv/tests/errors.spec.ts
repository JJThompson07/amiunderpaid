import { describe, expect, it, vi } from 'vitest';
import { CV_ERROR_REASONS } from '../../../../shared/utils/cvUpload';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { cvError } = await import('../errors');

type CvHttpError = Error & { statusCode: number; statusMessage: string; data: unknown };

describe('cvError', () => {
  it.each([
    ['email-verification-required', 403],
    ['free-read-already-used', 403],
    ['insufficient-credits', 402],
    ['read-in-progress', 409],
    ['ai-unavailable', 503],
    ['ai-timeout', 503],
    ['ai-output-invalid', 503],
    ['ai-consent-required', 400],
    ['file-too-large', 413],
    ['cv-limit-reached', 409],
    ['cv-not-found', 404],
    ['invalid-cv-name', 400],
    // cv-confirm-form
    ['invalid-cv-profile', 400],
    ['cv-profile-too-large', 400],
    ['invalid-soc-code', 400],
    // cv-score
    ['score-in-progress', 409],
    ['score-not-available', 409],
    ['score-cap-reached', 429],
    ['invalid-score-answer', 400]
  ] as const)('sends %s as HTTP %i with the reason for the page', (reason, status) => {
    const error = cvError(reason) as CvHttpError;
    expect(error.statusCode).toBe(status);
    expect(error.data).toEqual({ reason });
  });

  it('never names a provider in any message (CODE_STANDARDS §9.3)', () => {
    for (const reason of CV_ERROR_REASONS) {
      const { statusMessage } = cvError(reason) as CvHttpError;
      expect(statusMessage).toBeTruthy();
      expect(statusMessage).not.toMatch(/anthropic|claude|sonnet|opus|fable/i);
      // nor the collections behind the profile checks
      expect(statusMessage).not.toMatch(
        /uk_job_groups|uk_soc_skills|cv_skill_match_cache|esco|firestore|redis/i
      );
    }
  });
});
