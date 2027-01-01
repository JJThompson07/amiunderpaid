import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { APIConnectionTimeoutError, AuthenticationError } from '@anthropic-ai/sdk';
import type { ConfirmedCvProfile } from '../../../../shared/utils/cvConfirm';
import type { PathCompareRequest } from '../../../../shared/utils/pathCompare';
import type { DiveClient } from '../pathDive';
import type { SocCareerPathsSummary, SocSkillsDoc } from '../../../../shared/utils/skills';
import { fakeDb } from '../../../../shared/utils/tests/fixtures/fakeFirestore';
import type { Data } from '../../../../shared/utils/tests/fixtures/fakeFirestore';

// the dive's docs live in an in-memory Firestore; the jobs' docs, the CV and the AI are stubbed
let store = fakeDb();
vi.mock('../../firebase', () => ({ useAdminFirestore: (): Firestore => store.db }));
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);
const runtime = {
  anthropicApiKey: 'test-key',
  public: { consumerAccountsEnabled: true, usAccountsEnabled: true }
};
vi.stubGlobal('useRuntimeConfig', () => runtime);

const getSocSkills = vi.fn();
const getCountryEssentialSkills = vi.fn();
vi.mock('../../skills', () => ({ getCountryEssentialSkills, getSocSkills }));
const readLatestCvMatchedSkills = vi.fn();
const readLatestConfirmedProfile = vi.fn();
vi.mock('../../cv/versions', () => ({ readLatestConfirmedProfile, readLatestCvMatchedSkills }));
vi.mock('../moneyAndPlace', () => ({ typicalPaysFor: vi.fn() }));
vi.mock('../pay', () => ({ resolveWorkComparisonSalary: vi.fn() }));

// the dive's own client: the real SDK's errors, with the constructor watched
const anthropicOptions: unknown[] = [];
const sdkCreate = vi.fn();
vi.mock('@anthropic-ai/sdk', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class Anthropic {
    messages = { create: sdkCreate };
    constructor(options: unknown) {
      anthropicOptions.push(options);
    }
  }
  return { ...actual, default: Anthropic };
});

// the tracked call itself is tested in aiUsage.spec.ts: here it calls the client and `finish`
const charges: unknown[] = [];
const callTrackedAi = vi.fn(
  async (
    call: {
      client: { messages: { create: (params: unknown) => Promise<unknown> } };
      params: unknown;
      mapProviderError: (error: unknown) => Error;
    },
    finish: (message: unknown) => Promise<{ value: unknown; charge: unknown }>
  ) => {
    let message: unknown;
    try {
      message = await call.client.messages.create(call.params);
    } catch (error) {
      throw call.mapProviderError(error);
    }
    const { value, charge } = await finish(message);
    charges.push(charge);
    return value;
  }
);
const NO_CHARGE = { creditsCharged: 0, freeCredits: 0, paidCredits: 0, incomeMinor: 0 };
vi.mock('../../aiUsage', () => ({
  NO_CHARGE,
  callTrackedAi,
  recordActionUsage: vi.fn()
}));

const { getPathCompare, runPathCompareJob, setPathCompareFavourite, startPathCompare } =
  await import('../pathCompare');
const { startPathDive } = await import('../pathDive');
const { clearToolCreditPricesCache } = await import('../creditPrices');

const USER = 'consumer_accounts/u1';
const UNLOCKS = `${USER}/path_unlocks`;
const JOB = `${USER}/path_dive_jobs/current`;
const NOW = Date.parse('2026-12-31T12:00:00.000Z');

const step = (
  soc: string,
  overlap = 0.3
): SocCareerPathsSummary['free'][number]['steps'][number] => ({
  soc,
  title: `Job ${soc}`,
  groupTitle: `Group ${soc}`,
  overlap
});

const ownDoc = (): SocSkillsDoc => ({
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
  nationalPay: 40_000,
  paths: {
    free: [],
    moreRoutes: 0,
    moreEndJobs: 0,
    tree: {
      j: {
        '2133': { t: 'Job 2133', g: 'Group 2133', p: 50_000, m: false, h: false },
        '1137': {
          t: 'Job 1137',
          g: 'Group 1137',
          p: 45_000,
          m: true,
          h: true,
          q: [{ k: 'govuk_licence', n: 'A licence' }]
        }
      },
      r: [
        { s: ['2133', '1137'], o: [0.3, 0.25], sc: 0.61 },
        { s: ['2133'], o: [0.3], sc: 0.5 }
      ]
    }
  },
  importedAt: '2026-12-29T12:00:00.000Z'
});

/** The end job's own doc: its free paths are the Keep going hops from it. */
const hopDoc = (): SocSkillsDoc => ({
  ...ownDoc(),
  soc: '1137',
  title: 'Job 1137',
  paths: {
    free: [
      {
        steps: [step('1150', 0.4), step('1151', 0.2)],
        score: 0.45,
        label: 'good',
        weakestOverlap: 0.2,
        nationalGainPct: 0.3
      }
    ],
    moreRoutes: 0,
    moreEndJobs: 0,
    tree: {
      j: {
        '1150': {
          t: 'Job 1150',
          g: 'Group 1150',
          p: 60_000,
          m: true,
          h: true,
          q: [{ k: 'professional_body', n: 'Chartered status' }]
        },
        '1151': { t: 'Job 1151', g: 'Group 1151', p: 70_000, m: true, h: false }
      },
      r: []
    }
  }
});

const ACCOUNT = {
  uid: 'u1',
  country: 'uk' as const,
  salary: 46_000,
  paidSalary: 46_000,
  payCurrency: 'GBP' as const,
  salaryConversion: null,
  jobTitle: 'Software developer',
  socCode: '2134',
  location: 'North West',
  locationGss: 'E12000002',
  homeLocation: null,
  homeLocationGss: null,
  liveWhereYouWork: true,
  displayName: 'Sam Taylor',
  aiProfileConsentAt: null as string | null
};
const CONSUMER = { email: null, emailVerified: false };

const message = (text: string, stop = 'end_turn'): object => ({
  stop_reason: stop,
  content: [{ type: 'text', text }],
  usage: { input_tokens: 10, output_tokens: 20 }
});

const seed = (entries: [string, Data][]): void => {
  for (const [path, data] of entries) {
    store.docs.set(path, data);
  }
};

const unlocked = (extra: Data = {}): [string, Data] => [
  `${UNLOCKS}/2134`,
  {
    socCode: '2134',
    country: 'uk',
    kind: 'paid',
    spendId: 's0',
    fromSocCode: null,
    treeSocs: ['2133', '1137'],
    unlockedAt: '2026-12-30T12:00:00.000Z',
    chosenPath: null,
    ...extra
  }
];

const job = (): Data => store.docs.get(JOB)!;
/** A fake client as the dive takes one: only `messages.create` is called. */
const asClient = (client: object): DiveClient => client as unknown as DiveClient;
const spends = (): Data[] =>
  [...store.docs.entries()]
    .filter(([path, data]) => path.includes('/credit_ledger/') && data.kind === 'spend')
    .map(([, data]) => data);

beforeEach(() => {
  vi.clearAllMocks();
  charges.length = 0;
  store = fakeDb();
  clearToolCreditPricesCache();
  delete process.env.E2E;
  runtime.anthropicApiKey = 'test-key';
  getSocSkills.mockImplementation(async (soc: string) =>
    soc === '2134' ? ownDoc() : soc === '1137' ? hopDoc() : null
  );
  const skill = (id: string, l: string): { id: string; l: string } => ({ id, l });
  getCountryEssentialSkills.mockResolvedValue({
    '2134': [skill('a', 'Code')],
    '2133': [skill('a', 'Code'), skill('b', 'Lead people')],
    '1137': [skill('b', 'Lead people'), skill('c', 'Budgets')],
    '1150': [skill('c', 'Budgets')]
  });
  readLatestCvMatchedSkills.mockResolvedValue(null);
  readLatestConfirmedProfile.mockResolvedValue(null);
  seed([[USER, { creditsBalance: 3 }], unlocked()]);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  delete process.env.E2E;
});

const COMPARISON = `${UNLOCKS}/2134/comparisons/2134__2133__2133_1137`;
const ID = '2134__2133__2133_1137';

const request = (overrides: Partial<PathCompareRequest> = {}): PathCompareRequest => ({
  socCode: null,
  a: { socs: ['2133', '1137'], segmentLengths: [2] },
  b: { socs: ['2133'], segmentLengths: [1] },
  expectedCost: 1,
  rewrite: false,
  ...overrides
});

const RESULT = {
  betterFit: 'a',
  verdictHeadline: 'Job 1137 suits you better, for now.',
  verdictDetail: 'It builds on what you do now.',
  pathA: { tradeOffs: ['A longer route', 'A licence'], risksAndChecks: ['Few roles', 'Ask'] },
  pathB: { tradeOffs: ['A lower ceiling', 'Less pay'], risksAndChecks: ['Crowded', 'Check'] }
};

const clientAnswering = (
  result: Data = RESULT
): { messages: { create: ReturnType<typeof vi.fn> } } => ({
  messages: { create: vi.fn().mockResolvedValue(message(JSON.stringify(result))) }
});

const compareAndRun = async (
  overrides: Partial<PathCompareRequest> = {},
  client = clientAnswering(),
  account: Parameters<typeof startPathCompare>[0] = ACCOUNT
): Promise<Awaited<ReturnType<typeof startPathCompare>>> => {
  const started = await startPathCompare(account, CONSUMER, request(overrides), {
    now: NOW,
    client: asClient(client)
  });
  await started.run();
  return started;
};

const sentPayload = (client: { messages: { create: ReturnType<typeof vi.fn> } }): Data => {
  const params = client.messages.create.mock.calls[0]![0] as {
    messages: { content: string }[];
  };
  return JSON.parse(params.messages[0]!.content) as Data;
};

describe('startPathCompare and runPathCompareJob (openspec paths-compare)', () => {
  it('writes the summary, keeps both paths outside the five, and charges 1 credit only once it is ready', async () => {
    const client = clientAnswering();
    const started = await startPathCompare(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(client)
    });
    expect(started.job).toMatchObject({
      kind: 'compare',
      status: 'writing',
      diveId: ID,
      compare: { endTitleA: 'Job 1137', endTitleB: 'Job 2133', socsB: ['2133'] }
    });
    expect(job()).toMatchObject({ lockedPrice: 1, kind: 'compare' });
    // nothing is charged or saved while it is written
    expect(spends()).toEqual([]);
    expect(store.docs.has(COMPARISON)).toBe(false);

    await started.run();

    expect(job()).toMatchObject({ status: 'ready', stage: null });
    expect(store.docs.get(COMPARISON)).toMatchObject({
      routeAKey: '2133>1137',
      routeBKey: '2133',
      endTitleA: 'Job 1137',
      endTitleB: 'Job 2133',
      versionCount: 1,
      favouriteVersion: 1,
      paidCredits: 1
    });
    expect(store.docs.get(`${COMPARISON}/versions/1`)).toMatchObject({
      version: 1,
      model: 'claude-sonnet-5-5',
      creditsSpent: 1,
      usedCvProfile: false,
      result: RESULT
    });
    expect(spends()).toEqual([
      expect.objectContaining({
        toolId: 'define_your_path_compare',
        depth: null,
        amount: -1,
        targetId: ID,
        targetName: 'Job 1137 vs Job 2133'
      })
    ]);
    expect(charges).toEqual([expect.objectContaining({ creditsCharged: 1 })]);
    const unlock = store.docs.get(`${UNLOCKS}/2134`)!;
    expect(unlock.keptPaths).toEqual([
      expect.objectContaining({ compared: true, steps: [expect.any(Object), expect.any(Object)] }),
      expect.objectContaining({ compared: true, steps: [expect.objectContaining({ soc: '2133' })] })
    ]);
    expect(unlock.keptComparisons).toEqual([
      expect.objectContaining({ compareId: ID, routeAKey: '2133>1137', routeBKey: '2133' })
    ]);
    // the tracked call: the base model, the flat tool, the schema
    expect(callTrackedAi).toHaveBeenCalledWith(
      expect.objectContaining({ toolId: 'define_your_path_compare', depth: 'base', country: 'uk' }),
      expect.any(Function),
      expect.anything()
    );
    const params = client.messages.create.mock.calls[0]![0] as Data;
    expect(params).toMatchObject({
      model: 'claude-sonnet-5-5',
      output_config: { format: { type: 'json_schema' } }
    });
  });

  it('sends both routes and the skill split, never their salary, place or name', async () => {
    const client = clientAnswering();
    await compareAndRun({}, client);
    const payload = sentPayload(client);
    expect(payload).toMatchObject({
      country: 'uk',
      startJob: { soc: '2134', title: 'Programmers' },
      pathA: { endJob: 'Job 1137', endPayVsStartPct: 0.13 },
      pathB: { endJob: 'Job 2133', endPayVsStartPct: 0.25 },
      skillSplit: { onlyA: ['Budgets'], shared: ['Lead people'], onlyB: [] },
      profile: null
    });
    const text = JSON.stringify(payload);
    for (const secret of ['46000', 'North West', 'Sam', 'Taylor', 'Software developer']) {
      expect(text).not.toContain(secret);
    }
  });

  it('sends their profile only with consent, without their name', async () => {
    readLatestConfirmedProfile.mockResolvedValue({
      summary: 'Sam Taylor builds systems.',
      roles: [],
      skills: ['Python'],
      education: [],
      certifications: [],
      projects: []
    } as unknown as ConfirmedCvProfile);
    readLatestCvMatchedSkills.mockResolvedValue([{ matchedSkillId: 'b' }]);
    const client = clientAnswering();
    await compareAndRun({}, client, { ...ACCOUNT, aiProfileConsentAt: '2026-12-01' });
    const payload = sentPayload(client);
    expect(JSON.stringify(payload.profile)).not.toContain('Sam');
    expect((payload.profile as Data).skills).toEqual(['Python']);
    // measured against their CV now: they show "Lead people" already
    expect(payload.skillSplit).toEqual({ onlyA: ['Budgets'], shared: ['Code'], onlyB: [] });
    expect(store.docs.get(`${COMPARISON}/versions/1`)).toMatchObject({ usedCvProfile: true });
  });

  it('compares a Keep going route, kept whole with its segments', async () => {
    const client = clientAnswering();
    await compareAndRun(
      { a: { socs: ['2133', '1137', '1150', '1151'], segmentLengths: [2, 2] } },
      client
    );
    // its end job is past the tree, in the hop: the pay change still goes (agy run 1)
    expect((sentPayload(client).pathA as Data).endPayVsStartPct).toBe(0.75);
    const kept = store.docs.get(`${UNLOCKS}/2134`)!.keptPaths as Data[];
    expect(kept[0]).toMatchObject({ compared: true, segmentLengths: [2, 2] });
    expect(
      store.docs.get(`${UNLOCKS}/2134/comparisons/2134__2133__2133_1137_1150_1151`)
    ).toMatchObject({ endTitleA: 'Job 1151', segmentLengthsA: [2, 2] });
  });

  it('marks a path already kept free as compared, freeing its slot, and keeps the rest', async () => {
    seed([
      unlocked({
        keptPaths: [
          { steps: [step('2133')], score: 0.5, label: 'good', weakestOverlap: 0.3, keptAt: 'x' }
        ]
      })
    ]);
    await compareAndRun();
    const kept = store.docs.get(`${UNLOCKS}/2134`)!.keptPaths as Data[];
    expect(kept).toHaveLength(2);
    expect(kept[0]).toMatchObject({ keptAt: 'x', compared: true });
  });

  it('refuses a price above the one shown with 409 and the price, and a short balance with 402', async () => {
    await expect(
      startPathCompare(ACCOUNT, CONSUMER, request({ expectedCost: 0 }), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'price-changed', cost: 1 } });
    seed([[USER, { creditsBalance: 0 }]]);
    await expect(
      startPathCompare(ACCOUNT, CONSUMER, request(), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 402, data: { reason: 'insufficient-credits' } });
    expect(store.docs.has(JOB)).toBe(false);
  });

  it('fails uncharged when the credits are gone by the time it is ready', async () => {
    const started = await startPathCompare(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(clientAnswering())
    });
    seed([[USER, { creditsBalance: 0 }]]);
    await started.run();
    expect(job()).toMatchObject({ status: 'failed', errorReason: 'insufficient-credits' });
    expect(store.docs.has(COMPARISON)).toBe(false);
  });

  it('refuses a locked tree, and a route that is not one of theirs', async () => {
    store.docs.delete(`${UNLOCKS}/2134`);
    await expect(
      startPathCompare(ACCOUNT, CONSUMER, request(), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 403, data: { reason: 'paths-locked' } });
    seed([unlocked()]);
    await expect(
      startPathCompare(ACCOUNT, CONSUMER, request({ b: { socs: ['9999'], segmentLengths: [1] } }), {
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('shares the one job slot with a plan being written (Josh: one at a time)', async () => {
    seed([
      [
        JOB,
        { jobId: 'dive', kind: 'dive', status: 'writing', startedAt: new Date(NOW).toISOString() }
      ]
    ]);
    await expect(
      startPathCompare(ACCOUNT, CONSUMER, request(), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'dive-in-progress' } });
    // and a plan can't start while a comparison is being written
    store.docs.delete(JOB);
    await startPathCompare(ACCOUNT, CONSUMER, request(), { now: NOW });
    await expect(
      startPathDive(
        ACCOUNT,
        CONSUMER,
        {
          socCode: null,
          socs: ['2133'],
          segmentLengths: [1],
          plannedMoves: 1,
          expectedCost: 2,
          rewrite: false,
          extend: false
        },
        { now: NOW }
      )
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'dive-in-progress' } });
  });

  it('opens a saved pair instead of buying it again, and needs one to rewrite', async () => {
    await compareAndRun();
    await expect(
      startPathCompare(ACCOUNT, CONSUMER, request({ a: request().b, b: request().a }), {
        now: NOW + 1
      })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'compare-already-exists' } });
    await expect(
      startPathCompare(
        ACCOUNT,
        CONSUMER,
        request({
          rewrite: true,
          b: { socs: ['2133', '1137', '1150', '1151'], segmentLengths: [2, 2] }
        }),
        { now: NOW }
      )
    ).rejects.toMatchObject({ statusCode: 404, data: { reason: 'compare-not-found' } });
  });

  it('writes it again for the full price each time, with no limit, turned to the saved sides', async () => {
    seed([[USER, { creditsBalance: 5 }]]);
    await compareAndRun();
    const swapped = { ...RESULT, betterFit: 'b', pathA: RESULT.pathB, pathB: RESULT.pathA };
    // asked the other way round: B is now the longer route
    await compareAndRun(
      { rewrite: true, a: request().b, b: request().a },
      clientAnswering(swapped)
    );
    await compareAndRun({ rewrite: true }, clientAnswering());
    expect(store.docs.get(COMPARISON)).toMatchObject({ versionCount: 3, paidCredits: 3 });
    // every version reads in the order first asked for
    expect(store.docs.get(`${COMPARISON}/versions/2`)?.result).toEqual(RESULT);
    expect(spends()).toHaveLength(3);
    expect(store.docs.get(`${UNLOCKS}/2134`)!.keptComparisons).toHaveLength(1);
  });

  it.each([
    [
      'an answer that does not fit',
      clientAnswering({ ...RESULT, betterFit: 'c' }),
      'ai-output-invalid'
    ],
    [
      'a cut-off answer',
      { messages: { create: vi.fn().mockResolvedValue(message('{}', 'max_tokens')) } },
      'ai-output-invalid'
    ],
    [
      'a timeout',
      {
        messages: {
          create: vi.fn().mockRejectedValue(new APIConnectionTimeoutError({ message: 'slow' }))
        }
      },
      'ai-timeout'
    ],
    [
      'a bad key',
      {
        messages: {
          create: vi
            .fn()
            .mockRejectedValue(new AuthenticationError(401, undefined, 'bad', new Headers()))
        }
      },
      'ai-misconfigured'
    ],
    [
      'a provider error',
      { messages: { create: vi.fn().mockRejectedValue(new Error('down')) } },
      'ai-unavailable'
    ]
  ])('fails on %s with nothing charged or saved', async (_, client, reason) => {
    await compareAndRun({}, client);
    expect(job()).toMatchObject({ status: 'failed', errorReason: reason });
    expect(spends()).toEqual([]);
    expect(store.docs.has(COMPARISON)).toBe(false);
  });

  it('fails without a key, and never charges a job another replaced', async () => {
    runtime.anthropicApiKey = '';
    const started = await startPathCompare(ACCOUNT, CONSUMER, request(), { now: NOW });
    await started.run();
    expect(job()).toMatchObject({ status: 'failed', errorReason: 'ai-misconfigured' });

    runtime.anthropicApiKey = 'test-key';
    const next = await startPathCompare(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(clientAnswering())
    });
    seed([[JOB, { ...job(), jobId: 'other' }]]);
    await next.run();
    expect(spends()).toEqual([]);
  });

  it('writes nothing and calls no AI under e2e', async () => {
    process.env.E2E = 'true';
    const client = clientAnswering();
    const started = await startPathCompare(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(client)
    });
    expect(started.job.status).toBe('writing');
    await started.run();
    await runPathCompareJob(ACCOUNT, {} as never, {} as never);
    expect(store.docs.has(JOB)).toBe(false);
    expect(client.messages.create).not.toHaveBeenCalled();
  });
});

describe('reading a comparison (openspec paths-compare)', () => {
  it('reads every version, and sets the favourite', async () => {
    seed([[USER, { creditsBalance: 5 }]]);
    await compareAndRun();
    await compareAndRun({ rewrite: true });
    const detail = await getPathCompare('u1', ID);
    expect(detail).toMatchObject({
      id: ID,
      routeAKey: '2133>1137',
      versionCount: 2,
      favouriteVersion: 1
    });
    expect(detail.versions.map((v) => v.version)).toEqual([1, 2]);
    expect(detail.versions[0]).toMatchObject({ usedCvProfile: false, result: RESULT });
    await expect(
      setPathCompareFavourite('u1', ID, { favouriteVersion: 2 }, { now: NOW })
    ).resolves.toMatchObject({ favouriteVersion: 2 });
  });

  it('refuses an id that is not one of theirs, and a version that does not exist', async () => {
    await expect(getPathCompare('u1', 'nope')).rejects.toMatchObject({ statusCode: 404 });
    await expect(getPathCompare('u1', ID)).rejects.toMatchObject({ statusCode: 404 });
    await expect(setPathCompareFavourite('u1', ID, { favouriteVersion: 1 })).rejects.toMatchObject({
      statusCode: 404
    });
    await compareAndRun();
    for (const body of [{ favouriteVersion: 2 }, { favouriteVersion: 0 }, null]) {
      await expect(setPathCompareFavourite('u1', ID, body)).rejects.toMatchObject({
        statusCode: 400
      });
    }
  });

  it('leaves the favourite as it is under e2e', async () => {
    seed([[USER, { creditsBalance: 5 }]]);
    await compareAndRun();
    await compareAndRun({ rewrite: true });
    process.env.E2E = 'true';
    await setPathCompareFavourite('u1', ID, { favouriteVersion: 2 });
    expect(store.docs.get(COMPARISON)).toMatchObject({ favouriteVersion: 1 });
  });
});
