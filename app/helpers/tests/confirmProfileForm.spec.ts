import { describe, expect, it } from 'vitest';
import {
  bandRoles,
  blankBreak,
  blankEducation,
  blankProject,
  blankRole,
  formFromProfile,
  isEmptyRole,
  matchedRoleOption,
  matchNeedsConfirm,
  newKey,
  offersCvLoad,
  profileFromCvRead,
  profileFromForm,
  withDisplayName
} from '../confirmProfileForm';
import type { CvReadData } from '../../../shared/utils/cvRead';
import {
  confirmedProfileFromCvRead,
  CV_PROFILE_TEXT_LIMITS,
  normalizeConfirmedCvProfile
} from '../../../shared/utils/cvConfirm';
import type { ConfirmedCvProfile, CvVersion } from '../../../shared/utils/cvConfirm';
import type { SavedCv } from '../../../shared/utils/cvUpload';

const PROFILE: ConfirmedCvProfile = {
  summary: 'Platform engineer',
  roles: [
    {
      title: 'Senior Platform Engineer',
      employer: null,
      start: '2022-06',
      end: 'present',
      partTime: false,
      responsibilities: ['Run the platform'],
      achievements: [],
      socCode: '2134',
      matchedRole: 'Programmers and software development professionals'
    }
  ],
  careerBreaks: [{ start: '2018-06', end: null }],
  skills: ['Kubernetes'],
  education: [
    {
      level: 'Degree',
      title: 'BSc Computing',
      institution: null,
      grade: '2:1',
      endYear: '2014',
      status: 'completed'
    }
  ],
  certifications: [{ name: 'CKA', status: 'in_progress' }],
  projects: [
    {
      kind: 'volunteering',
      title: 'Code club',
      description: null,
      start: '2020',
      end: null,
      hasLink: true
    }
  ],
  languages: [{ language: 'Welsh', level: null }]
};

describe('formFromProfile and profileFromForm', () => {
  it('round-trips a profile', () => {
    expect(profileFromForm(formFromProfile(PROFILE))).toEqual(PROFILE);
  });

  it('turns nulls into empty strings for the inputs and gives every entry its own key', () => {
    const form = formFromProfile(PROFILE);
    expect(form.roles[0]).toMatchObject({ employer: '', start: '2022-06', end: 'present' });
    expect(form.skills).toEqual([{ label: 'Kubernetes', secondary: null }]);
    expect(form.certifications).toEqual([{ label: 'CKA', secondary: 'in_progress' }]);
    const keys = [
      form.roles[0]!.key,
      form.careerBreaks[0]!.key,
      form.education[0]!.key,
      form.projects[0]!.key
    ];
    expect(new Set(keys).size).toBe(4);
  });

  it('trims, sends empty optionals as null, drops blank lines and blank entries', () => {
    const form = formFromProfile(PROFILE);
    form.summary = '   ';
    form.roles[0] = {
      ...form.roles[0]!,
      title: ' Nurse ',
      employer: '  ',
      end: 'Present',
      responsibilities: [' Triage ', '  ']
    };
    form.roles.push(blankRole());
    form.careerBreaks.push(blankBreak());
    form.education.push(blankEducation());
    form.projects.push(blankProject());
    form.languages = [{ label: 'French', secondary: '  ' }];
    form.certifications = [{ label: 'First aid', secondary: 'lapsed' }];
    const result = profileFromForm(form);
    expect(result.summary).toBeNull();
    expect(result.roles).toEqual([
      expect.objectContaining({
        title: 'Nurse',
        employer: null,
        end: 'present',
        responsibilities: ['Triage']
      })
    ]);
    expect(result.careerBreaks).toHaveLength(1);
    expect(result.education).toHaveLength(1);
    expect(result.projects).toHaveLength(1);
    expect(result.languages).toEqual([{ language: 'French', level: null }]);
    // a status the form doesn't know falls back to held
    expect(result.certifications).toEqual([{ name: 'First aid', status: 'held' }]);
  });

  it('keeps an entry with only some fields filled', () => {
    const form = formFromProfile({
      ...PROFILE,
      roles: [],
      careerBreaks: [],
      education: [],
      projects: []
    });
    form.roles.push({ ...blankRole(), start: '2020' });
    form.careerBreaks.push({ ...blankBreak(), end: '2021' });
    form.education.push({ ...blankEducation(), institution: 'Leeds' });
    form.projects.push({ ...blankProject(), description: 'A blog' });
    const result = profileFromForm(form);
    expect(result.roles).toHaveLength(1);
    expect(result.careerBreaks).toEqual([{ start: null, end: '2021' }]);
    expect(result.education).toHaveLength(1);
    expect(result.projects).toEqual([
      { kind: 'project', title: '', description: 'A blog', start: null, end: null, hasLink: false }
    ]);
  });
});

describe('blank entries and keys', () => {
  it('start empty with rising keys', () => {
    const first = newKey();
    expect(blankRole()).toMatchObject({ title: '', partTime: false, socCode: null });
    expect(blankEducation().status).toBe('completed');
    expect(blankProject().kind).toBe('project');
    expect(blankBreak().key).toBeGreaterThan(first);
  });
});

describe('bandRoles', () => {
  it('gives the band its dates, hours and SOC code', () => {
    const form = formFromProfile(PROFILE);
    form.roles.push({ ...blankRole(), partTime: true });
    expect(bandRoles(form)).toEqual([
      { start: '2022-06', end: 'present', partTime: false, socCode: '2134' },
      { start: null, end: null, partTime: true, socCode: null }
    ]);
  });
});

describe('isEmptyRole', () => {
  it('flags a titled, dated role with nothing about what was done', () => {
    expect(
      isEmptyRole({ ...blankRole(), title: 'Chef', start: '2019', responsibilities: [' '] })
    ).toBe(true);
    expect(
      isEmptyRole({ ...blankRole(), title: 'Chef', start: '2019', achievements: ['Won'] })
    ).toBe(false);
    expect(isEmptyRole({ ...blankRole(), title: 'Chef' })).toBe(false);
    expect(isEmptyRole({ ...blankRole(), start: '2019' })).toBe(false);
  });
});

describe('offersCvLoad', () => {
  const latest = { sourceCvId: 'cv1', createdAt: '2026-12-20T10:00:00.000Z' } as CvVersion;
  const cv = (id: string, readAt: string | null): SavedCv =>
    ({ id, read: readAt ? { readAt } : null }) as unknown as SavedCv;

  it('offers a different CV with a read', () => {
    expect(offersCvLoad(latest, cv('cv2', '2026-12-01T00:00:00.000Z'))).toBe(true);
  });

  it('offers the same CV only when its read is newer than the profile', () => {
    expect(offersCvLoad(latest, cv('cv1', '2026-12-19T00:00:00.000Z'))).toBe(false);
    expect(offersCvLoad(latest, cv('cv1', '2026-12-21T00:00:00.000Z'))).toBe(true);
  });

  it('after a manual save, offers only a newer read unless the CV was asked for', () => {
    const manual = { ...latest, source: 'manual', sourceCvId: null } as CvVersion;
    expect(offersCvLoad(manual, cv('cv2', '2026-12-01T00:00:00.000Z'))).toBe(false);
    expect(offersCvLoad(manual, cv('cv2', '2026-12-21T00:00:00.000Z'))).toBe(true);
    expect(offersCvLoad(manual, cv('cv2', '2026-12-01T00:00:00.000Z'), true)).toBe(true);
  });

  it('offers nothing without a read or a CV', () => {
    expect(offersCvLoad(latest, cv('cv2', null))).toBe(false);
    expect(offersCvLoad(latest, null)).toBe(false);
  });
});

describe('withDisplayName', () => {
  it('puts the display name in place of [Candidate], quotes and all', () => {
    const profile = { ...PROFILE, summary: '[Candidate] runs "platforms" \\ things' };
    expect(withDisplayName(profile, 'Sam "S" $&').summary).toBe(
      'Sam "S" $& runs "platforms" \\ things'
    );
  });

  it('swaps in a long name before the length cut, so the field stays within its limit', () => {
    const line = `${'x'.repeat(CV_PROFILE_TEXT_LIMITS.line - 11)}[Candidate]`;
    const read = { ...PROFILE, roles: [{ ...PROFILE.roles[0]!, responsibilities: [line] }] };
    const profile = confirmedProfileFromCvRead(withDisplayName(read, 'A'.repeat(50)));
    expect(profile.roles[0]!.responsibilities[0]!.length).toBeLessThanOrEqual(
      CV_PROFILE_TEXT_LIMITS.line
    );
    expect(normalizeConfirmedCvProfile(profile)).not.toBeNull();
  });

  it('leaves the profile alone without a display name', () => {
    expect(withDisplayName(PROFILE, '')).toBe(PROFILE);
  });
});

describe('matchNeedsConfirm', () => {
  it('asks once a matched title moves away, case and spaces ignored', () => {
    const role = formFromProfile(PROFILE).roles[0]!;
    expect(role.matchedTitle).toBe('Senior Platform Engineer');
    expect(matchNeedsConfirm({ ...role, title: ' senior platform ENGINEER ' })).toBe(false);
    expect(matchNeedsConfirm({ ...role, title: 'Head Chef' })).toBe(true);
  });

  it('never asks for an unmatched role', () => {
    expect(matchNeedsConfirm({ ...blankRole(), title: 'Head Chef' })).toBe(false);
  });
});

describe('profileFromCvRead', () => {
  const READ: CvReadData = {
    summary: '[Candidate] builds platforms',
    roles: [
      {
        title: 'Platform Engineer',
        employer: 'Acme',
        start: '2022-06',
        end: 'present',
        partTime: false,
        responsibilities: ['Run the platform'],
        achievements: []
      }
    ],
    careerBreaks: [],
    skills: ['Kubernetes'],
    education: [],
    certifications: [],
    projects: [],
    languages: []
  };

  it('converts the read with the display name in place of [Candidate], unmatched', () => {
    const profile = profileFromCvRead(READ, 'Sam');
    expect(profile.summary).toBe('Sam builds platforms');
    expect(profile.roles[0]).toMatchObject({
      title: 'Platform Engineer',
      socCode: null,
      matchedRole: null
    });
    expect(normalizeConfirmedCvProfile(profile)).not.toBeNull();
  });

  it('keeps [Candidate] when there is no display name', () => {
    expect(profileFromCvRead(READ, '').summary).toBe('[Candidate] builds platforms');
  });

  it('cuts a long name to the field limit', () => {
    const read = { ...READ, summary: `${'x'.repeat(CV_PROFILE_TEXT_LIMITS.summary)}[Candidate]` };
    expect(profileFromCvRead(read, 'A'.repeat(50)).summary!.length).toBeLessThanOrEqual(
      CV_PROFILE_TEXT_LIMITS.summary
    );
  });
});

describe('matchedRoleOption', () => {
  const option = { id_code: '2134', group_name: 'Programmers' };

  it('takes an exact match', () => {
    expect(matchedRoleOption({ type: 'exact', id: '2134', group_name: 'Programmers' })).toEqual(
      option
    );
  });

  it('takes the only option of an ambiguous match', () => {
    expect(matchedRoleOption({ type: 'ambiguous', id: null, options: [option] })).toEqual(option);
  });

  it('leaves several options, no match and an error for the user', () => {
    expect(
      matchedRoleOption({
        type: 'ambiguous',
        id: null,
        options: [option, { id_code: '2135', group_name: 'Testers' }]
      })
    ).toBeNull();
    expect(matchedRoleOption({ type: 'unmapped', id: null })).toBeNull();
    expect(matchedRoleOption({ type: 'error', id: null, message: 'down' })).toBeNull();
  });
});
