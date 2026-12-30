import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SocCareerPathsSummary, SocSkillsDoc } from '../../../../shared/utils/skills';

const getSocSkills = vi.fn();
vi.mock('../../skills', () => ({ getSocSkills }));
const typicalPaysFor = vi.fn();
vi.mock('../moneyAndPlace', () => ({ typicalPaysFor }));
const resolveWorkComparisonSalary = vi.fn();
vi.mock('../pay', () => ({ resolveWorkComparisonSalary }));
const runtime = { public: { consumerAccountsEnabled: true, usAccountsEnabled: true } };
vi.stubGlobal('useRuntimeConfig', () => runtime);

const { getConsumerPaths } = await import('../paths');

const step = (
  soc: string,
  overlap = 0.3
): SocCareerPathsSummary['free'][number]['steps'][number] => ({
  soc,
  title: `Job ${soc}`,
  groupTitle: `Group ${soc}`,
  overlap
});

const PATHS: SocCareerPathsSummary = {
  free: [
    {
      steps: [step('2133'), step('1137', 0.25)],
      score: 0.61,
      label: 'good',
      weakestOverlap: 0.25,
      nationalGainPct: 0.64
    },
    {
      steps: [step('2137')],
      score: 0.48,
      label: 'good',
      weakestOverlap: 0.3,
      nationalGainPct: -0.05
    }
  ],
  moreRoutes: 310,
  moreEndJobs: 24
};

const doc = (extra: Partial<SocSkillsDoc> = {}): SocSkillsDoc => ({
  country: 'uk',
  escoVersion: 'v1.2.1',
  soc: '2134',
  title: 'Programmers',
  major: 2,
  skillLevel: 4,
  method: 'title',
  matchedShare: 1,
  coreSkillCount: 1,
  occupations: [],
  skills: [],
  links: [
    {
      soc: '2133',
      title: 'Group 2133',
      overlap: 0.3,
      nationalPay: null,
      payChange: null,
      payChangePct: null,
      skillLevel: 4
    }
  ],
  paths: PATHS,
  importedAt: '2026-12-29T12:00:00.000Z',
  ...extra
});

const ACCOUNT = {
  country: 'uk' as const,
  salary: 46000,
  paidSalary: 46000,
  payCurrency: 'GBP' as const,
  salaryConversion: null,
  jobTitle: 'Software developer',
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
  getSocSkills.mockResolvedValue(doc());
  typicalPaysFor.mockResolvedValue(
    new Map([
      ['2133', { annualPay: 50000, national: false }],
      ['1137', { annualPay: 80000, national: true }],
      ['2137', null]
    ])
  );
  resolveWorkComparisonSalary.mockResolvedValue({ compared: 40000, fxUsed: null });
});

describe('getConsumerPaths', () => {
  it('returns the free five with pay where they work, step on step, and the locked counts', async () => {
    await expect(getConsumerPaths(ACCOUNT)).resolves.toEqual({
      status: 'ready',
      country: 'uk',
      currency: 'GBP',
      workAreaName: 'North West',
      jobTitle: 'Software developer',
      jobGroupTitle: 'Programmers',
      userPay: 40000,
      paths: [
        {
          steps: [
            {
              ...step('2133'),
              typicalPay: 50000,
              typicalPayNational: false,
              payChange: 10000,
              payChangePct: 0.25
            },
            {
              ...step('1137', 0.25),
              typicalPay: 80000,
              typicalPayNational: true,
              payChange: 30000,
              payChangePct: 0.6
            }
          ],
          label: 'good',
          weakestOverlap: 0.25,
          endPay: 80000,
          gainOverUserPct: 1
        },
        {
          steps: [
            {
              ...step('2137'),
              typicalPay: null,
              typicalPayNational: false,
              payChange: null,
              payChangePct: null
            }
          ],
          label: 'good',
          weakestOverlap: 0.3,
          endPay: null,
          gainOverUserPct: null
        }
      ],
      moreRoutes: 310,
      moreEndJobs: 24
    });
    expect(getSocSkills).toHaveBeenCalledTimes(1);
    expect(typicalPaysFor).toHaveBeenCalledWith('uk', { gss: 'E12000002', name: 'North West' }, [
      '2133',
      '1137',
      '2137'
    ]);
    expect(resolveWorkComparisonSalary).toHaveBeenCalledWith(ACCOUNT, 46000);
  });

  it('never sends the stored tree or a locked route (openspec paths-whole-tree-data)', async () => {
    const locked = Array.from({ length: 310 }, (_, index) => ({
      s: ['9999', `L${String(index)}`],
      o: [0.4, 0.3],
      sc: 0.9
    }));
    getSocSkills.mockResolvedValue(
      doc({
        paths: {
          ...PATHS,
          tree: {
            j: { '9999': { t: 'Locked job', g: 'Locked group', p: 99000, m: true, h: true } },
            r: locked
          }
        }
      })
    );
    const result = await getConsumerPaths(ACCOUNT);
    const text = JSON.stringify(result);
    expect(text).not.toContain('9999');
    expect(text).not.toContain('Locked job');
    expect(result).not.toHaveProperty('tree');
    expect(result).toMatchObject({ status: 'ready', moreRoutes: 310, moreEndJobs: 24 });
    expect(result.status === 'ready' && result.paths).toHaveLength(2);
    // only the free five's jobs are priced: one cached doc, no tree reads
    expect(getSocSkills).toHaveBeenCalledTimes(1);
    expect(typicalPaysFor).toHaveBeenCalledWith('uk', expect.anything(), ['2133', '1137', '2137']);
  });

  it('has no pay comparison without a salary, and no pay without a place', async () => {
    const result = await getConsumerPaths({
      ...ACCOUNT,
      salary: null,
      location: null,
      locationGss: null,
      jobTitle: ' '
    });
    expect(resolveWorkComparisonSalary).not.toHaveBeenCalled();
    expect(typicalPaysFor).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: 'ready',
      userPay: null,
      workAreaName: null,
      jobTitle: 'Programmers'
    });
    if (result.status !== 'ready') {
      throw new Error('not ready');
    }
    expect(result.paths[0]!.steps[0]).toMatchObject({ typicalPay: null, payChange: null });
    expect(result.paths[0]!.gainOverUserPct).toBeNull();
  });

  it('answers missing_job_group with no job or no doc', async () => {
    await expect(getConsumerPaths({ ...ACCOUNT, socCode: null })).resolves.toEqual({
      status: 'missing_job_group'
    });
    getSocSkills.mockResolvedValueOnce(null);
    await expect(getConsumerPaths(ACCOUNT)).resolves.toEqual({ status: 'missing_job_group' });
  });

  it('answers coming_soon for a US account while US accounts are off', async () => {
    runtime.public.usAccountsEnabled = false;
    await expect(
      getConsumerPaths({ ...ACCOUNT, country: 'usa', socCode: '15-1252' })
    ).resolves.toEqual({ status: 'coming_soon' });
    expect(getSocSkills).not.toHaveBeenCalled();
  });

  it('answers no_links for a job with no links, or a doc from before the paths import', async () => {
    const noLinks = { status: 'no_links', country: 'uk', jobGroupTitle: 'Programmers' };
    getSocSkills.mockResolvedValueOnce(doc({ links: [] }));
    await expect(getConsumerPaths(ACCOUNT)).resolves.toEqual(noLinks);
    getSocSkills.mockResolvedValueOnce(doc({ paths: undefined }));
    await expect(getConsumerPaths(ACCOUNT)).resolves.toEqual(noLinks);
    getSocSkills.mockResolvedValueOnce(doc({ paths: { free: [], moreRoutes: 0, moreEndJobs: 0 } }));
    await expect(getConsumerPaths(ACCOUNT)).resolves.toEqual(noLinks);
    expect(typicalPaysFor).not.toHaveBeenCalled();
  });

  it('serves a US umbrella job its stored paths in dollars', async () => {
    getSocSkills.mockResolvedValueOnce(
      doc({
        country: 'usa',
        soc: '15-1250',
        title: 'Software and Web Developers',
        isUmbrella: true
      })
    );
    const result = await getConsumerPaths({
      ...ACCOUNT,
      country: 'usa',
      socCode: '15-1250',
      payCurrency: 'USD',
      location: 'Texas',
      locationGss: 'US-TX'
    });
    expect(result).toMatchObject({ status: 'ready', country: 'usa', currency: 'USD' });
  });

  it('passes a read failure through', async () => {
    getSocSkills.mockRejectedValueOnce(new Error('down'));
    await expect(getConsumerPaths(ACCOUNT)).rejects.toThrow('down');
  });
});
