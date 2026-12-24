// cspell:ignore Siobhán loginhelp
import {
  CONSUMER_DISPLAY_NAME_MAX,
  CONSUMER_DISPLAY_NAME_MIN,
  CONSUMER_JOB_TITLE_MAX,
  CONSUMER_LOCATION_MAX,
  CONSUMER_PDF_NAME_MAX,
  CONSUMER_SALARY_MAX,
  isConsumerProfileComplete,
  isValidSocCode,
  normalizeConsumerJobTitle,
  normalizeConsumerSalary,
  normalizeDisplayName,
  normalizeLocationInput,
  normalizePdfName,
  normalizePensionMethod,
  normalizePensionPct,
  normalizeStudentLoan,
  safeAccountRedirect,
  STUDENT_LOAN_PLANS
} from '../consumerAccount';
import type { ConsumerAccountProfile } from '../consumerAccount';
import { describe, expect, it } from 'vitest';

describe('normalizeDisplayName', () => {
  it('trims and collapses inner spaces', () => {
    expect(normalizeDisplayName('  Alex   Dev  ')).toBe('Alex Dev');
  });

  it('accepts letters in any script', () => {
    expect(normalizeDisplayName('Zoë')).toBe('Zoë');
    expect(normalizeDisplayName('Siobhán')).toBe('Siobhán');
    expect(normalizeDisplayName('李雷')).toBe('李雷');
  });

  it('holds 2 to 50 characters after trimming', () => {
    expect(CONSUMER_DISPLAY_NAME_MIN).toBe(2);
    expect(CONSUMER_DISPLAY_NAME_MAX).toBe(50);
    expect(normalizeDisplayName('A')).toBeNull();
    expect(normalizeDisplayName(' A ')).toBeNull();
    expect(normalizeDisplayName('Al')).toBe('Al');
    expect(normalizeDisplayName('a'.repeat(50))).toBe('a'.repeat(50));
    expect(normalizeDisplayName('a'.repeat(51))).toBeNull();
  });

  it('counts characters, not UTF-16 units', () => {
    expect(normalizeDisplayName('😀'.repeat(50))).toBe('😀'.repeat(50));
  });

  it.each([undefined, null, 42, {}, '', '   ', 'Al\u0000ex', 'Al\nex', 'Al\u0085ex'])(
    'refuses %j',
    (value) => {
      expect(normalizeDisplayName(value)).toBeNull();
    }
  );
});

describe('safeAccountRedirect', () => {
  it.each(['/account', '/account/settings', '/salary/nurse/uk?compare=1', '/'])(
    'keeps the same-site path %s',
    (path) => {
      expect(safeAccountRedirect(path)).toBe(path);
    }
  );

  it.each([
    undefined,
    42,
    '',
    'account',
    'https://evil.example/x',
    '//evil.example/x',
    '/\\evil.example',
    '/\t/evil.example',
    '/\n/evil.example',
    '/account/login',
    '/account/login?redirect=/account',
    '/account/signup',
    '/account/signup/'
  ])('falls back for %j', (value) => {
    expect(safeAccountRedirect(value)).toBe('/account');
  });

  it('uses the given fallback', () => {
    expect(safeAccountRedirect('//x', '/account/settings')).toBe('/account/settings');
  });

  it('keeps paths that only start like the auth pages', () => {
    expect(safeAccountRedirect('/account/loginhelp')).toBe('/account/loginhelp');
  });
});

describe('normalizeConsumerSalary', () => {
  it('keeps whole pounds from 1 to 10m', () => {
    expect(CONSUMER_SALARY_MAX).toBe(10_000_000);
    expect(normalizeConsumerSalary(1)).toBe(1);
    expect(normalizeConsumerSalary(45_000)).toBe(45_000);
    expect(normalizeConsumerSalary(10_000_000)).toBe(10_000_000);
  });

  it('rounds to whole pounds', () => {
    expect(normalizeConsumerSalary(45_000.4)).toBe(45_000);
    expect(normalizeConsumerSalary(45_000.5)).toBe(45_001);
  });

  it.each([
    0,
    -1,
    0.4,
    10_000_001,
    Number.NaN,
    Infinity,
    -Infinity,
    '45000',
    true,
    null,
    undefined
  ])('refuses %j', (value) => {
    expect(normalizeConsumerSalary(value)).toBeNull();
  });
});

describe('isValidSocCode', () => {
  it.each(['2134', '1111', '9269'])('accepts %s', (code) => {
    expect(isValidSocCode(code)).toBe(true);
  });

  it.each(['213', '21345', ' 2134', 'abcd', '', 2134, null])('refuses %j', (code) => {
    expect(isValidSocCode(code)).toBe(false);
  });
});

describe('normalizeLocationInput', () => {
  it('trims and collapses spaces', () => {
    expect(normalizeLocationInput('  CV34   4AB ')).toBe('CV34 4AB');
    expect(normalizeLocationInput('Warwick')).toBe('Warwick');
  });

  it('holds at most 100 characters', () => {
    expect(CONSUMER_LOCATION_MAX).toBe(100);
    expect(normalizeLocationInput('a'.repeat(100))).toBe('a'.repeat(100));
    expect(normalizeLocationInput('a'.repeat(101))).toBeNull();
  });

  it.each(['', '   ', 'War\u0000wick', 42, null])('refuses %j', (value) => {
    expect(normalizeLocationInput(value)).toBeNull();
  });
});

describe('normalizePdfName', () => {
  it('trims and collapses inner spaces, keeping casing and punctuation', () => {
    expect(normalizePdfName('  Sam   O\u2019Neill-Taylor ')).toBe('Sam O\u2019Neill-Taylor');
    expect(normalizePdfName('Zoë Ng')).toBe('Zoë Ng');
  });

  it('allows 2 to 80 characters with a letter or digit', () => {
    expect(normalizePdfName('A')).toBeNull();
    expect(normalizePdfName('Al')).toBe('Al');
    expect(normalizePdfName('a'.repeat(CONSUMER_PDF_NAME_MAX))).toHaveLength(CONSUMER_PDF_NAME_MAX);
    expect(normalizePdfName('a'.repeat(CONSUMER_PDF_NAME_MAX + 1))).toBeNull();
    expect(normalizePdfName('-- ..')).toBeNull();
  });

  it('refuses control characters and anything that is not text', () => {
    expect(normalizePdfName('Sam\u0000Taylor')).toBeNull();
    expect(normalizePdfName('Sam\nTaylor')).toBeNull();
    expect(normalizePdfName(42)).toBeNull();
    expect(normalizePdfName(null)).toBeNull();
  });
});

describe('normalizeConsumerJobTitle', () => {
  it('trims and collapses inner spaces, keeping casing and punctuation', () => {
    expect(normalizeConsumerJobTitle('  Senior   Platform\u00a0Engineer ')).toBe(
      'Senior Platform Engineer'
    );
    expect(normalizeConsumerJobTitle('C# / .NET Developer (R&D)')).toBe(
      'C# / .NET Developer (R&D)'
    );
    expect(normalizeConsumerJobTitle('工程师')).toBe('工程师');
  });

  it('counts code points, from 2 up to the cap', () => {
    expect(normalizeConsumerJobTitle('QA')).toBe('QA');
    expect(normalizeConsumerJobTitle('🚀1')).toBe('🚀1');
    expect(normalizeConsumerJobTitle('a'.repeat(CONSUMER_JOB_TITLE_MAX))).toHaveLength(
      CONSUMER_JOB_TITLE_MAX
    );
    expect(normalizeConsumerJobTitle('a'.repeat(CONSUMER_JOB_TITLE_MAX + 1))).toBeNull();
  });

  it.each([
    '',
    '  ',
    'A',
    ' A ',
    '---',
    '!?',
    'Dev\nOps',
    'Dev\tOps',
    'Dev\u0085',
    42,
    null,
    undefined
  ])('refuses %j', (value) => {
    expect(normalizeConsumerJobTitle(value)).toBeNull();
  });
});

describe('isConsumerProfileComplete', () => {
  const complete: ConsumerAccountProfile = {
    uid: 'u1',
    displayName: 'Alex',
    country: 'uk',
    salary: 45_000,
    jobTitle: 'Senior Platform Engineer',
    socCode: '2134',
    matchedRole: 'Programmers and software development professionals',
    location: 'West Midlands',
    locationGss: 'E12000005',
    homeLocation: null,
    homeLocationGss: null,
    liveWhereYouWork: false,
    studentLoan: null,
    pensionPct: null,
    pensionMethod: null,
    payDataConsent: false,
    payDataConsentAt: null,
    freeCvReadUsedAt: null,
    freeCvReadDepth: null,
    defaultAiDepth: null,
    pdfName: null,
    reportStyle: 'bold',
    aiProfileConsentAt: null,
    scoreUsage: null,
    createdAt: '2026-12-14T10:00:00.000Z',
    updatedAt: '2026-12-14T10:00:00.000Z'
  };

  it('is true once salary, role and location are saved, whatever the consent', () => {
    expect(isConsumerProfileComplete(complete)).toBe(true);
  });

  it.each(['salary', 'socCode', 'jobTitle', 'matchedRole', 'location'] as const)(
    'is false while %s is missing',
    (field) => {
      expect(isConsumerProfileComplete({ ...complete, [field]: null })).toBe(false);
    }
  );

  it('is false with no profile', () => {
    expect(isConsumerProfileComplete(null)).toBe(false);
  });
});

describe('normalizeStudentLoan', () => {
  it('keeps each plan, and reads null or "none" as no loan', () => {
    for (const plan of STUDENT_LOAN_PLANS) {
      expect(normalizeStudentLoan(plan)).toBe(plan);
    }
    expect(normalizeStudentLoan(null)).toBeNull();
    expect(normalizeStudentLoan('none')).toBeNull();
  });

  it('is undefined for an unknown plan or a non-string', () => {
    expect(normalizeStudentLoan('plan9')).toBeUndefined();
    expect(normalizeStudentLoan('')).toBeUndefined();
    expect(normalizeStudentLoan(2)).toBeUndefined();
    expect(normalizeStudentLoan(undefined)).toBeUndefined();
  });
});

describe('normalizePensionPct', () => {
  it('keeps 0 to 100 exactly as entered, never rounded', () => {
    expect(normalizePensionPct(0)).toBe(0);
    expect(normalizePensionPct(100)).toBe(100);
    expect(normalizePensionPct(5)).toBe(5);
    expect(normalizePensionPct(7.456)).toBe(7.456);
  });

  it('reads null or an empty string as no pension', () => {
    expect(normalizePensionPct(null)).toBeNull();
    expect(normalizePensionPct('')).toBeNull();
  });

  it('is undefined out of range, not a number, or a numeric string', () => {
    expect(normalizePensionPct(-1)).toBeUndefined();
    expect(normalizePensionPct(100.01)).toBeUndefined();
    expect(normalizePensionPct(Number.NaN)).toBeUndefined();
    expect(normalizePensionPct(Number.POSITIVE_INFINITY)).toBeUndefined();
    expect(normalizePensionPct('5abc')).toBeUndefined();
    expect(normalizePensionPct('5')).toBeUndefined();
  });
});

describe('normalizePensionMethod', () => {
  it('keeps each method, and null as unset', () => {
    expect(normalizePensionMethod('salary_sacrifice')).toBe('salary_sacrifice');
    expect(normalizePensionMethod('net_pay')).toBe('net_pay');
    expect(normalizePensionMethod('relief_at_source')).toBe('relief_at_source');
    expect(normalizePensionMethod(null)).toBeNull();
  });

  it('is undefined for anything else', () => {
    expect(normalizePensionMethod('cash')).toBeUndefined();
    expect(normalizePensionMethod('')).toBeUndefined();
    expect(normalizePensionMethod(undefined)).toBeUndefined();
  });
});
