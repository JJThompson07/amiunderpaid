import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as CvConfirm from '../../../shared/utils/cvConfirm';
import type { CvReadData } from '../../../shared/utils/cvRead';
import type { JobDictionaryResult } from '../useJobDictionary';
import type { SavedCv } from '../../../shared/utils/cvUpload';

const resolveJobId = vi.fn<(title: string, country?: string) => Promise<JobDictionaryResult>>();
const saveVersion = vi.fn();
vi.stubGlobal('useJobDictionary', () => ({ resolveJobId }));
vi.stubGlobal('useConfirmedCvProfile', () => ({ saveVersion }));
// the read converter always makes a valid profile; the check is a safety net, so force it here
let forceInvalid = false;
vi.mock('../../../shared/utils/cvConfirm', async (importOriginal) => {
  const actual = await importOriginal<typeof CvConfirm>();
  return {
    ...actual,
    normalizeConfirmedCvProfile: (value: unknown): CvConfirm.ConfirmedCvProfile | null =>
      forceInvalid ? null : actual.normalizeConfirmedCvProfile(value)
  };
});

const { useCvReadConfirm } = await import('../useCvReadConfirm');

const exact = (id: string, group: string): JobDictionaryResult => ({
  type: 'exact',
  id,
  group_name: group
});

const role = (title: string): CvReadData['roles'][number] => ({
  title,
  employer: null,
  start: '2020-01',
  end: 'present',
  partTime: false,
  responsibilities: ['Did things'],
  achievements: []
});

const READ: CvReadData = {
  summary: '[Candidate] builds things',
  roles: [role('Software Engineer'), role('Analyst')],
  careerBreaks: [],
  skills: ['TypeScript'],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};

const cv = (read: CvReadData | null = READ): SavedCv => ({
  id: 'cv1',
  name: 'My CV',
  anonymisedText: '[Candidate]',
  wordCount: 1,
  employerMode: 'keep',
  inUse: true,
  read: read ? { data: read, depth: 'base', readAt: '2027-01-01T10:00:00.000Z' } : null,
  createdAt: '2027-01-01T10:00:00.000Z',
  updatedAt: '2027-01-01T10:00:00.000Z'
});

beforeEach(() => {
  resolveJobId.mockReset();
  saveVersion.mockReset();
  forceInvalid = false;
});

describe('matchRoleTitle', () => {
  it('matches a clear title in the country asked for', async () => {
    resolveJobId.mockResolvedValue(exact('15-1252', 'Software Developers'));
    const { matchRoleTitle } = useCvReadConfirm();
    await expect(matchRoleTitle('  Software Engineer ', 'USA')).resolves.toEqual({
      id_code: '15-1252',
      group_name: 'Software Developers'
    });
    expect(resolveJobId).toHaveBeenCalledWith('Software Engineer', 'USA');
  });

  it('skips a title under two characters', async () => {
    const { matchRoleTitle } = useCvReadConfirm();
    await expect(matchRoleTitle(' x ', 'UK')).resolves.toBeNull();
    expect(resolveJobId).not.toHaveBeenCalled();
  });

  it('looks a title up once per country, whatever its case', async () => {
    resolveJobId.mockResolvedValue(exact('2134', 'Programmers'));
    const { matchRoleTitle } = useCvReadConfirm();
    await matchRoleTitle('Developer', 'UK');
    await matchRoleTitle('developer', 'UK');
    await matchRoleTitle('developer', 'USA');
    await matchRoleTitle('developer');
    expect(resolveJobId).toHaveBeenCalledTimes(3);
  });

  it('looks again after an error result or a failed lookup', async () => {
    resolveJobId
      .mockResolvedValueOnce({ type: 'error', id: null, message: 'down' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(exact('2134', 'Programmers'));
    const { matchRoleTitle } = useCvReadConfirm();
    await expect(matchRoleTitle('Developer', 'UK')).resolves.toBeNull();
    await expect(matchRoleTitle('Developer', 'UK')).rejects.toThrow('offline');
    await expect(matchRoleTitle('Developer', 'UK')).resolves.toEqual({
      id_code: '2134',
      group_name: 'Programmers'
    });
    expect(resolveJobId).toHaveBeenCalledTimes(3);
  });

  it('leaves an unclear title unmatched', async () => {
    resolveJobId.mockResolvedValue({
      type: 'ambiguous',
      id: null,
      options: [
        { id_code: '1', group_name: 'One' },
        { id_code: '2', group_name: 'Two' }
      ]
    });
    const { matchRoleTitle } = useCvReadConfirm();
    await expect(matchRoleTitle('Manager', 'UK')).resolves.toBeNull();
  });
});

describe('matchProfileRoles', () => {
  it('matches unmatched roles together, keeping a group already set and leaving unclear ones', async () => {
    resolveJobId.mockImplementation(async (title) =>
      title === 'Analyst' ? { type: 'unmapped', id: null } : exact('2134', 'Programmers')
    );
    const { matchProfileRoles } = useCvReadConfirm();
    const base = {
      title: '',
      employer: null,
      start: '2020-01',
      end: 'present',
      partTime: false,
      responsibilities: [],
      achievements: [],
      socCode: null,
      matchedRole: null
    };
    const profile = await matchProfileRoles(
      {
        summary: null,
        roles: [
          { ...base, title: 'Developer' },
          { ...base, title: 'Analyst' },
          { ...base, title: 'Lead', socCode: '1111', matchedRole: 'Kept' },
          { ...base, title: 'Broken' }
        ],
        careerBreaks: [],
        skills: [],
        education: [],
        certifications: [],
        projects: [],
        languages: []
      },
      'UK'
    );
    expect(profile.roles.map((item) => [item.socCode, item.matchedRole])).toEqual([
      ['2134', 'Programmers'],
      [null, null],
      ['1111', 'Kept'],
      ['2134', 'Programmers']
    ]);
    expect(resolveJobId).not.toHaveBeenCalledWith('Lead', 'UK');
  });

  it('leaves a role unmatched when its lookup fails', async () => {
    resolveJobId.mockRejectedValue(new Error('offline'));
    const { matchProfileRoles } = useCvReadConfirm();
    const { confirmedProfileFromCvRead } = await import('../../../shared/utils/cvConfirm');
    const profile = await matchProfileRoles(confirmedProfileFromCvRead(READ), 'UK');
    expect(profile.roles.every((item) => item.socCode === null)).toBe(true);
  });
});

describe('confirmAndSaveCvRead', () => {
  it('saves the read as a cv_read version with the name and matched groups, and no aiConsent', async () => {
    resolveJobId.mockImplementation(async (title) =>
      title === 'Software Engineer'
        ? exact('15-1252', 'Software Developers')
        : { type: 'unmapped', id: null }
    );
    saveVersion.mockResolvedValue({ version: 1 });
    const { confirmAndSaveCvRead } = useCvReadConfirm();
    await expect(
      confirmAndSaveCvRead(cv(), { displayName: 'Sam', jobCountry: 'USA' })
    ).resolves.toEqual({ version: 1 });
    expect(resolveJobId).toHaveBeenCalledWith('Software Engineer', 'USA');
    const request = saveVersion.mock.calls[0]![0];
    expect(Object.keys(request).sort()).toEqual(['profile', 'source', 'sourceCvId']);
    expect(request).toMatchObject({ source: 'cv_read', sourceCvId: 'cv1' });
    expect(request.profile.summary).toBe('Sam builds things');
    expect(request.profile.roles[0]).toMatchObject({
      socCode: '15-1252',
      matchedRole: 'Software Developers'
    });
    expect(request.profile.roles[1]).toMatchObject({ socCode: null, matchedRole: null });
  });

  it('sends nothing when the read does not make a valid profile', async () => {
    resolveJobId.mockResolvedValue({ type: 'unmapped', id: null });
    const { confirmAndSaveCvRead } = useCvReadConfirm();
    forceInvalid = true;
    await expect(
      confirmAndSaveCvRead(cv(), { displayName: 'Sam', jobCountry: 'UK' })
    ).resolves.toBe('invalid-profile');
    expect(saveVersion).not.toHaveBeenCalled();
  });

  it('refuses a CV with no read', async () => {
    const { confirmAndSaveCvRead } = useCvReadConfirm();
    await expect(
      confirmAndSaveCvRead(cv(null), { displayName: '', jobCountry: 'UK' })
    ).rejects.toThrow();
    expect(saveVersion).not.toHaveBeenCalled();
  });

  it('passes a save error on', async () => {
    resolveJobId.mockResolvedValue({ type: 'unmapped', id: null });
    saveVersion.mockRejectedValue({ data: { reason: 'cv-not-found' } });
    const { confirmAndSaveCvRead } = useCvReadConfirm();
    await expect(confirmAndSaveCvRead(cv(), { displayName: '', jobCountry: 'UK' })).rejects.toEqual(
      { data: { reason: 'cv-not-found' } }
    );
  });
});
