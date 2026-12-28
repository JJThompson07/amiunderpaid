import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocSkillEntry, SocSkillsDoc } from '../../../../shared/utils/skills';

const getSocSkills = vi.fn();
const getSocSkillsBatch = vi.fn();
vi.mock('../../skills', () => ({ getSocSkills, getSocSkillsBatch }));
const readLatestCvMatchedSkills = vi.fn();
vi.mock('../../cv/versions', () => ({ readLatestCvMatchedSkills }));
const typicalPaysFor = vi.fn();
vi.mock('../moneyAndPlace', () => ({ typicalPaysFor }));
const resolveWorkComparisonSalary = vi.fn();
vi.mock('../pay', () => ({ resolveWorkComparisonSalary }));
const runtime = { public: { consumerAccountsEnabled: true, usAccountsEnabled: true } };
vi.stubGlobal('useRuntimeConfig', () => runtime);

const { getConsumerOtherRoles } = await import('../otherRoles');

const skill = (skillId: string): SocSkillEntry => ({
  skillId,
  label: skillId,
  weight: 1,
  essentialShare: 1,
  importance: 'essential'
});

const doc = (soc: string, extra: Partial<SocSkillsDoc> = {}): SocSkillsDoc => ({
  country: soc.includes('-') ? 'usa' : 'uk',
  escoVersion: 'v1.2.1',
  soc,
  title: `Group ${soc}`,
  major: 2,
  skillLevel: 4,
  method: 'title',
  matchedShare: 1,
  coreSkillCount: 1,
  occupations: [],
  skills: [skill('code')],
  importedAt: '2026-12-28T12:00:00.000Z',
  ...extra
});

const link = (soc: string, overlap: number): NonNullable<SocSkillsDoc['links']>[number] => ({
  soc,
  title: `Group ${soc}`,
  overlap,
  nationalPay: null,
  payChange: null,
  payChangePct: null,
  skillLevel: 4
});

const ACCOUNT = {
  country: 'uk' as const,
  salary: 46000,
  paidSalary: 46000,
  payCurrency: 'GBP' as const,
  salaryConversion: null,
  jobTitle: 'Developer',
  socCode: '2134',
  location: 'North West',
  locationGss: 'E12000002',
  homeLocation: null,
  homeLocationGss: null,
  liveWhereYouWork: true
};

beforeEach(() => {
  vi.clearAllMocks();
  runtime.public.usAccountsEnabled = true;
  getSocSkills.mockResolvedValue(doc('2134', { links: [link('2133', 0.32), link('2137', 0.31)] }));
  getSocSkillsBatch.mockResolvedValue(
    new Map([
      [
        '2133',
        doc('2133', {
          titleGroups: [
            { titles: ['Business analyst'], essentialSkillIds: ['code', 'sql'] },
            { titles: ['Developer', 'Systems developer'], essentialSkillIds: ['code'] }
          ]
        })
      ],
      [
        '2137',
        doc('2137', { titleGroups: [{ titles: ['Network engineer'], essentialSkillIds: ['net'] }] })
      ]
    ])
  );
  readLatestCvMatchedSkills.mockResolvedValue([
    { userSkill: 'SQL', matchedSkillId: 'sql', relatedToJob: true, shownInExperience: true },
    { userSkill: 'Code', matchedSkillId: 'code', relatedToJob: true, shownInExperience: true }
  ]);
  typicalPaysFor.mockResolvedValue(
    new Map([
      ['2133', { annualPay: 57900, national: false }],
      ['2137', null]
    ])
  );
  resolveWorkComparisonSalary.mockResolvedValue({ compared: 46000, fxUsed: null });
});

describe('getConsumerOtherRoles', () => {
  it("ranks the linked groups' titles by CV skills, with official pay where they work", async () => {
    await expect(getConsumerOtherRoles('u1', ACCOUNT)).resolves.toEqual({
      status: 'ready',
      country: 'uk',
      currency: 'GBP',
      workAreaName: 'North West',
      jobGroupTitle: 'Group 2134',
      hasCvScore: true,
      roles: [
        {
          soc: '2133',
          title: 'Business analyst',
          groupTitle: 'Group 2133',
          matchedSkillCount: 2,
          typicalPay: 57900,
          typicalPayNational: false,
          payDifference: 11900
        },
        {
          soc: '2133',
          // their own title is never suggested back
          title: 'Systems developer',
          groupTitle: 'Group 2133',
          matchedSkillCount: 1,
          typicalPay: 57900,
          typicalPayNational: false,
          payDifference: 11900
        },
        {
          soc: '2137',
          title: 'Network engineer',
          groupTitle: 'Group 2137',
          matchedSkillCount: null,
          typicalPay: null,
          typicalPayNational: false,
          payDifference: null
        }
      ]
    });
    expect(getSocSkillsBatch).toHaveBeenCalledWith(['2133', '2137']);
    expect(readLatestCvMatchedSkills).toHaveBeenCalledWith('u1');
    expect(typicalPaysFor).toHaveBeenCalledWith('uk', { gss: 'E12000002', name: 'North West' }, [
      '2133',
      '2133',
      '2137'
    ]);
    expect(resolveWorkComparisonSalary).toHaveBeenCalledWith(ACCOUNT, 46000);
  });

  it("ranks by the job's own skills with no CV score", async () => {
    readLatestCvMatchedSkills.mockResolvedValueOnce(null);
    const result = await getConsumerOtherRoles('u1', ACCOUNT);
    expect(result).toMatchObject({ status: 'ready', hasCvScore: false });
    expect(result.status === 'ready' && result.roles.map((role) => role.matchedSkillCount)).toEqual(
      [null, null, null]
    );
  });

  it("says it ranked by the job when a scored CV's skills match none of the titles", async () => {
    readLatestCvMatchedSkills.mockResolvedValueOnce([
      {
        userSkill: 'Knitting',
        matchedSkillId: 'knit',
        relatedToJob: false,
        shownInExperience: true
      }
    ]);
    const result = await getConsumerOtherRoles('u1', ACCOUNT);
    expect(result).toMatchObject({ status: 'ready', hasCvScore: false });
    expect(result.status === 'ready' && result.roles.map((role) => role.matchedSkillCount)).toEqual(
      [null, null, null]
    );
  });

  it('answers missing_job_group with no saved job or no skills doc', async () => {
    await expect(getConsumerOtherRoles('u1', { ...ACCOUNT, socCode: null })).resolves.toEqual({
      status: 'missing_job_group'
    });
    getSocSkills.mockResolvedValueOnce(null);
    await expect(getConsumerOtherRoles('u1', ACCOUNT)).resolves.toEqual({
      status: 'missing_job_group'
    });
  });

  it('answers coming_soon for a US account while US accounts are off, reading nothing', async () => {
    runtime.public.usAccountsEnabled = false;
    await expect(
      getConsumerOtherRoles('u1', { ...ACCOUNT, country: 'usa', socCode: '15-1252' })
    ).resolves.toEqual({ status: 'coming_soon' });
    expect(getSocSkills).not.toHaveBeenCalled();
  });

  it('answers no_links for a job with no links, reading nothing more', async () => {
    getSocSkills.mockResolvedValueOnce(doc('5443', { title: 'Florists' }));
    await expect(getConsumerOtherRoles('u1', ACCOUNT)).resolves.toEqual({
      status: 'no_links',
      country: 'uk',
      jobGroupTitle: 'Florists'
    });
    expect(getSocSkillsBatch).not.toHaveBeenCalled();
  });

  it('answers no_links when the linked groups have no titles yet (before the 6a+ import)', async () => {
    getSocSkillsBatch.mockResolvedValueOnce(new Map([['2133', doc('2133')]]));
    await expect(getConsumerOtherRoles('u1', ACCOUNT)).resolves.toMatchObject({
      status: 'no_links'
    });
    expect(typicalPaysFor).not.toHaveBeenCalled();
  });

  it('leaves pay and the difference out without a work place or a salary', async () => {
    const result = await getConsumerOtherRoles('u1', {
      ...ACCOUNT,
      salary: null,
      location: null,
      locationGss: null
    });
    expect(typicalPaysFor).not.toHaveBeenCalled();
    expect(resolveWorkComparisonSalary).not.toHaveBeenCalled();
    expect(result).toMatchObject({ status: 'ready', workAreaName: null });
    expect(result.status === 'ready' && result.roles[0]).toMatchObject({
      typicalPay: null,
      payDifference: null
    });
  });

  it('shows pay without a difference when the salary is missing', async () => {
    const result = await getConsumerOtherRoles('u1', { ...ACCOUNT, salary: 0 });
    expect(result.status === 'ready' && result.roles[0]).toMatchObject({
      typicalPay: 57900,
      payDifference: null
    });
  });

  it('works for a US account, in dollars, with US accounts on', async () => {
    getSocSkills.mockResolvedValueOnce(doc('15-1252', { links: [link('15-1251', 0.46)] }));
    getSocSkillsBatch.mockResolvedValueOnce(
      new Map([
        ['15-1251', doc('15-1251', { titleGroups: [{ titles: ['Applications programmer'] }] })]
      ])
    );
    typicalPaysFor.mockResolvedValueOnce(
      new Map([['15-1251', { annualPay: 127500, national: true }]])
    );
    resolveWorkComparisonSalary.mockResolvedValueOnce({ compared: 142000, fxUsed: null });
    await expect(
      getConsumerOtherRoles('u1', {
        ...ACCOUNT,
        country: 'usa',
        socCode: '15-1252',
        location: 'California',
        locationGss: 'US-CA',
        payCurrency: 'USD'
      })
    ).resolves.toMatchObject({
      status: 'ready',
      currency: 'USD',
      roles: [{ title: 'Applications programmer', typicalPayNational: true, payDifference: -14500 }]
    });
  });

  it('passes a read failure through', async () => {
    getSocSkillsBatch.mockRejectedValueOnce(new Error('unavailable'));
    await expect(getConsumerOtherRoles('u1', ACCOUNT)).rejects.toThrow('unavailable');
  });
});
