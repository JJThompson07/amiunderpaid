import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type {
  SocCareerPathsSummary,
  SocSkillsDoc,
  StoredCareerPathTree
} from '../../../../shared/utils/skills';
import { fakeDb } from '../../../../shared/utils/tests/fixtures/fakeFirestore';
import type { Data } from '../../../../shared/utils/tests/fixtures/fakeFirestore';

// the unlocks live in an in-memory Firestore; the account, its ledger and the skills doc around it
let store = fakeDb();
vi.mock('../../firebase', () => ({ useAdminFirestore: (): Firestore => store.db }));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const getSocSkills = vi.fn();
vi.mock('../../skills', () => ({ getSocSkills }));
const typicalPaysFor = vi.fn();
vi.mock('../moneyAndPlace', () => ({ typicalPaysFor }));
const resolveWorkComparisonSalary = vi.fn();
vi.mock('../pay', () => ({ resolveWorkComparisonSalary }));
const runtime = { public: { consumerAccountsEnabled: true, usAccountsEnabled: true } };
vi.stubGlobal('useRuntimeConfig', () => runtime);

const {
  getConsumerPathPays,
  getConsumerPaths,
  getDashboardChosenPath,
  parseChosenPathInput,
  saveConsumerChosenPath,
  unlockConsumerPaths
} = await import('../paths');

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
  uid: 'u1',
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
  store = fakeDb();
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
      moreEndJobs: 24,
      unlocked: false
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

// --- the unlock (openspec paths-unlock) ---------------------------------------------------------

const USER = 'consumer_accounts/u1';
const UNLOCKS = `${USER}/path_unlocks`;
const AT = '2026-12-30T12:00:00.000Z';
const NOW = Date.parse(AT);

// 30 one-move routes, strongest first, then a two-move route through a flagged job
const TREE: StoredCareerPathTree = {
  j: {
    ...Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [
        `J${String(index)}`,
        {
          t: `Job ${String(index)}`,
          g: `Group ${String(index)}`,
          p: 40000 + index,
          m: false,
          h: false
        }
      ])
    ),
    '2133': {
      t: 'Analyst',
      g: 'Analysts',
      p: 50000,
      m: false,
      h: true,
      q: [{ k: 'rpr_licence', n: 'Analyst licence', u: 'https://example.test/a' }]
    }
  },
  r: [
    ...Array.from({ length: 30 }, (_, index) => ({
      s: [`J${String(index)}`],
      o: [0.4],
      sc: 0.9 - index / 100
    })),
    { s: ['J29', '2133'], o: [0.4, 0.2], sc: 0.3 }
  ]
};

const treeDoc = (soc = '2134'): SocSkillsDoc =>
  doc({ soc, nationalPay: 45000, paths: { ...PATHS, tree: TREE } });

const seed = (entries: [string, Data][]): void => {
  for (const [path, data] of entries) {
    store.docs.set(path, data);
  }
};
const unlockDoc = (soc: string, kind: 'paid' | 'free_from_tree', treeSocs: string[]): Data => ({
  socCode: soc,
  country: 'uk',
  kind,
  spendId: kind === 'paid' ? 'old-spend' : null,
  fromSocCode: null,
  treeSocs,
  unlockedAt: AT,
  chosenPath: null
});
const spends = (): Data[] =>
  [...store.docs]
    .filter(([path, data]) => path.includes('/credit_ledger/') && data.kind === 'spend')
    .map(([, data]) => data);

describe('the unlock', () => {
  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    seed([[USER, { creditsBalance: 3 }]]);
  });

  it('keeps the tree on the server until unlocked', async () => {
    const result = await getConsumerPaths(ACCOUNT);
    expect(result).toMatchObject({ status: 'ready', unlocked: false, moreRoutes: 310 });
    expect(JSON.stringify(result)).not.toContain('J29');
  });

  it('spends one credit, records the tree’s jobs and sends the whole tree', async () => {
    const result = await unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW });
    expect(result).toMatchObject({
      status: 'ready',
      unlocked: true,
      freeFromTree: false,
      creditsBalance: 2,
      alreadyUnlocked: false,
      moreRoutes: 0,
      chosenPath: null,
      tree: { startPay: 45000 }
    });
    expect(store.docs.get(`${UNLOCKS}/2134`)).toEqual({
      socCode: '2134',
      country: 'uk',
      kind: 'paid',
      spendId: 'spend-1',
      fromSocCode: null,
      treeSocs: Object.keys(TREE.j),
      unlockedAt: AT,
      chosenPath: null
    });
    expect(spends()).toEqual([
      expect.objectContaining({
        amount: -1,
        toolId: 'define_your_path',
        depth: null,
        targetId: '2134',
        targetName: 'Programmers'
      })
    ]);
    expect(store.docs.get(USER)).toMatchObject({ creditsBalance: 2 });
  });

  it('prices only the free five, the strongest 25 and the chosen path, never the whole tree', async () => {
    await unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW });
    const priced = typicalPaysFor.mock.calls.at(-1)![2] as string[];
    expect(priced).toContain('J24');
    // J25 to J29 rank below the strongest 25, and 2133 is priced only as one of the free five
    expect(priced.filter((soc) => /^J2[5-9]$/.test(soc))).toEqual([]);
    expect(priced).toEqual([...new Set(priced)]);
  });

  it('spends nothing more on a retry, a double click or two tabs', async () => {
    const [first, second] = await Promise.all([
      unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW }),
      unlockConsumerPaths(ACCOUNT, 'spend-2', { now: NOW })
    ]);
    expect([first.creditsBalance, second.creditsBalance]).toEqual([2, 2]);
    expect([first.alreadyUnlocked, second.alreadyUnlocked].sort()).toEqual([false, true]);
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-3', { now: NOW })).resolves.toMatchObject({
      alreadyUnlocked: true,
      creditsBalance: 2
    });
    expect(spends()).toHaveLength(1);
  });

  it('answers 402 with nothing written when the balance is short', async () => {
    seed([[USER, { creditsBalance: 0 }]]);
    const before = new Map(store.docs);
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW })).rejects.toMatchObject({
      statusCode: 402,
      data: { reason: 'insufficient-credits' }
    });
    expect(store.docs).toEqual(before);
  });

  it('refuses a job with no tree, and an account that has gone', async () => {
    getSocSkills.mockResolvedValueOnce(doc());
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-1')).rejects.toMatchObject({
      statusCode: 400
    });
    getSocSkills.mockResolvedValueOnce(null);
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-1')).rejects.toMatchObject({
      statusCode: 400
    });
    store.docs.delete(USER);
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-1')).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it('opens a job in a tree they paid for free, without writing on a read', async () => {
    seed([[`${UNLOCKS}/2136`, unlockDoc('2136', 'paid', ['2134', '2135'])]]);
    const before = new Map(store.docs);
    await expect(getConsumerPaths(ACCOUNT)).resolves.toMatchObject({
      unlocked: true,
      freeFromTree: true
    });
    expect(store.docs).toEqual(before);
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW })).resolves.toMatchObject({
      creditsBalance: 3,
      alreadyUnlocked: false,
      freeFromTree: true
    });
    expect(store.docs.get(`${UNLOCKS}/2134`)).toMatchObject({
      kind: 'free_from_tree',
      fromSocCode: '2136',
      spendId: null
    });
    expect(spends()).toHaveLength(0);
  });

  it('never passes a free unlock on (Josh, 30 Dec 2026)', async () => {
    seed([[`${UNLOCKS}/2133`, unlockDoc('2133', 'free_from_tree', ['2134'])]]);
    await expect(getConsumerPaths(ACCOUNT)).resolves.toMatchObject({ unlocked: false });
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW })).resolves.toMatchObject({
      creditsBalance: 2,
      freeFromTree: false
    });
  });
});

describe('the chosen path', () => {
  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    seed([
      [USER, { creditsBalance: 3 }],
      [`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', Object.keys(TREE.j))]
    ]);
    typicalPaysFor.mockResolvedValue(
      new Map([
        ['J29', { annualPay: 41000, national: false }],
        ['2133', { annualPay: 52000, national: true }]
      ])
    );
  });

  it('reads the body: a route of one to three jobs, or clear', () => {
    expect(parseChosenPathInput({ socs: ['A'] })).toEqual({ socs: ['A'] });
    expect(parseChosenPathInput({ clear: true })).toEqual({ clear: true });
    expect(parseChosenPathInput(null)).toBeNull();
    expect(parseChosenPathInput({ clear: false })).toBeNull();
    expect(parseChosenPathInput({ socs: ['2133>1137'] })).toBeNull();
  });

  it('saves a route from the stored tree with live pay, and shows it on the paths', async () => {
    const saved = await saveConsumerChosenPath(ACCOUNT, { socs: ['J29', '2133'] }, { now: NOW });
    expect(saved.chosenPath).toMatchObject({
      label: 'possible',
      endPay: 52000,
      steps: [
        { soc: 'J29', title: 'Job 29', typicalPay: 41000 },
        { soc: '2133', hardRequirements: TREE.j['2133']!.q }
      ]
    });
    expect(store.docs.get(`${UNLOCKS}/2134`)!.chosenPath).toEqual({
      steps: [
        { soc: 'J29', title: 'Job 29', groupTitle: 'Group 29', overlap: 0.4 },
        { soc: '2133', title: 'Analyst', groupTitle: 'Analysts', overlap: 0.2 }
      ],
      label: 'possible',
      weakestOverlap: 0.2,
      score: 0.3,
      chosenAt: AT
    });
    const paths = await getConsumerPaths(ACCOUNT);
    expect(paths).toMatchObject({ chosenPath: { endPay: 52000 } });
    // the chosen path's jobs are priced with the rest, even outside the strongest 25
    expect(typicalPaysFor.mock.calls.at(-1)![2]).toContain('2133');
  });

  it('refuses a route that isn’t on the tree, and a locked job group', async () => {
    await expect(saveConsumerChosenPath(ACCOUNT, { socs: ['2133', 'J29'] })).rejects.toMatchObject({
      statusCode: 400
    });
    store.docs.delete(`${UNLOCKS}/2134`);
    await expect(saveConsumerChosenPath(ACCOUNT, { socs: ['J29'] })).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: 'paths-locked' }
    });
  });

  it('clears it', async () => {
    await saveConsumerChosenPath(ACCOUNT, { socs: ['J29'] }, { now: NOW });
    await expect(saveConsumerChosenPath(ACCOUNT, { clear: true })).resolves.toEqual({
      chosenPath: null,
      pays: {}
    });
    expect(store.docs.get(`${UNLOCKS}/2134`)!.chosenPath).toBeNull();
  });

  it('writes a free job’s unlock with its first chosen path, and leaves other trees alone', async () => {
    store.docs.delete(`${UNLOCKS}/2134`);
    const other = {
      ...unlockDoc('2136', 'paid', ['2134']),
      chosenPath: { steps: [], chosenAt: AT }
    };
    seed([[`${UNLOCKS}/2136`, other]]);
    await expect(saveConsumerChosenPath(ACCOUNT, { clear: true })).resolves.toMatchObject({
      chosenPath: null
    });
    expect(store.docs.has(`${UNLOCKS}/2134`)).toBe(false);
    await saveConsumerChosenPath(ACCOUNT, { socs: ['J0'] }, { now: NOW });
    expect(store.docs.get(`${UNLOCKS}/2134`)).toMatchObject({
      kind: 'free_from_tree',
      fromSocCode: '2136',
      chosenPath: { steps: [expect.objectContaining({ soc: 'J0' })] }
    });
    expect(store.docs.get(`${UNLOCKS}/2136`)).toEqual(other);
  });

  it('shows on the dashboard only for the current job group, and never fails it', async () => {
    await expect(getDashboardChosenPath(ACCOUNT)).resolves.toBeNull();
    await saveConsumerChosenPath(ACCOUNT, { socs: ['J29', '2133'] }, { now: NOW });
    await expect(getDashboardChosenPath(ACCOUNT)).resolves.toMatchObject({
      endPay: 52000,
      gainOverUserPct: 0.3
    });
    await expect(getDashboardChosenPath({ ...ACCOUNT, socCode: '2133' })).resolves.toBeNull();
    await expect(getDashboardChosenPath({ ...ACCOUNT, socCode: null })).resolves.toBeNull();
    runtime.public.usAccountsEnabled = false;
    await expect(
      getDashboardChosenPath({ ...ACCOUNT, country: 'usa', socCode: '2134' })
    ).resolves.toBeNull();
    runtime.public.usAccountsEnabled = true;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    typicalPaysFor.mockRejectedValueOnce(new Error('down'));
    await expect(getDashboardChosenPath(ACCOUNT)).resolves.toBeNull();
    typicalPaysFor.mockRejectedValueOnce('down');
    await expect(getDashboardChosenPath(ACCOUNT)).resolves.toBeNull();
    expect(warn).toHaveBeenCalledWith('[paths] chosen path read failed:', 'down');
    warn.mockRestore();
  });
});

describe('pay for jobs that come into view', () => {
  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    typicalPaysFor.mockResolvedValue(new Map([['J29', { annualPay: 41000, national: false }]]));
  });

  it('prices jobs on an unlocked tree only', async () => {
    await expect(getConsumerPathPays(ACCOUNT, ['J29'])).rejects.toMatchObject({
      statusCode: 403
    });
    seed([[`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])]]);
    await expect(getConsumerPathPays(ACCOUNT, ['J29', 'J29'])).resolves.toEqual({
      pays: { J29: { typicalPay: 41000, national: false } }
    });
    expect(typicalPaysFor).toHaveBeenCalledWith('uk', expect.anything(), ['J29']);
    await expect(getConsumerPathPays(ACCOUNT, ['9999'])).rejects.toMatchObject({
      statusCode: 400
    });
    await expect(getConsumerPathPays(ACCOUNT, [])).rejects.toMatchObject({ statusCode: 400 });
    // names every object has are not jobs on the tree
    for (const name of ['constructor', 'toString', '__proto__']) {
      await expect(getConsumerPathPays(ACCOUNT, [name])).rejects.toMatchObject({
        statusCode: 400
      });
    }
    expect(typicalPaysFor).toHaveBeenCalledTimes(1);
  });

  it('has no pay without a work place, and none for a job without a figure', async () => {
    seed([[`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])]]);
    await expect(
      getConsumerPathPays({ ...ACCOUNT, location: null, locationGss: null }, ['J29'])
    ).resolves.toEqual({ pays: {} });
    typicalPaysFor.mockResolvedValueOnce(new Map([['J29', null]]));
    await expect(getConsumerPathPays(ACCOUNT, ['J29'])).resolves.toEqual({
      pays: { J29: { typicalPay: null, national: false } }
    });
  });
});
