import { describe, expect, it } from 'vitest';
import {
  cvErrorCount,
  cvErrorKey,
  cvErrorParams,
  cvErrorReason,
  isReadRefusal
} from '../cvErrorMessage';

describe('cvErrorReason', () => {
  it('reads the reason from an h3 error or a local one', () => {
    expect(cvErrorReason({ data: { data: { reason: 'cv-not-found' } } })).toBe('cv-not-found');
    expect(cvErrorReason({ reason: 'file-too-large' })).toBe('file-too-large');
    expect(cvErrorReason({ data: { data: { reason: 7 } } })).toBeUndefined();
    expect(cvErrorReason(null)).toBeUndefined();
  });
});

describe('cvErrorKey', () => {
  it('uses the reason when it is a known one', () => {
    expect(cvErrorKey({ data: { data: { reason: 'cv-limit-reached' } }, statusCode: 409 })).toBe(
      'account.cv.errors.cv-limit-reached'
    );
    expect(cvErrorKey({ reason: 'invalid-cv-name' })).toBe('account.cv.errors.invalid-cv-name');
  });

  it('falls back to the status, then to a general message', () => {
    expect(cvErrorKey({ response: { status: 413 } })).toBe('account.cv.errors.file-too-large');
    expect(cvErrorKey({ statusCode: 404 })).toBe('account.consumer.errors.not-found');
    expect(cvErrorKey({ statusCode: 402 })).toBe('account.cv.errors.insufficient-credits');
    expect(cvErrorKey({ data: { data: { reason: 'unknown' } }, statusCode: 400 })).toBe(
      'account.cv.errors.invalid'
    );
    expect(cvErrorKey({ statusCode: 418 })).toBe('account.consumer.errors.unexpected');
    expect(cvErrorKey(new Error('network'))).toBe('account.consumer.errors.unexpected');
  });
});

describe('cvErrorParams', () => {
  it("passes on a changed price's new cost, and nothing else", () => {
    expect(cvErrorParams({ data: { data: { reason: 'price-changed', cost: 4 } } })).toEqual({
      cost: 4
    });
    expect(cvErrorParams({ data: { data: { cost: '4' } } })).toEqual({});
    expect(cvErrorParams(null)).toEqual({});
  });
});

describe('isReadRefusal', () => {
  it('tells a refusal before the AI from a read that failed', () => {
    expect(
      ['free-read-already-used', 'insufficient-credits', 'price-changed'].map(isReadRefusal)
    ).toEqual([true, true, true]);
    expect(isReadRefusal('ai-unavailable')).toBe(false);
    expect(isReadRefusal(undefined)).toBe(false);
  });
});

describe('cvErrorCount', () => {
  it("counts by a changed price's cost, and 1 for a one-form message", () => {
    expect(cvErrorCount({ data: { data: { reason: 'price-changed', cost: 3 } } })).toBe(3);
    expect(cvErrorCount({ data: { data: { reason: 'cv-not-found' } } })).toBe(1);
  });
});
