import { describe, expect, it } from 'vitest';
import {
  CV_MAX_FILE_BYTES,
  hasEnoughCvText,
  isCvErrorReason,
  restoreEmployerPlaceholders,
  validateCvFileClient
} from '../cvUpload';

describe('validateCvFileClient', () => {
  it('accepts a .docx or .pdf up to 4 MB, whatever the case of the extension', () => {
    expect(validateCvFileClient({ name: 'cv.docx', size: 1000 })).toBeNull();
    expect(validateCvFileClient({ name: 'CV.PDF', size: CV_MAX_FILE_BYTES })).toBeNull();
  });

  it('rejects a file over 4 MB before anything else', () => {
    expect(validateCvFileClient({ name: 'cv.txt', size: CV_MAX_FILE_BYTES + 1 })).toBe(
      'file-too-large'
    );
  });

  it('rejects other extensions and empty files', () => {
    expect(validateCvFileClient({ name: 'cv.doc', size: 1000 })).toBe('unsupported-file-type');
    expect(validateCvFileClient({ name: 'cv.pdf.exe', size: 1000 })).toBe('unsupported-file-type');
    expect(validateCvFileClient({ name: 'cv.pdf', size: 0 })).toBe('unsupported-file-type');
  });
});

describe('isCvErrorReason', () => {
  it('knows the reasons the server sends and nothing else', () => {
    expect(isCvErrorReason('too-many-pages')).toBe(true);
    for (const reason of [
      'email-verification-required',
      'free-read-already-used',
      'read-in-progress',
      'ai-unavailable',
      'ai-timeout',
      'ai-output-invalid'
    ]) {
      expect(isCvErrorReason(reason)).toBe(true);
    }
    expect(isCvErrorReason('something-else')).toBe(false);
    expect(isCvErrorReason(undefined)).toBe(false);
  });
});

describe('restoreEmployerPlaceholders', () => {
  const map = Object.fromEntries(
    Array.from({ length: 11 }, (_, index) => [`Employer ${index + 1}`, `Company ${index + 1}`])
  );

  it('swaps Employer 10 whole, never as Employer 1 followed by 0', () => {
    expect(restoreEmployerPlaceholders('Employer 10 then Employer 1.', map)).toBe(
      'Company 10 then Company 1.'
    );
  });

  it('does not re-match inside a restored name', () => {
    expect(
      restoreEmployerPlaceholders('Employer 1 and Employer 2', {
        'Employer 1': 'Employer 2 Holdings',
        'Employer 2': 'Fold Studio'
      })
    ).toBe('Employer 2 Holdings and Fold Studio');
  });

  it('restores every string in a structured value and leaves other values alone', () => {
    expect(
      restoreEmployerPlaceholders(
        { roles: [{ employer: 'Employer 2', years: 3, current: true, note: null }] },
        map
      )
    ).toEqual({ roles: [{ employer: 'Company 2', years: 3, current: true, note: null }] });
  });

  it('returns the input unchanged when the map is empty', () => {
    expect(restoreEmployerPlaceholders('Employer 1', {})).toBe('Employer 1');
  });
});

describe('hasEnoughCvText', () => {
  it('counts only non-whitespace characters against the 50-character minimum', () => {
    expect(hasEnoughCvText('a'.repeat(50))).toBe(true);
    expect(hasEnoughCvText(`${'a '.repeat(49)}\n\n`)).toBe(false);
  });
});
