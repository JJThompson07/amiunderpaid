import { describe, expect, it } from 'vitest';
import {
  type ConfirmedCvProfile,
  confirmedProfileFromCvRead,
  CV_PROFILE_LIST_LIMITS,
  CV_PROFILE_TEXT_LIMITS,
  cvVersionByteSize,
  emptyConfirmedProfile,
  normalizeConfirmedCvProfile,
  parseCvVersionSaveRequest
} from '../cvConfirm';
import type { CvReadData } from '../cvRead';

const role = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  title: 'Senior Platform Engineer',
  employer: 'Acme Systems',
  start: '2022-06',
  end: 'present',
  partTime: false,
  responsibilities: ['Run the platform team'],
  achievements: ['Cut deploy time by 40%'],
  socCode: '2134',
  matchedRole: 'Programmers and software development professionals',
  ...overrides
});

const profile = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  summary: 'Platform engineer.\nTen years in operations.',
  roles: [role()],
  careerBreaks: [{ start: '2018-06', end: '2018-08' }],
  skills: ['Kubernetes', 'Terraform'],
  education: [
    {
      level: 'Degree',
      title: 'BSc Computing',
      institution: 'Leeds',
      grade: '2:1',
      endYear: '2014',
      status: 'completed'
    }
  ],
  certifications: [{ name: 'CKA', status: 'held' }],
  projects: [
    { kind: 'volunteering', title: 'Code club', description: null, start: '2020', end: null }
  ],
  languages: [{ language: 'Welsh', level: 'Conversational' }],
  ...overrides
});

const valid = (value: unknown): ConfirmedCvProfile => {
  const result = normalizeConfirmedCvProfile(value);
  expect(result).not.toBeNull();
  return result!;
};

describe('US job groups on the confirmed profile (openspec us-accounts-profile)', () => {
  it('keeps a US code, and still refuses a malformed one', () => {
    const us = profile({ roles: [role({ socCode: '15-1252' })] });
    expect(normalizeConfirmedCvProfile(us)?.roles[0]?.socCode).toBe('15-1252');
    expect(
      normalizeConfirmedCvProfile(profile({ roles: [role({ socCode: '15-125' })] }))
    ).toBeNull();
  });
});

describe('normalizeConfirmedCvProfile', () => {
  it('keeps a full profile and drops the matched role the page sent', () => {
    const result = valid(profile());
    expect(result.roles[0]).toEqual({ ...role(), matchedRole: null });
    expect(result.summary).toBe('Platform engineer.\nTen years in operations.');
    expect(result.languages).toEqual([{ language: 'Welsh', level: 'Conversational' }]);
  });

  it('keeps an empty role with a title and dates', () => {
    const result = valid(
      profile({
        roles: [
          role({
            title: 'Shift Supervisor',
            start: '2015-09',
            end: '2018-12',
            partTime: true,
            responsibilities: [],
            achievements: [],
            socCode: null
          })
        ]
      })
    );
    expect(result.roles[0]).toMatchObject({
      responsibilities: [],
      achievements: [],
      socCode: null
    });
  });

  it('accepts a career break inside a role', () => {
    const result = valid(
      profile({
        roles: [role({ start: '2015-09', end: '2018-12' })],
        careerBreaks: [{ start: '2018-06', end: '2018-08' }]
      })
    );
    expect(result.careerBreaks).toEqual([{ start: '2018-06', end: '2018-08' }]);
  });

  it('trims text, drops blank lines and empty optionals, and dedupes skills ignoring case', () => {
    const result = valid(
      profile({
        summary: '   ',
        roles: [
          role({
            title: '  Nurse  ',
            employer: ' ',
            responsibilities: ['  Triage ', ''],
            end: 'Present'
          })
        ],
        skills: ['SQL', ' sql ', '', 'Python'],
        languages: [{ language: 'French', level: '' }]
      })
    );
    expect(result.summary).toBeNull();
    expect(result.roles[0]).toMatchObject({
      title: 'Nurse',
      employer: null,
      end: 'present',
      responsibilities: ['Triage']
    });
    expect(result.skills).toEqual(['SQL', 'Python']);
    expect(result.languages[0]!.level).toBeNull();
  });

  it('fills missing optional lists and fields with their empty values', () => {
    const result = valid({ roles: [{ title: 'Chef', start: null, end: null }] });
    expect(result).toEqual({
      ...emptyConfirmedProfile(),
      roles: [
        {
          title: 'Chef',
          employer: null,
          start: null,
          end: null,
          partTime: false,
          responsibilities: [],
          achievements: [],
          socCode: null,
          matchedRole: null
        }
      ]
    });
  });

  it.each([
    ['not an object', null],
    ['an array', []],
    ['roles missing', { skills: [] }],
    ['a role without a title', profile({ roles: [role({ title: '  ' })] })],
    ['a role title with a control character', profile({ roles: [role({ title: 'Nurse\tLead' })] })],
    ['a line break in a single-line field', profile({ roles: [role({ employer: 'A\nB' })] })],
    ['a control character in the summary', profile({ summary: 'Hi\u0007' })],
    ['a bad SOC code', profile({ roles: [role({ socCode: '213' })] })],
    ['a SOC code that is not a string', profile({ roles: [role({ socCode: 2134 })] })],
    ['partTime that is not a boolean', profile({ roles: [role({ partTime: 'yes' })] })],
    ['an unreadable date', profile({ roles: [role({ start: 'June 2022' })] })],
    ['a month 13', profile({ roles: [role({ start: '2022-13' })] })],
    ['present as a start', profile({ roles: [role({ start: 'present' })] })],
    ['an end before its start', profile({ roles: [role({ start: '2022-06', end: '2021-01' })] })],
    [
      'a YYYY end before a YYYY-MM start',
      profile({ roles: [role({ start: '2022-06', end: '2021' })] })
    ],
    ['present on a career break', profile({ careerBreaks: [{ start: '2020', end: 'present' }] })],
    ['a backwards career break', profile({ careerBreaks: [{ start: '2020-05', end: '2020-01' }] })],
    ['a career break that is not an object', profile({ careerBreaks: ['2020'] })],
    ['a bad education status', profile({ education: [{ title: 'BSc', status: 'done' }] })],
    [
      'an education end year that is not a year',
      profile({ education: [{ title: 'BSc', endYear: '14', status: 'completed' }] })
    ],
    [
      'a bad certification status',
      profile({ certifications: [{ name: 'CKA', status: 'lapsed' }] })
    ],
    ['a certification without a name', profile({ certifications: [{ name: '', status: 'held' }] })],
    ['a bad project kind', profile({ projects: [{ kind: 'hobby', title: 'X' }] })],
    ['a language without a name', profile({ languages: [{ language: ' ', level: null }] })],
    ['a skill that is not a string', profile({ skills: [42] })],
    ['a list that is not an array', profile({ skills: 'SQL' })],
    [
      'a title over the limit',
      profile({ roles: [role({ title: 'x'.repeat(CV_PROFILE_TEXT_LIMITS.title + 1) })] })
    ],
    [
      'too many roles',
      profile({ roles: Array.from({ length: CV_PROFILE_LIST_LIMITS.roles + 1 }, () => role()) })
    ],
    [
      'too many skills',
      profile({
        skills: Array.from({ length: CV_PROFILE_LIST_LIMITS.skills + 1 }, (_, i) => `s${i}`)
      })
    ],
    [
      'too many responsibilities',
      profile({
        roles: [
          role({
            responsibilities: Array.from(
              { length: CV_PROFILE_LIST_LIMITS.responsibilities + 1 },
              () => 'x'
            )
          })
        ]
      })
    ]
  ])('rejects %s', (_label, value) => {
    expect(normalizeConfirmedCvProfile(value)).toBeNull();
  });

  it('counts characters, not UTF-16 units, against a limit', () => {
    const title = '😀'.repeat(CV_PROFILE_TEXT_LIMITS.title);
    expect(valid(profile({ roles: [role({ title })] })).roles[0]!.title).toBe(title);
  });

  it('accepts YYYY dates and present on a project', () => {
    const result = valid(
      profile({
        roles: [role({ start: '2018', end: '2018' })],
        projects: [
          {
            kind: 'project',
            title: 'Site',
            description: 'Line one\r\nLine two',
            start: '2019-02',
            end: 'present'
          }
        ]
      })
    );
    expect(result.roles[0]).toMatchObject({ start: '2018', end: '2018' });
    expect(result.projects[0]).toMatchObject({ description: 'Line one\nLine two', end: 'present' });
  });

  it('takes a project with no hasLink, saved before 3b, as having no link', () => {
    expect(valid(profile()).projects[0]!.hasLink).toBe(false);
    const linked = valid(
      profile({ projects: [{ kind: 'project', title: 'App', description: null, hasLink: true }] })
    );
    expect(linked.projects[0]!.hasLink).toBe(true);
    expect(
      normalizeConfirmedCvProfile(
        profile({ projects: [{ kind: 'project', title: 'App', hasLink: 'yes' }] })
      )
    ).toBeNull();
  });

  it('rethrows anything that is not a validation failure', () => {
    const exploding = {
      get roles(): never {
        throw new TypeError('boom');
      }
    };
    expect(() => normalizeConfirmedCvProfile(exploding)).toThrow(TypeError);
  });
});

describe('parseCvVersionSaveRequest', () => {
  it('reads a CV-read save and ignores a band or anything else sent with it', () => {
    const result = parseCvVersionSaveRequest({
      source: 'cv_read',
      sourceCvId: 'cv_1-A',
      profile: profile(),
      experience: { band: 'veteran', effectiveYears: 40 },
      version: 99
    });
    expect(result).not.toBeNull();
    expect(Object.keys(result!)).toEqual(['source', 'sourceCvId', 'profile', 'aiConsent']);
    expect(result!.aiConsent).toBe(false);
    expect(result!.profile.roles[0]!.matchedRole).toBeNull();
  });

  it('reads a manual save with no CV', () => {
    expect(parseCvVersionSaveRequest({ source: 'manual', profile: profile() })).toMatchObject({
      source: 'manual',
      sourceCvId: null
    });
  });

  it('reads the career-profile AI consent (openspec cv-score)', () => {
    expect(
      parseCvVersionSaveRequest({ source: 'manual', profile: profile(), aiConsent: true })
    ).toMatchObject({ aiConsent: true });
  });

  it.each([
    ['not an object', 'x'],
    ['an unknown source', { source: 'upload', sourceCvId: null, profile: profile() }],
    ['a manual save naming a CV', { source: 'manual', sourceCvId: 'cv1', profile: profile() }],
    ['a CV-read save naming no CV', { source: 'cv_read', sourceCvId: null, profile: profile() }],
    ['a CV id with a slash', { source: 'cv_read', sourceCvId: 'a/b', profile: profile() }],
    ['a CV id that is not a string', { source: 'cv_read', sourceCvId: 7, profile: profile() }],
    ['an invalid profile', { source: 'manual', sourceCvId: null, profile: { roles: 'x' } }],
    ['consent that is not a boolean', { source: 'manual', profile: profile(), aiConsent: 'yes' }]
  ])('rejects %s', (_label, value) => {
    expect(parseCvVersionSaveRequest(value)).toBeNull();
  });
});

describe('cvVersionByteSize', () => {
  it('counts UTF-8 bytes of the JSON', () => {
    expect(cvVersionByteSize({ a: 'é' })).toBe('{"a":"é"}'.length + 1);
  });
});

const read = (overrides: Partial<CvReadData> = {}): CvReadData => ({
  summary: null,
  roles: [],
  careerBreaks: [],
  skills: [],
  education: [],
  certifications: [],
  projects: [],
  languages: [],
  ...overrides
});

describe('confirmedProfileFromCvRead', () => {
  it('copies a clean read across with roles unmatched', () => {
    const result = confirmedProfileFromCvRead(
      read({
        summary: 'About me',
        roles: [
          {
            title: 'Nurse',
            employer: 'St Mary',
            start: '2019-01',
            end: 'Present',
            partTime: true,
            responsibilities: ['Triage'],
            achievements: []
          }
        ],
        skills: ['Triage', 'triage', 'Care'],
        education: [
          {
            level: 'Degree',
            title: 'BSc Nursing',
            institution: null,
            grade: null,
            endYear: '2018',
            status: 'completed'
          }
        ],
        certifications: [{ name: 'NMC PIN', status: 'held' }],
        projects: [
          {
            kind: 'volunteering',
            title: 'Food bank',
            description: null,
            start: '2020',
            end: null,
            hasLink: false
          }
        ],
        languages: [{ language: 'Polish', level: null }]
      })
    );
    expect(result.roles[0]).toEqual({
      title: 'Nurse',
      employer: 'St Mary',
      start: '2019-01',
      end: 'present',
      partTime: true,
      responsibilities: ['Triage'],
      achievements: [],
      socCode: null,
      matchedRole: null
    });
    expect(result.skills).toEqual(['Triage', 'Care']);
    expect(normalizeConfirmedCvProfile(result)).not.toBeNull();
  });

  it('cleans a messy read so it always passes the strict check', () => {
    const long = 'word '.repeat(400);
    const result = confirmedProfileFromCvRead(
      read({
        summary: `Line\r\none\u0007`,
        roles: [
          {
            title: 'Head\tchef',
            employer: '   ',
            start: 'June 2019',
            end: '2018-01',
            partTime: false,
            responsibilities: [long, '', 'Ok'],
            achievements: Array.from({ length: 40 }, (_, i) => `a${i}`)
          },
          {
            title: 'Cook',
            employer: null,
            start: '2019-06',
            end: '2018-01',
            partTime: false,
            responsibilities: [],
            achievements: []
          },
          {
            title: '  ',
            employer: null,
            start: null,
            end: null,
            partTime: false,
            responsibilities: [],
            achievements: []
          }
        ],
        careerBreaks: [{ start: '2020-01', end: 'present' }],
        skills: Array.from({ length: 150 }, (_, i) => `skill ${i}`),
        education: [
          {
            level: '',
            title: 'GCSEs',
            institution: null,
            grade: null,
            endYear: 'n/a',
            status: 'expected' as never
          },
          {
            level: 'x',
            title: ' ',
            institution: null,
            grade: null,
            endYear: null,
            status: 'completed'
          }
        ],
        certifications: [
          { name: 'First aid', status: 'expired' as never },
          { name: '', status: 'held' }
        ],
        projects: [
          {
            kind: 'hobby' as never,
            title: 'Blog',
            description: long.repeat(3),
            start: 'bad',
            end: '2021',
            hasLink: true
          },
          { kind: 'project', title: '', description: null, start: null, end: null, hasLink: false }
        ],
        languages: [
          { language: 'German', level: '  ' },
          { language: '', level: null }
        ]
      })
    );
    expect(result.summary).toBe('Line\none');
    expect(result.roles).toHaveLength(2);
    expect(result.roles[0]).toMatchObject({
      title: 'Head chef',
      employer: null,
      start: null,
      end: '2018-01'
    });
    expect(result.roles[0]!.responsibilities).toHaveLength(2);
    expect([...result.roles[0]!.responsibilities[0]!].length).toBeLessThanOrEqual(
      CV_PROFILE_TEXT_LIMITS.line
    );
    expect(result.roles[0]!.achievements).toHaveLength(CV_PROFILE_LIST_LIMITS.achievements);
    // an end before its start keeps the start and drops the end
    expect(result.roles[1]).toMatchObject({ start: '2019-06', end: null });
    expect(result.careerBreaks).toEqual([{ start: '2020-01', end: null }]);
    expect(result.skills).toHaveLength(CV_PROFILE_LIST_LIMITS.skills);
    expect(result.education).toEqual([
      {
        level: '',
        title: 'GCSEs',
        institution: null,
        grade: null,
        endYear: null,
        status: 'completed'
      }
    ]);
    expect(result.certifications).toEqual([{ name: 'First aid', status: 'held' }]);
    expect(result.projects).toHaveLength(1);
    expect(result.projects[0]).toMatchObject({
      kind: 'project',
      start: null,
      end: '2021',
      hasLink: true
    });
    expect(result.languages).toEqual([{ language: 'German', level: null }]);
    expect(normalizeConfirmedCvProfile(result)).not.toBeNull();
  });
});
