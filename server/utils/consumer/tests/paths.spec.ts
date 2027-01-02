import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type {
  SocCareerPathsSummary,
  SocSkillsDoc,
  StoredCareerPathTree,
  TreeJobMeta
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
const getCountryEssentialSkills = vi.fn();
const getCountryJobFamilies = vi.fn();
vi.mock('../../skills', () => ({ getCountryEssentialSkills, getCountryJobFamilies, getSocSkills }));
const readLatestCvMatchedSkills = vi.fn();
vi.mock('../../cv/versions', () => ({ readLatestCvMatchedSkills }));
const typicalPaysFor = vi.fn();
vi.mock('../moneyAndPlace', () => ({ typicalPaysFor }));
const resolveWorkComparisonSalary = vi.fn();
vi.mock('../pay', () => ({ resolveWorkComparisonSalary }));
const runtime = { public: { consumerAccountsEnabled: true, usAccountsEnabled: true } };
vi.stubGlobal('useRuntimeConfig', () => runtime);

const {
  getConsumerPathKeepGoing,
  getConsumerPathPays,
  getConsumerPaths,
  getConsumerPathsReport,
  getDashboardChosenPath,
  getPublicPathData,
  parseChosenPathInput,
  parseKeptPathInput,
  readPathUnlock,
  saveConsumerChosenPath,
  unlockConsumerPaths,
  updateConsumerKeptPaths
} = await import('../paths');
const { clearToolCreditPricesCache } = await import('../creditPrices');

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
  clearToolCreditPricesCache();
  runtime.public.usAccountsEnabled = true;
  getSocSkills.mockResolvedValue(doc());
  getCountryEssentialSkills.mockResolvedValue({});
  getCountryJobFamilies.mockResolvedValue({});
  readLatestCvMatchedSkills.mockResolvedValue(null);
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
      socCode: '2134',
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
const usageRecords = (): Data[] =>
  [...store.docs].filter(([path]) => path.startsWith('ai_usage_records/')).map(([, data]) => data);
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
    // a locked page never reads the family names (openspec paths-grouped-web)
    expect(result).not.toHaveProperty('families');
    expect(getCountryJobFamilies).not.toHaveBeenCalled();
  });

  it('spends one credit, records the tree’s jobs and sends the whole tree', async () => {
    const result = await unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 });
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

  it('prices only the free five, the strongest 25 and the chosen path before the family names are imported, never the whole tree', async () => {
    await unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 });
    const priced = typicalPaysFor.mock.calls.at(-1)![2] as string[];
    expect(priced).toContain('J24');
    // J25 to J29 rank below the strongest 25, and 2133 is priced only as one of the free five
    expect(priced.filter((soc) => /^J2[5-9]$/.test(soc))).toEqual([]);
    expect(priced).toEqual([...new Set(priced)]);
  });

  it('sends the tree’s family names and prices each area’s top 5 (openspec paths-grouped-web)', async () => {
    const job = (t: string): TreeJobMeta => ({ t, g: t, p: 40000, m: false, h: false });
    const grouped = {
      j: Object.fromEntries(
        ['2421', '2422', '2423', '2424', '2425', '2426', '2427', '1131'].map((soc) => [
          soc,
          job(soc)
        ])
      ),
      r: [
        ...['2421', '2422', '2423', '2424', '2425', '2426', '2427'].map((soc, index) => ({
          s: [soc],
          o: [0.6],
          sc: 0.9 - index / 100
        })),
        { s: ['1131'], o: [0.5], sc: 0.5 }
      ]
    };
    getSocSkills.mockResolvedValue(
      doc({ soc: '2134', nationalPay: 45000, paths: { ...PATHS, tree: grouped } })
    );
    getCountryJobFamilies.mockResolvedValue({
      '242': 'Finance Professionals',
      '113': 'Functional Managers and Directors',
      '911': 'Not on this tree'
    });
    const result = await unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 });
    expect(result).toMatchObject({
      families: { '242': 'Finance Professionals', '113': 'Functional Managers and Directors' }
    });
    expect(result).not.toHaveProperty('families.911');
    expect(getCountryJobFamilies).toHaveBeenCalledWith('uk');
    const priced = typicalPaysFor.mock.calls.at(-1)![2] as string[];
    // the finance area's top 5 and the managers' one route; 2426 and 2427 rank 6th and 7th
    expect(priced).toEqual(expect.arrayContaining(['2421', '2425', '1131']));
    expect(priced).not.toContain('2426');
    expect(priced).not.toContain('2427');
  });

  it('spends nothing more on a retry, a double click or two tabs', async () => {
    const [first, second] = await Promise.all([
      unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 }),
      unlockConsumerPaths(ACCOUNT, 'spend-2', { now: NOW, expectedCost: 1 })
    ]);
    expect([first.creditsBalance, second.creditsBalance]).toEqual([2, 2]);
    expect([first.alreadyUnlocked, second.alreadyUnlocked].sort()).toEqual([false, true]);
    await expect(
      unlockConsumerPaths(ACCOUNT, 'spend-3', { now: NOW, expectedCost: 1 })
    ).resolves.toMatchObject({
      alreadyUnlocked: true,
      creditsBalance: 2
    });
    expect(spends()).toHaveLength(1);
  });

  it('answers 402 with nothing written when the balance is short', async () => {
    seed([[USER, { creditsBalance: 0 }]]);
    const before = new Map(store.docs);
    await expect(
      unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 })
    ).rejects.toMatchObject({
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
    await expect(
      unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 })
    ).resolves.toMatchObject({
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

  it('records a first unlock, paid or free, for the usage page, and never a repeat', async () => {
    seed([[USER, { creditsBalance: 3 }]]);
    await unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 });
    await unlockConsumerPaths(ACCOUNT, 'spend-2', { now: NOW, expectedCost: 1 });
    expect(usageRecords()).toEqual([
      expect.objectContaining({
        toolId: 'define_your_path',
        usesAi: false,
        model: null,
        costUsd: null,
        creditsCharged: 1,
        creditsFromFree: 1,
        country: 'uk'
      })
    ]);
    expect(JSON.stringify(usageRecords())).not.toContain('2134');
  });

  it('records a free unlock from a paid tree as charging nothing', async () => {
    seed([[`${UNLOCKS}/2136`, unlockDoc('2136', 'paid', ['2134', '2135'])]]);
    await unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW });
    expect(usageRecords()).toEqual([expect.objectContaining({ creditsCharged: 0 })]);
  });

  it('charges the saved price, worked out once before the transaction', async () => {
    seed([
      [USER, { creditsBalance: 5 }],
      ['consumer_tool_settings/credit_prices', { prices: { define_your_path: { costs: 2 } } }]
    ]);
    await expect(
      unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 2 })
    ).resolves.toMatchObject({ creditsBalance: 3 });
    expect(spends()).toEqual([expect.objectContaining({ amount: -2 })]);
  });

  it.each([
    ['above the price the page showed', 0],
    ['with no price from the page', undefined]
  ])('answers 409 with nothing written for a price %s', async (_label, expectedCost) => {
    const before = new Map(store.docs);
    await expect(
      unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'price-changed', cost: 1 } });
    expect(store.docs).toEqual(before);
  });

  it('never blocks a free unlock or a repeat on the price', async () => {
    seed([[`${UNLOCKS}/2136`, unlockDoc('2136', 'paid', ['2134', '2135'])]]);
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW })).resolves.toMatchObject({
      freeFromTree: true
    });
    await expect(unlockConsumerPaths(ACCOUNT, 'spend-2', { now: NOW })).resolves.toMatchObject({
      alreadyUnlocked: true
    });
  });

  it('never passes a free unlock on (Josh, 30 Dec 2026)', async () => {
    seed([[`${UNLOCKS}/2133`, unlockDoc('2133', 'free_from_tree', ['2134'])]]);
    await expect(getConsumerPaths(ACCOUNT)).resolves.toMatchObject({ unlocked: false });
    await expect(
      unlockConsumerPaths(ACCOUNT, 'spend-1', { now: NOW, expectedCost: 1 })
    ).resolves.toMatchObject({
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

// ---- 6d-2b (openspec paths-gaps-and-report) ----

const REPORT = `${USER}/reports/path_2134`;
const ESSENTIAL = {
  '2134': [
    { id: 's1', l: 'Code' },
    { id: 's2', l: 'Test' }
  ],
  '2133': [
    { id: 's1', l: 'Code' },
    { id: 's3', l: 'Model' }
  ],
  J29: [{ id: 's4', l: 'Plan' }],
  '9999': [{ id: 's9', l: 'Never sent' }]
};

describe('the skill gaps and kept paths on the unlocked page', () => {
  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    getCountryEssentialSkills.mockResolvedValue(ESSENTIAL);
  });

  it('sends the essential skills of their job and the tree only, with what their CV showed', async () => {
    seed([[`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])]]);
    readLatestCvMatchedSkills.mockResolvedValue([
      { matchedSkillId: 's1' },
      { matchedSkillId: null },
      { matchedSkillId: 's1' },
      { matchedSkillId: 's3' }
    ]);
    const result = await getConsumerPaths(ACCOUNT, { db: store.db });
    expect(result).toMatchObject({
      unlocked: true,
      essentialSkills: {
        labels: { s1: 'Code', s2: 'Test', s3: 'Model', s4: 'Plan' },
        jobs: { '2134': ['s1', 's2'], '2133': ['s1', 's3'], J29: ['s4'] }
      },
      cvMatchedSkillIds: ['s1', 's3'],
      keptPathKeys: [],
      keptCount: 0
    });
    expect(JSON.stringify(result)).not.toContain('Never sent');
    expect(getCountryEssentialSkills).toHaveBeenCalledWith('uk');
  });

  it('has no CV skills without a scored CV or a matched skill, and sends no gaps while locked', async () => {
    readLatestCvMatchedSkills.mockResolvedValue([{ matchedSkillId: null }]);
    seed([
      [
        `${UNLOCKS}/2134`,
        { ...unlockDoc('2134', 'paid', []), keptPaths: [{ steps: [step('J29')] }] }
      ]
    ]);
    await expect(getConsumerPaths(ACCOUNT, { db: store.db })).resolves.toMatchObject({
      cvMatchedSkillIds: null,
      keptPathKeys: ['J29'],
      keptCount: 1
    });
    store.docs.delete(`${UNLOCKS}/2134`);
    vi.clearAllMocks();
    const locked = await getConsumerPaths(ACCOUNT, { db: store.db });
    expect(locked).not.toHaveProperty('essentialSkills');
    expect(getCountryEssentialSkills).not.toHaveBeenCalled();
    expect(readLatestCvMatchedSkills).not.toHaveBeenCalled();
  });
});

describe('the report made at the unlock, and by a new chosen path', () => {
  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    seed([[USER, { creditsBalance: 3 }]]);
  });

  it('makes the tree’s report with a paid unlock, once', async () => {
    await unlockConsumerPaths(ACCOUNT, 'spend-1', { db: store.db, now: NOW, expectedCost: 1 });
    expect(store.docs.get(REPORT)).toMatchObject({
      id: 'path_2134',
      toolId: 'define_your_path',
      title: 'Programmers',
      isPaid: false,
      pathSocCode: '2134',
      createdAt: AT,
      updatedAt: AT
    });
    await unlockConsumerPaths(ACCOUNT, 'spend-2', {
      db: store.db,
      now: NOW + 1000,
      expectedCost: 1
    });
    expect(store.docs.get(REPORT)?.updatedAt).toBe(AT);
  });

  it('makes it with a free unlock too', async () => {
    seed([[`${UNLOCKS}/2136`, unlockDoc('2136', 'paid', ['2134'])]]);
    await unlockConsumerPaths(ACCOUNT, 'spend-1', { db: store.db, now: NOW, expectedCost: 1 });
    expect(store.docs.get(REPORT)?.toolId).toBe('define_your_path');
    expect(spends()).toHaveLength(0);
  });

  it('brings a deleted report back with a new chosen path, and clears the mark', async () => {
    seed([[`${UNLOCKS}/2134`, { ...unlockDoc('2134', 'paid', []), reportDeletedAt: AT }]]);
    await saveConsumerChosenPath(ACCOUNT, { socs: ['J0'] }, { db: store.db, now: NOW });
    expect(store.docs.get(REPORT)?.toolId).toBe('define_your_path');
    expect(store.docs.get(`${UNLOCKS}/2134`)?.reportDeletedAt).toBeNull();
  });

  it('moves an existing report up with a new chosen path, and makes none when clearing', async () => {
    seed([
      [`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])],
      [REPORT, { toolId: 'define_your_path', updatedAt: AT }]
    ]);
    await saveConsumerChosenPath(ACCOUNT, { socs: ['J0'] }, { db: store.db, now: NOW + 5000 });
    expect(store.docs.get(REPORT)?.updatedAt).toBe(new Date(NOW + 5000).toISOString());
    expect(store.docs.get(`${UNLOCKS}/2134`)).not.toHaveProperty('reportDeletedAt');
    store.docs.delete(REPORT);
    await saveConsumerChosenPath(ACCOUNT, { clear: true }, { db: store.db, now: NOW });
    expect(store.docs.has(REPORT)).toBe(false);
  });

  it('makes a free job’s report with its first chosen path', async () => {
    seed([[`${UNLOCKS}/2136`, unlockDoc('2136', 'paid', ['2134'])]]);
    await saveConsumerChosenPath(ACCOUNT, { socs: ['J0'] }, { db: store.db, now: NOW });
    expect(store.docs.get(REPORT)?.toolId).toBe('define_your_path');
  });
});

const KEEP_GOING_DOC = doc({
  soc: '2133',
  title: 'Analysts',
  nationalPay: 50000,
  paths: {
    free: [
      {
        steps: [step('1137')],
        score: 0.6,
        label: 'good',
        weakestOverlap: 0.3,
        nationalGainPct: -0.1
      },
      {
        steps: [step('2137')],
        score: 0.5,
        label: 'good',
        weakestOverlap: 0.3,
        nationalGainPct: null
      }
    ],
    moreRoutes: 0,
    moreEndJobs: 0
  }
});

describe('Keep going', () => {
  beforeEach(() => {
    getSocSkills.mockImplementation(async (soc: string) =>
      soc === '2134' ? treeDoc() : soc === '2133' ? KEEP_GOING_DOC : null
    );
    getCountryEssentialSkills.mockResolvedValue(ESSENTIAL);
    typicalPaysFor.mockResolvedValue(
      new Map([
        ['2133', { annualPay: 52000, national: false }],
        ['1137', { annualPay: 48000, national: false }],
        ['2137', null]
      ])
    );
    seed([[`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])]]);
  });

  it('sends the end job’s own top paths, priced against its pay, and flags the top of a path', async () => {
    const result = await getConsumerPathKeepGoing(ACCOUNT, '2133', { db: store.db });
    expect(result).toMatchObject({
      status: 'ready',
      soc: '2133',
      title: 'Analysts',
      basePay: 52000,
      mayBeTopOfPath: true,
      essentialSkills: { jobs: { '2133': ['s1', 's3'] } }
    });
    expect(result.status === 'ready' && result.paths.map((path) => path.endPay)).toEqual([
      48000,
      null
    ]);
  });

  it('falls back to national pay, and answers no_links for a job with no paths', async () => {
    typicalPaysFor.mockResolvedValue(new Map());
    await expect(
      getConsumerPathKeepGoing(ACCOUNT, '2133', { db: store.db })
    ).resolves.toMatchObject({
      basePay: 50000
    });
    getSocSkills.mockImplementation(async (soc: string) =>
      soc === '2134' ? treeDoc() : doc({ soc, title: 'Leaf', paths: undefined })
    );
    await expect(getConsumerPathKeepGoing(ACCOUNT, '2133', { db: store.db })).resolves.toEqual({
      status: 'no_links',
      soc: '2133',
      title: 'Leaf'
    });
  });

  it('refuses a code from another country or with no doc, and a locked job group', async () => {
    await expect(
      getConsumerPathKeepGoing(ACCOUNT, '15-1252', { db: store.db })
    ).rejects.toMatchObject({
      statusCode: 400
    });
    await expect(getConsumerPathKeepGoing(ACCOUNT, '9998', { db: store.db })).rejects.toMatchObject(
      {
        statusCode: 400
      }
    );
    store.docs.delete(`${UNLOCKS}/2134`);
    await expect(getConsumerPathKeepGoing(ACCOUNT, '2133', { db: store.db })).rejects.toMatchObject(
      {
        statusCode: 403,
        data: { reason: 'paths-locked' }
      }
    );
  });
});

describe('kept paths', () => {
  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    seed([[`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])]]);
  });

  it('reads the body: keep or remove one route, on an optional job group', () => {
    expect(parseKeptPathInput({ socs: ['J0'] })).toEqual({ socs: ['J0'] });
    expect(parseKeptPathInput({ socCode: '2136', remove: ['J0', '2133'] })).toEqual({
      socCode: '2136',
      remove: ['J0', '2133']
    });
    expect(parseKeptPathInput({ socCode: '15-1252', socs: ['J0'] })).toEqual({
      socCode: '15-1252',
      socs: ['J0']
    });
    for (const bad of [
      null,
      {},
      { socs: [] },
      { socs: ['a', 'b', 'c', 'd'] },
      { socs: ['a>b'] },
      { socs: ['J0'], remove: ['J0'] },
      { socCode: 'nope', socs: ['J0'] },
      { remove: 'J0' }
    ]) {
      expect(parseKeptPathInput(bad)).toBeNull();
    }
  });

  it('keeps a route from the stored tree once, and removes it', async () => {
    const first = await updateConsumerKeptPaths(
      ACCOUNT,
      { socs: ['J29', '2133'] },
      { db: store.db, now: NOW }
    );
    expect(first).toEqual({ socCode: '2134', keptPathKeys: ['J29>2133'], keptCount: 1 });
    expect(store.docs.get(`${UNLOCKS}/2134`)?.keptPaths).toEqual([
      expect.objectContaining({
        score: 0.3,
        keptAt: AT,
        steps: [
          expect.objectContaining({ soc: 'J29' }),
          expect.objectContaining({ soc: '2133', groupTitle: 'Analysts' })
        ]
      })
    ]);
    const commits = store.commits;
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { socs: ['J29', '2133'] }, { db: store.db, now: NOW })
    ).resolves.toMatchObject({ keptCount: 1 });
    expect(store.commits).toBe(commits);
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { remove: ['J29', '2133'] }, { db: store.db, now: NOW })
    ).resolves.toEqual({ socCode: '2134', keptPathKeys: [], keptCount: 0 });
  });

  it('refuses a sixth, a route off the tree, a locked tree and an account with no job group', async () => {
    for (const index of [0, 1, 2, 3, 4]) {
      await updateConsumerKeptPaths(
        ACCOUNT,
        { socs: [`J${String(index)}`] },
        { db: store.db, now: NOW }
      );
    }
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { socs: ['J5'] }, { db: store.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'kept-paths-limit' } });
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { socs: ['NOPE'] }, { db: store.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400 });
    getSocSkills.mockResolvedValue(null);
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { socs: ['J0'] }, { db: store.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      updateConsumerKeptPaths(
        ACCOUNT,
        { socCode: '2136', remove: ['J0'] },
        { db: store.db, now: NOW }
      )
    ).rejects.toMatchObject({ statusCode: 403, data: { reason: 'paths-locked' } });
    await expect(
      updateConsumerKeptPaths({ ...ACCOUNT, socCode: null }, { remove: ['J0'] }, { db: store.db })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('moves an existing report up, never makes a deleted one again, and works on an older tree', async () => {
    seed([[REPORT, { toolId: 'define_your_path', updatedAt: AT }]]);
    await updateConsumerKeptPaths(ACCOUNT, { socs: ['J0'] }, { db: store.db, now: NOW + 1000 });
    expect(store.docs.get(REPORT)?.updatedAt).toBe(new Date(NOW + 1000).toISOString());
    store.docs.delete(REPORT);
    await updateConsumerKeptPaths(ACCOUNT, { socs: ['J1'] }, { db: store.db, now: NOW });
    expect(store.docs.has(REPORT)).toBe(false);
    seed([[`${UNLOCKS}/2136`, unlockDoc('2136', 'paid', [])]]);
    await expect(
      updateConsumerKeptPaths(
        ACCOUNT,
        { socCode: '2136', socs: ['J0'] },
        { db: store.db, now: NOW }
      )
    ).resolves.toMatchObject({ socCode: '2136', keptCount: 1 });
  });
});

describe('dived paths (openspec paths-dive)', () => {
  const dived = (socs: string[], diveId: string): Data => ({
    steps: socs.map((soc) => step(soc)),
    score: 0.3,
    label: 'possible',
    weakestOverlap: 0.3,
    keptAt: AT,
    dived: true,
    diveId
  });

  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    getCountryEssentialSkills.mockResolvedValue(ESSENTIAL);
  });

  it('keeps five free paths beside any number with a plan, and never removes one with a plan', async () => {
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          keptPaths: [dived(['J8'], '2134__J8'), dived(['J9'], '2134__J9')]
        }
      ]
    ]);
    for (const index of [0, 1, 2, 3]) {
      await updateConsumerKeptPaths(
        ACCOUNT,
        { socs: [`J${String(index)}`] },
        { db: store.db, now: NOW }
      );
    }
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { socs: ['J4'] }, { db: store.db, now: NOW })
    ).resolves.toMatchObject({ keptCount: 5 });
    expect(store.docs.get(`${UNLOCKS}/2134`)?.keptPaths).toHaveLength(7);
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { socs: ['J5'] }, { db: store.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'kept-paths-limit' } });
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { remove: ['J8'] }, { db: store.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'cannot-remove-dived-path' } });
    expect(store.docs.get(`${UNLOCKS}/2134`)?.keptPaths).toHaveLength(7);
  });

  it('sends the page each dived path’s plan and counts only the free ones', async () => {
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          keptPaths: [
            dived(['J29', '2133'], '2134__J29_2133'),
            { steps: [step('J0')] },
            // part planned (paths-dive-length): 1 of its 2 moves
            { ...dived(['J5', 'J6'], '2134__J5_J6'), plannedMoves: 1, totalMoves: 2 }
          ]
        }
      ]
    ]);
    const paths = await getConsumerPaths(ACCOUNT, { db: store.db });
    expect(paths).toMatchObject({ keptPathKeys: ['J29>2133', 'J0', 'J5>J6'], keptCount: 1 });
    expect((paths as { dives?: unknown }).dives).toEqual({
      // one from before length pricing covers its whole route
      'J29>2133': {
        diveId: '2134__J29_2133',
        endJobTitle: 'Job 2133',
        plannedMoves: 2,
        totalMoves: 2,
        totalTime: null
      },
      'J5>J6': {
        diveId: '2134__J5_J6',
        endJobTitle: 'Job J6',
        plannedMoves: 1,
        totalMoves: 2,
        totalTime: null
      }
    });
  });

  it('fails a dive stuck past its limit when the page is read', async () => {
    seed([
      [`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])],
      [
        `${USER}/path_dive_jobs/current`,
        { jobId: 'j1', status: 'writing', startedAt: '2026-01-01T00:00:00.000Z' }
      ]
    ]);
    await getConsumerPaths(ACCOUNT, { db: store.db });
    expect(store.docs.get(`${USER}/path_dive_jobs/current`)).toMatchObject({
      status: 'failed',
      errorReason: 'timed-out'
    });
  });

  it('puts the chosen path’s favourite plan in the report, and the other plans apart', async () => {
    const plan = { totalTime: '2 years', totalTimeNote: null, moves: [] };
    const chosenSteps = [step('J29'), step('2133')];
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          chosenPath: {
            steps: chosenSteps,
            score: 0.3,
            label: 'possible',
            weakestOverlap: 0.3,
            chosenAt: AT
          },
          keptPaths: [
            dived(['J29', '2133'], '2134__J29_2133'),
            dived(['J0'], '2134__J0'),
            dived(['J1'], '2134__J1'),
            {
              ...dived(['J2', 'X9'], '2134__J2_X9'),
              requirements: { X9: [{ k: 'professional_body', n: 'Chartered' }] }
            }
          ]
        }
      ],
      [
        `${UNLOCKS}/2134/dives/2134__J29_2133`,
        { socs: ['J29', '2133'], favouriteVersion: 2, versionCount: 2 }
      ],
      [`${UNLOCKS}/2134/dives/2134__J29_2133/versions/2`, { plan }],
      [
        `${UNLOCKS}/2134/dives/2134__J0`,
        // part planned: 1 of its 2 moves (paths-dive-length)
        { socs: ['J0', 'J1'], plannedMoves: 1, favouriteVersion: 1, versionCount: 1 }
      ],
      [`${UNLOCKS}/2134/dives/2134__J0/versions/1`, { plan }]
    ]);
    const data = await getConsumerPathsReport(ACCOUNT, '2134', { db: store.db });
    expect(data?.chosenPlan).toEqual({
      diveId: '2134__J29_2133',
      favouriteVersion: 2,
      versionCount: 2,
      plan,
      plannedMoves: 2,
      totalMoves: 2
    });
    // a plan that can't be read is left out, never shown broken
    expect(data?.keptPlans).toEqual({
      J0: {
        diveId: '2134__J0',
        favouriteVersion: 1,
        versionCount: 1,
        plan,
        plannedMoves: 1,
        totalMoves: 2
      }
    });
    expect(data?.keptPaths.at(-1)?.steps.at(-1)).toMatchObject({
      soc: 'X9',
      hardRequirements: [{ k: 'professional_body', n: 'Chartered' }]
    });
  });
});

describe('compared paths (openspec paths-compare)', () => {
  const kept = (socs: string[], extra: Data = {}): Data => ({
    steps: socs.map((soc) => step(soc)),
    score: 0.3,
    label: 'possible',
    weakestOverlap: 0.3,
    keptAt: AT,
    ...extra
  });
  const comparison = (id: string, a: string, b: string, at: string): Data => ({
    compareId: id,
    routeAKey: a,
    routeBKey: b,
    endTitleA: `Job ${a}`,
    endTitleB: `Job ${b}`,
    updatedAt: at
  });

  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    getCountryEssentialSkills.mockResolvedValue(ESSENTIAL);
  });

  it('sends paid-kept keys, kept routes the tree lacks, plan times and the comparisons', async () => {
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          keptPaths: [
            kept(['J0'], { compared: true }),
            kept(['J1']),
            kept(['J2'], { dived: true, diveId: '2134__J2', totalTime: '1 to 2 years' }),
            // a Keep going route kept by a comparison: not on the tree
            kept(['J3', 'X9'], {
              compared: true,
              segmentLengths: [1, 1],
              requirements: { X9: [{ k: 'professional_body', n: 'Chartered' }] }
            })
          ],
          keptComparisons: [comparison('2134__J0__J3_X9', 'J3>X9', 'J0', AT)]
        }
      ]
    ]);
    const paths = (await getConsumerPaths(ACCOUNT, { db: store.db })) as Data;
    expect(paths).toMatchObject({ keptCount: 1, paidKeptKeys: ['J0', 'J2', 'J3>X9'] });
    expect((paths.dives as Data).J2).toMatchObject({ totalTime: '1 to 2 years' });
    const extra = paths.extraKeptPaths as Data[];
    expect(extra).toHaveLength(1);
    expect(extra[0]).toMatchObject({ socs: ['J3', 'X9'], segmentLengths: [1, 1] });
    expect((extra[0]!.view as Data).steps).toEqual([
      expect.objectContaining({ soc: 'J3' }),
      expect.objectContaining({ soc: 'X9', hardRequirements: [expect.any(Object)] })
    ]);
    // the pair is found whichever side each path was on
    expect(paths.comparisons).toEqual({
      'J0||J3>X9': {
        compareId: '2134__J0__J3_X9',
        routeAKey: 'J3>X9',
        routeBKey: 'J0',
        endTitleA: 'Job J3>X9',
        endTitleB: 'Job J0'
      }
    });
  });

  it('keeps five free paths beside compared ones, and never removes a compared path', async () => {
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          keptPaths: [
            ...['J0', 'J1', 'J2', 'J3'].map((soc) => kept([soc])),
            kept(['J4'], { compared: true }),
            kept(['J5'], { compared: true })
          ]
        }
      ]
    ]);
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { socs: ['J6'] }, { db: store.db, now: NOW })
    ).resolves.toMatchObject({ keptCount: 5 });
    await expect(
      updateConsumerKeptPaths(ACCOUNT, { remove: ['J4'] }, { db: store.db, now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'cannot-remove-paid-path' } });
  });

  it('puts each saved comparison’s favourite summary on the report, newest first', async () => {
    const result = { betterFit: 'a', verdictHeadline: 'J0 suits you.' };
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          keptPaths: [kept(['J0'], { compared: true }), kept(['J1'], { compared: true })],
          keptComparisons: [
            comparison('2134__J0__J1', 'J0', 'J1', AT),
            comparison('2134__J0__J2', 'J0', 'J2', AT),
            comparison('2134__J1__J2', 'J2', 'J1', AT)
          ]
        }
      ],
      [
        `${UNLOCKS}/2134/comparisons/2134__J0__J1`,
        {
          routeAKey: 'J0',
          routeBKey: 'J1',
          endTitleA: 'A',
          endTitleB: 'B',
          favouriteVersion: 1,
          versionCount: 1
        }
      ],
      [`${UNLOCKS}/2134/comparisons/2134__J0__J1/versions/1`, { result }],
      [
        `${UNLOCKS}/2134/comparisons/2134__J1__J2`,
        {
          routeAKey: 'J2',
          routeBKey: 'J1',
          endTitleA: 'C',
          endTitleB: 'B',
          favouriteVersion: 2,
          versionCount: 2
        }
      ],
      [`${UNLOCKS}/2134/comparisons/2134__J1__J2/versions/2`, { result }]
    ]);
    const data = await getConsumerPathsReport(ACCOUNT, '2134', { db: store.db });
    expect(data?.paidKeptKeys).toEqual(['J0', 'J1']);
    // one that can't be read (no doc, or no version) is left out
    expect(data?.comparisons.map((entry) => entry.compareId)).toEqual([
      '2134__J1__J2',
      '2134__J0__J1'
    ]);
    expect(data?.comparisons[0]).toEqual({
      compareId: '2134__J1__J2',
      routeAKey: 'J2',
      routeBKey: 'J1',
      endTitleA: 'C',
      endTitleB: 'B',
      favouriteVersion: 2,
      versionCount: 2,
      result
    });
  });
});

describe('the Define Your Path report’s content', () => {
  beforeEach(() => {
    getSocSkills.mockResolvedValue(treeDoc());
    getCountryEssentialSkills.mockResolvedValue(ESSENTIAL);
    typicalPaysFor.mockResolvedValue(new Map([['2133', { annualPay: 52000, national: false }]]));
  });

  const chosen = {
    steps: [
      { soc: 'J29', title: 'Job 29', groupTitle: 'Group 29', overlap: 0.4 },
      { soc: '2133', title: 'Analyst', groupTitle: 'Analysts', overlap: 0.2 }
    ],
    score: 0.3,
    label: 'possible',
    weakestOverlap: 0.2,
    chosenAt: AT
  };

  it('reads the chosen and kept paths and the free five live, with skills for every step', async () => {
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          chosenPath: chosen,
          keptPaths: [{ ...chosen, keptAt: AT }]
        }
      ]
    ]);
    const data = await getConsumerPathsReport(ACCOUNT, '2134', { db: store.db });
    expect(data).toMatchObject({
      socCode: '2134',
      country: 'uk',
      currency: 'GBP',
      workAreaName: 'North West',
      jobTitle: 'Software developer',
      jobGroupTitle: 'Programmers',
      userPay: 40000,
      isCurrentJobGroup: true,
      chosenPath: { endPay: 52000 },
      chosenEndNationalPay: 50000,
      cvMatchedSkillIds: null
    });
    expect(data?.keptPaths).toHaveLength(1);
    expect(data?.topPaths).toHaveLength(2);
    expect(data?.essentialSkills.jobs).toMatchObject({
      '2134': ['s1', 's2'],
      '2133': ['s1', 's3']
    });
    await expect(
      getConsumerPathsReport({ ...ACCOUNT, socCode: '2136', jobTitle: '  ' }, '2134', {
        db: store.db
      })
    ).resolves.toMatchObject({
      isCurrentJobGroup: false,
      jobTitle: null,
      chosenPath: { label: 'possible' }
    });
  });

  it('prices a tree from the country they lived in before nationally, without their salary or area', async () => {
    seed([[`${UNLOCKS}/2134`, { ...unlockDoc('2134', 'paid', []), chosenPath: chosen }]]);
    typicalPaysFor.mockClear();
    resolveWorkComparisonSalary.mockClear();
    const data = await getConsumerPathsReport(
      {
        ...ACCOUNT,
        country: 'usa',
        payCurrency: 'USD',
        salary: 142000,
        location: 'California',
        locationGss: 'US-CA'
      },
      '2134',
      { db: store.db }
    );
    expect(data).toMatchObject({
      country: 'uk',
      currency: 'GBP',
      workAreaName: null,
      userPay: null,
      chosenPath: { endPay: 50000, gainOverUserPct: null }
    });
    expect(data?.chosenPath?.steps.at(-1)).toMatchObject({ typicalPayNational: true });
    expect(typicalPaysFor).not.toHaveBeenCalled();
    expect(resolveWorkComparisonSalary).not.toHaveBeenCalled();
  });

  it('has nothing for a tree that isn’t unlocked, a job with no doc, or a code that isn’t a job', async () => {
    await expect(getConsumerPathsReport(ACCOUNT, '2134', { db: store.db })).resolves.toBeNull();
    seed([[`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])]]);
    getSocSkills.mockResolvedValue(null);
    await expect(getConsumerPathsReport(ACCOUNT, '2134', { db: store.db })).resolves.toBeNull();
    await expect(readPathUnlock(store.db, 'u1', 'nope')).resolves.toBeNull();
    getSocSkills.mockResolvedValue(treeDoc());
    await expect(getConsumerPathsReport(ACCOUNT, '2134', { db: store.db })).resolves.toMatchObject({
      chosenPath: null,
      keptPaths: []
    });
  });

  it('shares only official names and the end job’s national pay', async () => {
    seed([[`${UNLOCKS}/2134`, { ...unlockDoc('2134', 'paid', []), chosenPath: chosen }]]);
    await expect(getPublicPathData('u1', '2134', { db: store.db })).resolves.toEqual({
      country: 'uk',
      start: { title: 'Programmers', groupTitle: 'Programmers' },
      path: {
        steps: [
          { title: 'Job 29', groupTitle: 'Group 29' },
          { title: 'Analyst', groupTitle: 'Analysts' }
        ],
        label: 'possible'
      },
      endNationalPay: 50000
    });
    expect(typicalPaysFor).not.toHaveBeenCalled();
  });

  it('shares no plan, even when the chosen path has one (openspec paths-dive)', async () => {
    const plan = {
      totalTime: '2 years',
      totalTimeNote: 'Private plan note',
      moves: [{ soc: '2133', roughTime: '1 year', actions: [], watchOuts: [] }]
    };
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          chosenPath: chosen,
          keptPaths: [{ ...chosen, keptAt: AT, dived: true, diveId: '2134__J29_2133' }]
        }
      ],
      [`${UNLOCKS}/2134/dives/2134__J29_2133`, { favouriteVersion: 1, versionCount: 1 }],
      [`${UNLOCKS}/2134/dives/2134__J29_2133/versions/1`, { plan }]
    ]);
    const shared = await getPublicPathData('u1', '2134', { db: store.db });
    expect(shared).toEqual({
      country: 'uk',
      start: { title: 'Programmers', groupTitle: 'Programmers' },
      path: {
        steps: [
          { title: 'Job 29', groupTitle: 'Group 29' },
          { title: 'Analyst', groupTitle: 'Analysts' }
        ],
        label: 'possible'
      },
      endNationalPay: 50000
    });
    expect(JSON.stringify(shared)).not.toContain('Private plan note');
  });

  it('shares the start with no path, falls back to the end job’s doc, and has nothing when locked', async () => {
    await expect(getPublicPathData('u1', '2134', { db: store.db })).resolves.toBeNull();
    seed([[`${UNLOCKS}/2134`, unlockDoc('2134', 'paid', [])]]);
    await expect(getPublicPathData('u1', '2134', { db: store.db })).resolves.toMatchObject({
      path: null,
      endNationalPay: null
    });
    seed([
      [
        `${UNLOCKS}/2134`,
        {
          ...unlockDoc('2134', 'paid', []),
          chosenPath: { ...chosen, steps: [{ ...chosen.steps[0], soc: '2136' }] }
        }
      ]
    ]);
    getSocSkills.mockImplementation(async (soc: string) =>
      soc === '2134' ? treeDoc() : doc({ soc, nationalPay: 61000 })
    );
    await expect(getPublicPathData('u1', '2134', { db: store.db })).resolves.toMatchObject({
      endNationalPay: 61000
    });
  });
});
