// cspell:ignore Thamesford
import { describe, expect, it, vi } from 'vitest';
import { CV_MAX_NAME_LENGTH, CV_MAX_TEXT_LENGTH } from '../../../../shared/utils/cvUpload';

vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const { anonymiseCvRequest, parseCvConfirmRequest } = await import('../anonymise');

const TEXT = [
  'Sam Fielding',
  'sam.fielding@example.com | 07700 900123',
  '',
  'Experience',
  'Thamesford Manufacturing Ltd',
  'Shift Manager, Jan 2020 - Present',
  'Ran the night shift for Sam Fielding and a team of twelve.'
].join('\n');

const request = {
  text: TEXT,
  candidateName: 'Sam Fielding',
  employerMode: 'keep',
  aiConsent: true
};

describe('parseCvConfirmRequest', () => {
  it('returns the checked request, keeping optional fields only when sent', () => {
    expect(parseCvConfirmRequest(request)).toEqual(request);
    expect(
      parseCvConfirmRequest({
        ...request,
        employerMode: 'remove_myself',
        editedText: TEXT,
        payDataConsent: false
      })
    ).toEqual({
      ...request,
      employerMode: 'remove_myself',
      editedText: TEXT,
      payDataConsent: false
    });
    expect(parseCvConfirmRequest({ ...request, candidateName: null }).candidateName).toBeNull();
  });

  it.each<[string, unknown]>([
    ['no body', null],
    ['an array', [request]],
    ['a string', 'text'],
    ['missing text', { ...request, text: undefined }],
    ['too little text', { ...request, text: 'short' }],
    ['too much text', { ...request, text: 'a'.repeat(CV_MAX_TEXT_LENGTH + 1) }],
    ['a name that is a number', { ...request, candidateName: 3 }],
    ['a name that is too long', { ...request, candidateName: 'a'.repeat(CV_MAX_NAME_LENGTH + 1) }],
    ['an unknown employer mode', { ...request, employerMode: 'hide' }],
    ['an edit that is too short', { ...request, editedText: 'x' }],
    ['a pay-data choice that is not a boolean', { ...request, payDataConsent: 'yes' }]
  ])('refuses %s with a 400', (_label, body) => {
    expect(() => parseCvConfirmRequest(body)).toThrow(
      expect.objectContaining({ statusCode: 400, statusMessage: 'Nothing to confirm.' })
    );
  });

  it.each([false, undefined, 'true'])('needs AI consent, refusing %j', (aiConsent) => {
    expect(() => parseCvConfirmRequest({ ...request, aiConsent })).toThrow(
      expect.objectContaining({ statusCode: 400, data: { reason: 'ai-consent-required' } })
    );
  });
});

describe('anonymiseCvRequest', () => {
  it('strips contact details and the name, keeping employers when asked', () => {
    const result = anonymiseCvRequest({ ...request, employerMode: 'keep' });
    expect(result.anonymisedText).not.toMatch(/Sam|Fielding|@|07700/);
    expect(result.anonymisedText).toContain('[Candidate]');
    expect(result.anonymisedText).toContain('Thamesford Manufacturing Ltd');
    expect(result).toMatchObject({ employerMode: 'keep', employerMap: {} });
  });

  it('replaces employers with placeholders and returns the map for remove_for_me', () => {
    const result = anonymiseCvRequest({ ...request, employerMode: 'remove_for_me' });
    expect(result.anonymisedText).not.toContain('Thamesford');
    expect(result.anonymisedText).toContain('Employer 1');
    expect(result.employerMap).toEqual({ 'Employer 1': 'Thamesford Manufacturing Ltd' });
  });

  it("anonymises the user's own edit for remove_myself, ignoring the original", () => {
    const editedText = TEXT.replace('Thamesford Manufacturing Ltd', 'A large manufacturer');
    const result = anonymiseCvRequest({ ...request, employerMode: 'remove_myself', editedText });
    expect(result.anonymisedText).toContain('A large manufacturer');
    expect(result.anonymisedText).not.toMatch(/Thamesford|Sam|@|07700/);
    expect(result.employerMap).toEqual({});
  });

  it('falls back to the original text for remove_myself when no edit was sent', () => {
    const result = anonymiseCvRequest({ ...request, employerMode: 'remove_myself' });
    expect(result.anonymisedText).toContain('Thamesford Manufacturing Ltd');
    expect(result.anonymisedText).not.toMatch(/Sam|@/);
  });
});
