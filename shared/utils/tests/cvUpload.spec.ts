import { describe, expect, it } from 'vitest';
import {
  countCvWords,
  CV_MAX_FILE_BYTES,
  CV_SAVED_NAME_MAX,
  hasEnoughCvText,
  isCvErrorReason,
  normalizeSavedCvName,
  proposeCvTitle,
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
    expect(isCvErrorReason('score-cap-reached')).toBe(true);
    expect(isCvErrorReason('score-in-progress')).toBe(true);
    for (const reason of [
      'email-verification-required',
      'free-read-already-used',
      // spend-credits
      'insufficient-credits',
      'price-changed',
      'read-in-progress',
      'ai-unavailable',
      'ai-timeout',
      'ai-output-invalid',
      // cv-confirm-form
      'invalid-cv-profile',
      'cv-profile-too-large',
      'invalid-soc-code'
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

describe('normalizeSavedCvName', () => {
  it('trims and collapses inner runs of spaces', () => {
    expect(normalizeSavedCvName('  Platform   engineering CV ')).toBe('Platform engineering CV');
  });

  it('accepts 1 to 60 characters, counting emoji as one each', () => {
    expect(normalizeSavedCvName('A')).toBe('A');
    expect(normalizeSavedCvName('x'.repeat(CV_SAVED_NAME_MAX))).toHaveLength(CV_SAVED_NAME_MAX);
    expect(normalizeSavedCvName('🚀'.repeat(CV_SAVED_NAME_MAX))).toBe('🚀'.repeat(60));
    expect(normalizeSavedCvName('x'.repeat(CV_SAVED_NAME_MAX + 1))).toBeNull();
  });

  it('refuses an empty name, a non-string and control characters', () => {
    expect(normalizeSavedCvName('   ')).toBeNull();
    expect(normalizeSavedCvName('')).toBeNull();
    expect(normalizeSavedCvName(42)).toBeNull();
    expect(normalizeSavedCvName(null)).toBeNull();
    expect(normalizeSavedCvName('CV\nsecond line')).toBeNull();
    expect(normalizeSavedCvName('CV\tname')).toBeNull();
    expect(normalizeSavedCvName('CV\u0085')).toBeNull();
  });
});

describe('proposeCvTitle', () => {
  it('turns a tab in the title line into a space, so the suggestion passes the name check', () => {
    const title = proposeCvTitle('[Candidate]\nSenior\tEngineer\nLeeds');
    expect(title).toBe('Senior Engineer');
    expect(normalizeSavedCvName(title)).toBe(title);
  });

  it('suggests nothing from a fallback the name check would refuse', () => {
    expect(proposeCvTitle('[Candidate]', 'Analyst\u0001')).toBeNull();
    expect(proposeCvTitle('[Candidate]', 'Data\tAnalyst')).toBe('Data Analyst');
  });

  it('takes the job title under [Candidate]', () => {
    const text = '[Candidate]\nSenior Platform Engineer\n\nSUMMARY\nPlatform engineer with 9 years';
    expect(proposeCvTitle(text)).toBe('Senior Platform Engineer');
  });

  it('skips headings, dates, contact leftovers and places', () => {
    const text = [
      'Curriculum Vitae',
      '[Candidate]',
      'Leeds, West Yorkshire',
      'Profile:',
      'Shift Manager'
    ].join('\n');
    expect(proposeCvTitle(text)).toBe('Shift Manager');
    expect(proposeCvTitle('[Candidate]\n2020 - present\nwww | x\nNurse')).toBe('Nurse');
  });

  it('skips lines holding a removed link (openspec cv-score)', () => {
    expect(proposeCvTitle('[Candidate]\n[Link]\nPortfolio [Link]\nData Analyst')).toBe(
      'Data Analyst'
    );
  });

  it('looks at the top four lines only, then falls back to the profile title', () => {
    const text = 'SUMMARY\nEXPERIENCE\nEDUCATION\nSKILLS\nChef';
    expect(proposeCvTitle(text)).toBeNull();
    expect(proposeCvTitle(text, '  Chefs ')).toBe('Chefs');
  });

  it('skips a sentence or a line that is too long', () => {
    const long = 'A very long line that goes on and on about many things';
    expect(proposeCvTitle(`[Candidate]\n${long}`)).toBeNull();
    expect(proposeCvTitle(`[Candidate]\n${'Engineer'.repeat(8)}`)).toBeNull();
  });

  it('cuts a long profile title at a word break, or hard when it has none', () => {
    const fallback = 'Programmers and software development professionals not elsewhere classified';
    const title = proposeCvTitle('', fallback) ?? '';
    expect(title).toBe('Programmers and software development professionals not');
    expect([...title].length).toBeLessThanOrEqual(CV_SAVED_NAME_MAX);
    expect(proposeCvTitle('', 'x'.repeat(70))).toBe('x'.repeat(CV_SAVED_NAME_MAX));
  });

  it('returns null with no title and no fallback', () => {
    expect(proposeCvTitle('[Candidate]\n\u000C\n', null)).toBeNull();
    expect(proposeCvTitle('', '   ')).toBeNull();
  });
});

describe('countCvWords', () => {
  it('counts words across lines and page breaks', () => {
    expect(countCvWords('[Candidate]\nShift Manager\u000C\n  Ran nights ')).toBe(5);
    expect(countCvWords('   ')).toBe(0);
  });
});
