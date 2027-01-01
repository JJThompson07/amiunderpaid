import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { APIConnectionTimeoutError, AuthenticationError } from '@anthropic-ai/sdk';
import type { ConfirmedCvProfile } from '../../../../shared/utils/cvConfirm';
import type { PathDiveRequest } from '../../../../shared/utils/pathDive';
import type { DiveClient } from '../pathDive';
import type { PathDiveJobDoc } from '../pathDiveStore';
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

const {
  anonymisedDiveProfile,
  dismissPathDiveJob,
  getPathDive,
  getPathDiveStatus,
  resolvePathDiveRoute,
  runPathDiveJob,
  setPathDiveFavourite,
  startPathDive
} = await import('../pathDive');
const { expireStaleDiveJob, readFavouritePlan } = await import('../pathDiveStore');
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

const request = (overrides: Partial<PathDiveRequest> = {}): PathDiveRequest => {
  const socs = overrides.socs ?? ['2133', '1137'];
  return {
    socCode: null,
    socs,
    segmentLengths: [2],
    plannedMoves: socs.length,
    // up to 3 moves cost 2 credits (paths-dive-length)
    expectedCost: 2,
    rewrite: false,
    extend: false,
    ...overrides
  };
};

const planFor = (socs: string[]): Data => ({
  totalTime: '2 to 4 years',
  totalTimeNote: 'It varies.',
  moves: socs.map((soc) => ({
    soc,
    roughTime: '1 year',
    actions: ['learn', 'practise', 'get_seen'].map((type) => ({
      type,
      summary: `${type} for ${soc}`,
      detail: 'Do it.',
      time: '2 months',
      effort: 'low',
      skillGapsClosed: []
    })),
    watchOuts: [{ title: 'Careful', detail: 'A pay dip.' }]
  }))
});

const message = (text: string, stop = 'end_turn'): object => ({
  stop_reason: stop,
  content: [{ type: 'text', text }],
  usage: { input_tokens: 10, output_tokens: 20 }
});

const clientAnswering = (socs: string[]): { messages: { create: ReturnType<typeof vi.fn> } } => ({
  messages: { create: vi.fn().mockResolvedValue(message(JSON.stringify(planFor(socs)))) }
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

const diveAndRun = async (
  overrides: Partial<PathDiveRequest> = {},
  client = clientAnswering(overrides.socs ?? ['2133', '1137']),
  account: Parameters<typeof startPathDive>[0] = ACCOUNT
): Promise<Awaited<ReturnType<typeof startPathDive>>> => {
  const started = await startPathDive(account, CONSUMER, request(overrides), {
    now: NOW,
    client: asClient(client)
  });
  await started.run();
  return started;
};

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

describe('startPathDive and runPathDiveJob (openspec paths-dive)', () => {
  it('saves the favourite plan’s rough time on its kept path, for the comparison (paths-compare)', async () => {
    seed([[USER, { creditsBalance: 6 }]]);
    await diveAndRun();
    const kept = (): Data => (store.docs.get(`${UNLOCKS}/2134`)?.keptPaths as Data[])[0]!;
    expect(kept()).toMatchObject({ totalTime: '2 to 4 years' });
    // a rewrite isn't the favourite until it's chosen
    const rewritten = { ...planFor(['2133', '1137']), totalTime: '3 to 5 years' };
    await diveAndRun(
      { rewrite: true },
      { messages: { create: vi.fn().mockResolvedValue(message(JSON.stringify(rewritten))) } }
    );
    expect(kept()).toMatchObject({ totalTime: '2 to 4 years' });
    await setPathDiveFavourite('u1', '2134__2133_1137', { favouriteVersion: 2 }, { now: NOW });
    expect(kept()).toMatchObject({ totalTime: '3 to 5 years' });
  });

  it('writes the plan, keeps the path outside the five, and charges the price only once it is ready', async () => {
    const client = clientAnswering(['2133', '1137']);
    const started = await startPathDive(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(client)
    });

    expect(started.job).toMatchObject({
      status: 'writing',
      stage: 'reading_cv',
      diveId: '2134__2133_1137',
      endJobTitle: 'Job 1137',
      dismissed: false
    });
    expect(job()).toMatchObject({
      status: 'writing',
      lockedPrice: 2,
      plannedMoves: 2,
      previousPlannedMoves: null,
      isExtend: false
    });
    // nothing is charged while the plan is being written
    expect(spends()).toEqual([]);

    await started.run();

    expect(job()).toMatchObject({ status: 'ready', stage: null, usesCvProfile: false });
    expect(store.docs.get(`${USER}`)).toMatchObject({ creditsBalance: 1 });
    expect(spends()).toEqual([
      expect.objectContaining({
        toolId: 'define_your_path_dive',
        depth: null,
        amount: -2,
        targetId: '2134__2133_1137',
        targetName: 'Job 1137'
      })
    ]);
    expect(charges).toEqual([expect.objectContaining({ creditsCharged: 2 })]);
    expect(store.docs.get(`${UNLOCKS}/2134/dives/2134__2133_1137`)).toMatchObject({
      versionCount: 1,
      favouriteVersion: 1,
      plannedMoves: 2,
      paidCredits: 2,
      startTitle: 'Programmers',
      segmentLengths: [2]
    });
    expect(store.docs.get(`${UNLOCKS}/2134/dives/2134__2133_1137/versions/1`)).toMatchObject({
      version: 1,
      model: 'claude-opus-5-5',
      creditsSpent: 2,
      plannedMoves: 2,
      extendedFrom: null,
      usedCvProfile: false,
      plan: { moves: [{ soc: '2133' }, { soc: '1137' }] }
    });
    expect(store.docs.get(`${UNLOCKS}/2134`)?.keptPaths).toEqual([
      expect.objectContaining({
        dived: true,
        diveId: '2134__2133_1137',
        plannedMoves: 2,
        totalMoves: 2,
        score: 0.61,
        steps: [expect.objectContaining({ soc: '2133' }), expect.objectContaining({ soc: '1137' })]
      })
    ]);
  });

  it('sends Opus 5.5 the whole route with its official facts, and no salary, place or name', async () => {
    const client = clientAnswering(['2133', '1137']);
    await diveAndRun({}, client);

    expect(callTrackedAi).toHaveBeenCalledWith(
      expect.objectContaining({ toolId: 'define_your_path_dive', depth: 'deeper', country: 'uk' }),
      expect.any(Function),
      expect.anything()
    );
    const params = client.messages.create.mock.calls[0]![0] as {
      model: string;
      max_tokens: number;
      messages: { content: string }[];
      output_config: { format: { type: string } };
    };
    expect(params).toMatchObject({
      model: 'claude-opus-5-5',
      max_tokens: 32_000,
      output_config: { format: { type: 'json_schema' } }
    });
    const payload = JSON.parse(params.messages[0]!.content) as {
      moves: Data[];
      profile: unknown;
    };
    expect(payload.profile).toBeNull();
    expect(payload.moves).toEqual([
      expect.objectContaining({
        soc: '2133',
        payChangePct: 0.25,
        skillGaps: ['Lead people'],
        hardRequirements: []
      }),
      expect.objectContaining({
        soc: '1137',
        payChangePct: -0.1,
        skillGaps: ['Budgets'],
        hardRequirements: [{ kind: 'govuk_licence', name: 'A licence' }]
      })
    ]);
    const sent = params.messages[0]!.content;
    for (const personal of ['46000', 'North West', 'Sam', 'Software developer', 'u1']) {
      expect(sent).not.toContain(personal);
    }
  });

  it('files a plan of an older UK tree as UK, after they have moved to the US', async () => {
    await diveAndRun({}, clientAnswering(['2133', '1137']), { ...ACCOUNT, country: 'usa' });
    expect(store.docs.get(`${UNLOCKS}/2134/dives/2134__2133_1137`)).toMatchObject({
      country: 'uk'
    });
    expect(callTrackedAi).toHaveBeenCalledWith(
      expect.objectContaining({ country: 'uk' }),
      expect.any(Function),
      expect.anything()
    );
  });

  it('keeps a Keep going route whole, with its hop jobs’ requirements', async () => {
    const socs = ['2133', '1137', '1150', '1151'];
    const client = clientAnswering(socs);
    // 4 moves cost 3 credits
    await diveAndRun({ socs, segmentLengths: [2, 2], expectedCost: 3 }, client);

    const kept = (store.docs.get(`${UNLOCKS}/2134`)?.keptPaths as Data[])[0]!;
    expect(kept).toMatchObject({
      dived: true,
      score: 0.45,
      label: 'good',
      weakestOverlap: 0.2,
      segmentLengths: [2, 2],
      requirements: { '1150': [{ k: 'professional_body', n: 'Chartered status' }] }
    });
    const payload = JSON.parse(
      (client.messages.create.mock.calls[0]![0] as { messages: { content: string }[] }).messages[0]!
        .content
    ) as { moves: Data[] };
    expect(payload.moves.map((move) => move.soc)).toEqual(socs);
    expect(payload.moves[2]).toMatchObject({
      hardRequirements: [{ kind: 'professional_body', name: 'Chartered status' }]
    });
  });

  it('upgrades a path already kept free instead of keeping it twice', async () => {
    seed([
      unlocked({
        keptPaths: [
          {
            steps: [step('2133'), step('1137', 0.25)],
            score: 0.61,
            label: 'good',
            weakestOverlap: 0.25,
            keptAt: '2026-12-30T13:00:00.000Z'
          }
        ]
      })
    ]);
    await diveAndRun();

    expect(store.docs.get(`${UNLOCKS}/2134`)?.keptPaths).toEqual([
      expect.objectContaining({
        dived: true,
        diveId: '2134__2133_1137',
        keptAt: '2026-12-30T13:00:00.000Z'
      })
    ]);
  });

  it('writes the unlock doc of a tree that a paid tree makes free', async () => {
    store.docs.delete(`${UNLOCKS}/2134`);
    seed([
      [
        `${UNLOCKS}/9999`,
        {
          socCode: '9999',
          country: 'uk',
          kind: 'paid',
          treeSocs: ['2134'],
          unlockedAt: '2026-12-29T12:00:00.000Z',
          chosenPath: null
        }
      ]
    ]);
    await diveAndRun();

    expect(store.docs.get(`${UNLOCKS}/2134`)).toMatchObject({
      kind: 'free_from_tree',
      fromSocCode: '9999',
      keptPaths: [expect.objectContaining({ dived: true })]
    });
    // its report comes with the unlock, so the paid plan is on their reports list
    expect(store.docs.get(`${USER}/reports/path_2134`)).toMatchObject({
      updatedAt: '2026-12-31T12:00:00.000Z'
    });
  });

  it('leaves a report they deleted deleted, on a tree already unlocked', async () => {
    await diveAndRun();
    expect(store.docs.has(`${USER}/reports/path_2134`)).toBe(false);
  });

  it('touches the tree’s report when it has one', async () => {
    seed([[`${USER}/reports/path_2134`, { updatedAt: '2026-12-30T12:00:00.000Z' }]]);
    await diveAndRun();

    expect(store.docs.get(`${USER}/reports/path_2134`)).toMatchObject({
      updatedAt: '2026-12-31T12:00:00.000Z'
    });
  });

  it('charges the price read at the start, whatever the price is by the time it is ready', async () => {
    const client = clientAnswering(['2133', '1137']);
    const started = await startPathDive(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(client)
    });
    const route = await resolvePathDiveRoute(ACCOUNT, request());
    await runPathDiveJob(
      ACCOUNT,
      route,
      { ...(job() as unknown as PathDiveJobDoc), lockedPrice: 2 },
      { now: NOW, client: asClient(client) }
    );

    expect(started.job.status).toBe('writing');
    expect(spends()).toEqual([expect.objectContaining({ amount: -2 })]);
    expect(store.docs.get(USER)).toMatchObject({ creditsBalance: 1 });
  });

  it('sends their anonymised profile only with their AI profile consent', async () => {
    const profile: ConfirmedCvProfile = {
      summary: 'Sam Taylor, sam@example.com, led teams at Acme Ltd.',
      roles: [
        {
          title: 'Lead developer at Acme Ltd',
          employer: 'Acme Ltd',
          start: '2020-01',
          end: 'present',
          partTime: false,
          responsibilities: ['Ran the Acme Ltd platform'],
          achievements: [],
          socCode: '2134',
          matchedRole: null
        }
      ],
      careerBreaks: [],
      skills: ['TypeScript'],
      education: [
        {
          level: 'Degree',
          title: 'Computing',
          institution: 'Leeds',
          grade: 'First',
          endYear: '2015',
          status: 'completed'
        }
      ] as ConfirmedCvProfile['education'],
      certifications: [],
      projects: [],
      languages: []
    };
    readLatestConfirmedProfile.mockResolvedValue(profile);
    // two plans at 2 credits each
    seed([[USER, { creditsBalance: 4 }]]);

    const without = clientAnswering(['2133', '1137']);
    await diveAndRun({}, without);
    expect(readLatestConfirmedProfile).not.toHaveBeenCalled();

    store.docs.delete(`${UNLOCKS}/2134/dives/2134__2133_1137`);
    store.docs.delete(`${UNLOCKS}/2134/dives/2134__2133_1137/versions/1`);
    const consented = { ...ACCOUNT, aiProfileConsentAt: '2026-12-01T00:00:00.000Z' };
    const withConsent = clientAnswering(['2133', '1137']);
    await diveAndRun({}, withConsent, consented);

    expect(job()).toMatchObject({ status: 'ready', usesCvProfile: true });
    const sent = (
      withConsent.messages.create.mock.calls[0]![0] as { messages: { content: string }[] }
    ).messages[0]!.content;
    expect(JSON.parse(sent).profile).toMatchObject({
      roles: [
        { title: 'Lead developer at Employer 1', responsibilities: ['Ran the Employer 1 platform'] }
      ],
      education: [{ level: 'Degree', title: 'Computing', status: 'completed' }]
    });
    for (const personal of ['Acme', 'Sam', 'sam@example.com', 'Leeds', 'First']) {
      expect(sent).not.toContain(personal);
    }
    expect(store.docs.get(`${UNLOCKS}/2134/dives/2134__2133_1137/versions/1`)).toMatchObject({
      usedCvProfile: true
    });
  });

  it('writes a rewrite as the next version, at the full price of its moves (Josh, 1 Jan 2027)', async () => {
    seed([[USER, { creditsBalance: 4 }]]);
    await diveAndRun();
    await diveAndRun({ rewrite: true });

    expect(store.docs.get(`${UNLOCKS}/2134/dives/2134__2133_1137`)).toMatchObject({
      versionCount: 2,
      favouriteVersion: 1,
      paidCredits: 4
    });
    expect(store.docs.get(`${UNLOCKS}/2134/dives/2134__2133_1137/versions/2`)).toMatchObject({
      creditsSpent: 2
    });
    expect(spends().map((spend) => spend.amount)).toEqual([-2, -2]);
    expect(charges.at(-1)).toEqual(expect.objectContaining({ creditsCharged: 2 }));
    expect(job()).toMatchObject({ status: 'ready', isRewrite: true, lockedPrice: 2 });
    expect(callTrackedAi).toHaveBeenLastCalledWith(
      expect.objectContaining({ moves: 2, lengthBand: '1-5' }),
      expect.any(Function),
      expect.anything()
    );
  });

  it('has no limit on rewrites, but checks the price shown and the balance each time', async () => {
    seed([[USER, { creditsBalance: 6 }]]);
    await diveAndRun();
    await diveAndRun({ rewrite: true });
    await expect(
      startPathDive(ACCOUNT, CONSUMER, request({ rewrite: true, expectedCost: 0 }), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'price-changed', cost: 2 } });
    await diveAndRun({ rewrite: true });
    await expect(
      startPathDive(ACCOUNT, CONSUMER, request({ rewrite: true }), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 402, data: { reason: 'insufficient-credits' } });
    expect(store.docs.get(`${UNLOCKS}/2134/dives/2134__2133_1137`)?.versionCount).toBe(3);
  });

  it('refuses a rewrite of a plan that does not exist, and a second first dive', async () => {
    await expect(
      startPathDive(ACCOUNT, CONSUMER, request({ rewrite: true }), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 404, data: { reason: 'dive-not-found' } });
    await diveAndRun();
    await expect(startPathDive(ACCOUNT, CONSUMER, request(), { now: NOW })).rejects.toMatchObject({
      statusCode: 409,
      data: { reason: 'dive-already-exists' }
    });
  });

  it('refuses a price above the one the page showed, before writing or calling the AI', async () => {
    await expect(
      startPathDive(ACCOUNT, CONSUMER, request({ expectedCost: 0 }), { now: NOW })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'price-changed', cost: 2 } });
    expect(store.docs.has(JOB)).toBe(false);
    expect(callTrackedAi).not.toHaveBeenCalled();
  });

  it('refuses too few credits before starting', async () => {
    seed([[USER, { creditsBalance: 0 }]]);
    await expect(startPathDive(ACCOUNT, CONSUMER, request(), { now: NOW })).rejects.toMatchObject({
      statusCode: 402,
      data: { reason: 'insufficient-credits' }
    });
    expect(store.docs.has(JOB)).toBe(false);
  });

  it('refuses a locked tree', async () => {
    store.docs.delete(`${UNLOCKS}/2134`);
    await expect(startPathDive(ACCOUNT, CONSUMER, request(), { now: NOW })).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: 'paths-locked' }
    });
  });

  it('runs one dive at a time, but a stuck one does not hold the slot', async () => {
    const first = await startPathDive(ACCOUNT, CONSUMER, request(), { now: NOW });
    await expect(
      startPathDive(ACCOUNT, CONSUMER, request({ socs: ['2133'], segmentLengths: [1] }), {
        now: NOW + 1000
      })
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'dive-in-progress' } });

    const later = await startPathDive(
      ACCOUNT,
      CONSUMER,
      request({ socs: ['2133'], segmentLengths: [1] }),
      { now: NOW + 300_000 }
    );
    expect(later.job.jobId).not.toBe(first.job.jobId);
    expect(job()).toMatchObject({ jobId: later.job.jobId, status: 'writing' });
  });

  it.each([
    ['the provider fails', new Error('down'), 'ai-unavailable'],
    ['the call times out', new APIConnectionTimeoutError({ message: 'slow' }), 'ai-timeout'],
    [
      'the key is refused',
      new AuthenticationError(401, undefined, 'bad key', new Headers()),
      'ai-misconfigured'
    ]
  ])('fails uncharged when %s', async (_, error, reason) => {
    const client = { messages: { create: vi.fn().mockRejectedValue(error) } };
    await diveAndRun({}, client);

    expect(job()).toMatchObject({ status: 'failed', errorReason: reason, stage: null });
    expect(spends()).toEqual([]);
    expect(store.docs.get(USER)).toMatchObject({ creditsBalance: 3 });
    expect(store.docs.has(`${UNLOCKS}/2134/dives/2134__2133_1137`)).toBe(false);
  });

  it.each([
    ['answers with something that is not JSON', message('not json')],
    ['stops before the end', message(JSON.stringify(planFor(['2133', '1137'])), 'max_tokens')],
    ['leaves a move out', message(JSON.stringify(planFor(['2133'])))],
    ['sends no text', { stop_reason: 'end_turn', content: [], usage: {} }]
  ])('fails uncharged when the AI %s', async (_, answer) => {
    const client = { messages: { create: vi.fn().mockResolvedValue(answer) } };
    await diveAndRun({}, client);

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'ai-output-invalid' });
    expect(spends()).toEqual([]);
  });

  it('fails uncharged when the credits ran out while the plan was written', async () => {
    const client = {
      messages: {
        create: vi.fn().mockImplementation(async () => {
          store.docs.set(USER, { creditsBalance: 0 });
          return message(JSON.stringify(planFor(['2133', '1137'])));
        })
      }
    };
    await diveAndRun({}, client);

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'insufficient-credits' });
    expect(spends()).toEqual([]);
  });

  it('charges nothing for a plan that comes back after its job timed out', async () => {
    const client = {
      messages: {
        create: vi.fn().mockImplementation(async () => {
          await expireStaleDiveJob('u1', { now: NOW + 300_000 });
          return message(JSON.stringify(planFor(['2133', '1137'])));
        })
      }
    };
    await diveAndRun({}, client);

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'timed-out' });
    expect(spends()).toEqual([]);
    expect(store.docs.has(`${UNLOCKS}/2134/dives/2134__2133_1137`)).toBe(false);
  });

  it('builds its own client: one long attempt and no retry', async () => {
    anthropicOptions.length = 0;
    sdkCreate.mockResolvedValue(message(JSON.stringify(planFor(['2133', '1137']))));
    const started = await startPathDive(ACCOUNT, CONSUMER, request(), { now: NOW });
    await started.run();

    expect(anthropicOptions).toEqual([{ apiKey: 'test-key', timeout: 240_000, maxRetries: 0 }]);
    expect(job()).toMatchObject({ status: 'ready' });
  });

  it('fails when the API key is missing', async () => {
    runtime.anthropicApiKey = '';
    const started = await startPathDive(ACCOUNT, CONSUMER, request(), { now: NOW });
    await started.run();

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'ai-misconfigured' });
  });

  it('marks an unexpected failure as failed, uncharged', async () => {
    getCountryEssentialSkills.mockRejectedValue(new Error('read failed'));
    await diveAndRun();

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'failed' });
    expect(spends()).toEqual([]);
  });

  it('writes nothing and never calls the AI under e2e', async () => {
    process.env.E2E = 'true';
    const client = clientAnswering(['2133', '1137']);
    const started = await diveAndRun({}, client);

    expect(started.job.status).toBe('writing');
    expect(store.docs.has(JOB)).toBe(false);
    expect(client.messages.create).not.toHaveBeenCalled();
    expect(spends()).toEqual([]);
  });
});

describe('plans by length and extensions (openspec paths-dive-length)', () => {
  // the tree route and two Keep going hops: 7 moves, offered as the first 5 (2 credits) or all 7 (3)
  const SOCS = ['2133', '1137', '1150', '1151', '1160', '1161', '1162'];
  const DIVE = `${UNLOCKS}/2134/dives/2134__${SOCS.join('_')}`;
  const route = (overrides: Partial<PathDiveRequest> = {}): Partial<PathDiveRequest> => ({
    socs: SOCS,
    segmentLengths: [2, 2, 3],
    ...overrides
  });
  /** 1151's own doc: its free path is the second hop. */
  const secondHopDoc = (): SocSkillsDoc => ({
    ...hopDoc(),
    soc: '1151',
    title: 'Job 1151',
    paths: {
      moreRoutes: 0,
      moreEndJobs: 0,
      tree: { j: {}, r: [] },
      free: [
        {
          steps: [step('1160', 0.4), step('1161', 0.3), step('1162', 0.2)],
          score: 0.4,
          label: 'good',
          weakestOverlap: 0.2,
          nationalGainPct: 0.2
        }
      ]
    }
  });
  const sent = (client: ReturnType<typeof clientAnswering>): Record<string, Data[]> =>
    JSON.parse(
      (client.messages.create.mock.calls[0]![0] as { messages: { content: string }[] }).messages[0]!
        .content
    ) as Record<string, Data[]>;
  const systemOf = (client: ReturnType<typeof clientAnswering>): string =>
    (client.messages.create.mock.calls[0]![0] as { system: { text: string }[] }).system[0]!.text;
  const planFirstFive = (): Promise<unknown> =>
    diveAndRun(route({ plannedMoves: 5, expectedCost: 2 }), clientAnswering(SOCS.slice(0, 5)));
  const extendToSeven = (
    client = clientAnswering(SOCS.slice(5)),
    overrides: Partial<PathDiveRequest> = {}
  ): Promise<unknown> =>
    diveAndRun(route({ plannedMoves: 7, extend: true, expectedCost: 1, ...overrides }), client);

  beforeEach(() => {
    seed([[USER, { creditsBalance: 10 }]]);
    getSocSkills.mockImplementation(async (soc: string) =>
      soc === '2134' ? ownDoc() : soc === '1137' ? hopDoc() : soc === '1151' ? secondHopDoc() : null
    );
  });

  it('plans only the moves chosen, charging their price, and keeps the whole route', async () => {
    const client = clientAnswering(SOCS.slice(0, 5));
    await diveAndRun(route({ plannedMoves: 5, expectedCost: 2 }), client);

    const payload = sent(client);
    expect(payload.moves!.map((move) => move.soc)).toEqual(SOCS.slice(0, 5));
    expect(payload.laterMoves).toEqual([
      { soc: '1161', title: 'Job 1161' },
      { soc: '1162', title: 'Job 1162' }
    ]);
    expect(payload.existingMoves).toBeUndefined();
    expect(systemOf(client)).not.toContain('Extending a plan');
    expect(callTrackedAi).toHaveBeenCalledWith(
      expect.objectContaining({ moves: 5, lengthBand: '1-5' }),
      expect.any(Function),
      expect.anything()
    );
    expect(job()).toMatchObject({ status: 'ready', plannedMoves: 5, lockedPrice: 2 });
    expect(store.docs.get(DIVE)).toMatchObject({ plannedMoves: 5, paidCredits: 2 });
    expect(store.docs.get(`${DIVE}/versions/1`)).toMatchObject({ plannedMoves: 5 });
    expect((store.docs.get(`${UNLOCKS}/2134`)?.keptPaths as Data[])[0]).toMatchObject({
      dived: true,
      plannedMoves: 5,
      totalMoves: 7
    });
    expect(spends()).toEqual([expect.objectContaining({ amount: -2 })]);
  });

  it('charges the whole route its own price', async () => {
    await diveAndRun(route({ expectedCost: 3 }), clientAnswering(SOCS));
    expect(spends()).toEqual([expect.objectContaining({ amount: -3 })]);
    expect(callTrackedAi).toHaveBeenCalledWith(
      expect.objectContaining({ moves: 7, lengthBand: '6-10' }),
      expect.any(Function),
      expect.anything()
    );
  });

  it('extends a plan for the gap: the new moves only, built on the ones they have', async () => {
    await planFirstFive();
    vi.clearAllMocks();
    const client = clientAnswering(SOCS.slice(5));
    const started = (await extendToSeven(client)) as { job: Data };

    expect(started.job).toMatchObject({
      isExtend: true,
      plannedMoves: 7,
      previousPlannedMoves: 5,
      movesToWrite: 2
    });
    const payload = sent(client);
    expect(payload.moves!.map((move) => move.soc)).toEqual(['1161', '1162']);
    expect(payload.existingMoves!.map((move) => move.soc)).toEqual(SOCS.slice(0, 5));
    expect(payload.existingMoves![0]).toMatchObject({
      title: 'Job 2133',
      roughTime: '1 year',
      actions: [{ type: 'learn', summary: 'learn for 2133', time: '2 months' }, {}, {}]
    });
    expect(payload.laterMoves).toEqual([]);
    expect(systemOf(client)).toContain('Extending a plan');
    expect(callTrackedAi).toHaveBeenCalledWith(
      expect.objectContaining({ moves: 2, lengthBand: 'extend' }),
      expect.any(Function),
      expect.anything()
    );
    // 3 credits for 7 moves less the 2 paid for 5
    expect(spends().map((spend) => spend.amount)).toEqual([-2, -1]);
    expect(store.docs.get(DIVE)).toMatchObject({
      versionCount: 2,
      favouriteVersion: 2,
      plannedMoves: 7,
      paidCredits: 3
    });
    const extended = store.docs.get(`${DIVE}/versions/2`)!;
    expect(extended).toMatchObject({ plannedMoves: 7, extendedFrom: 5, creditsSpent: 1 });
    expect((extended.plan as { moves: Data[] }).moves.map((move) => move.soc)).toEqual(SOCS);
    expect((store.docs.get(`${UNLOCKS}/2134`)?.keptPaths as Data[])[0]).toMatchObject({
      plannedMoves: 7,
      totalMoves: 7
    });
  });

  it('rewrites an extended plan whole, at the price of its new length', async () => {
    await planFirstFive();
    await extendToSeven();
    const client = clientAnswering(SOCS);
    await diveAndRun(route({ rewrite: true, expectedCost: 3 }), client);

    expect(sent(client).moves!.map((move) => move.soc)).toEqual(SOCS);
    expect(spends().map((spend) => spend.amount)).toEqual([-2, -1, -3]);
    expect(callTrackedAi).toHaveBeenLastCalledWith(
      expect.objectContaining({ moves: 7, lengthBand: '6-10' }),
      expect.any(Function),
      expect.anything()
    );
    expect(store.docs.get(DIVE)).toMatchObject({
      versionCount: 3,
      favouriteVersion: 2,
      paidCredits: 6
    });
    const detail = await getPathDive('u1', `2134__${SOCS.join('_')}`);
    expect(detail).toMatchObject({ plannedMoves: 7 });
    expect(detail).not.toHaveProperty('rewritesLeft');
    expect(detail.versions.map((version) => [version.plannedMoves, version.extendedFrom])).toEqual([
      [5, null],
      [7, 5],
      [7, null]
    ]);
  });

  it('fails a rewrite uncharged when the plan grew while it was written', async () => {
    await planFirstFive();
    const started = await startPathDive(
      ACCOUNT,
      CONSUMER,
      request(route({ rewrite: true, expectedCost: 2 })),
      { now: NOW, client: asClient(clientAnswering(SOCS.slice(0, 5))) }
    );
    seed([[DIVE, { ...store.docs.get(DIVE)!, plannedMoves: 7 }]]);
    await started.run();

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'dive-changed' });
    expect(spends()).toHaveLength(1);
  });

  it('keeps an older, shorter version to read but never as the favourite', async () => {
    await planFirstFive();
    await extendToSeven();
    const id = `2134__${SOCS.join('_')}`;
    await expect(
      setPathDiveFavourite('u1', id, { favouriteVersion: 1 }, { now: NOW })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      setPathDiveFavourite('u1', id, { favouriteVersion: 2 }, { now: NOW })
    ).resolves.toMatchObject({ favouriteVersion: 2 });
  });

  it('refuses an extension priced above the one shown, before writing or calling the AI', async () => {
    await planFirstFive();
    vi.clearAllMocks();
    store.docs.delete(JOB);
    await expect(
      startPathDive(
        ACCOUNT,
        CONSUMER,
        request(route({ plannedMoves: 7, extend: true, expectedCost: 0 })),
        { now: NOW }
      )
    ).rejects.toMatchObject({ statusCode: 409, data: { reason: 'price-changed', cost: 1 } });
    expect(store.docs.has(JOB)).toBe(false);
    expect(callTrackedAi).not.toHaveBeenCalled();
  });

  it.each([
    ['no plan yet', false, route({ plannedMoves: 7, extend: true }), 404, 'dive-not-found'],
    [
      'no longer than the plan',
      true,
      route({ plannedMoves: 5, extend: true }),
      400,
      'invalid-extension'
    ]
  ])('refuses an extension with %s', async (_, planned, body, statusCode, reason) => {
    if (planned) {
      await planFirstFive();
    }
    await expect(
      startPathDive(ACCOUNT, CONSUMER, request({ expectedCost: 5, ...body }), { now: NOW })
    ).rejects.toMatchObject({ statusCode, data: { reason } });
  });

  it('refuses an extension of the same jobs split another way', async () => {
    await planFirstFive();
    // the same jobs reached by another split: a different route, the same id
    seed([[DIVE, { ...store.docs.get(DIVE)!, segmentLengths: [2, 3, 2] }]]);
    await expect(
      startPathDive(
        ACCOUNT,
        CONSUMER,
        request(route({ plannedMoves: 7, extend: true, expectedCost: 5 })),
        { now: NOW }
      )
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-extension' } });
  });

  it('charges nothing and keeps the plan as it was when an extension fails', async () => {
    await planFirstFive();
    const client = { messages: { create: vi.fn().mockResolvedValue(message('not json')) } };
    await extendToSeven(client as unknown as ReturnType<typeof clientAnswering>);

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'ai-output-invalid' });
    expect(spends()).toHaveLength(1);
    expect(store.docs.get(DIVE)).toMatchObject({ versionCount: 1, plannedMoves: 5 });
  });

  it('fails an extension whose plan changed under it, charging nothing', async () => {
    await planFirstFive();
    // the favourite no longer covers the 5 moves the extension started from
    seed([[`${DIVE}/versions/1`, { ...store.docs.get(`${DIVE}/versions/1`)!, plannedMoves: 4 }]]);
    const client = clientAnswering(SOCS.slice(5));
    await extendToSeven(client);

    expect(job()).toMatchObject({ status: 'failed', errorReason: 'dive-changed' });
    expect(client.messages.create).not.toHaveBeenCalled();
    expect(spends()).toHaveLength(1);
  });

  it('treats a plan from before length pricing as covering its whole route', async () => {
    seed([
      [
        DIVE,
        {
          id: `2134__${SOCS.join('_')}`,
          socCode: '2134',
          socs: SOCS,
          segmentLengths: [2, 2, 3],
          steps: [],
          startTitle: 'Programmers',
          versionCount: 2,
          favouriteVersion: 1,
          createdAt: 'x',
          updatedAt: 'x'
        }
      ],
      [
        `${DIVE}/versions/1`,
        { version: 1, usedCvProfile: false, plan: planFor(SOCS), createdAt: 'x' }
      ],
      [
        `${DIVE}/versions/2`,
        { version: 2, usedCvProfile: false, plan: planFor(SOCS), createdAt: 'x' }
      ]
    ]);
    const detail = await getPathDive('u1', `2134__${SOCS.join('_')}`);
    expect(detail).toMatchObject({ plannedMoves: 7 });
    expect(detail.versions.map((version) => version.plannedMoves)).toEqual([7, 7]);
    // whole already: nothing to extend
    await expect(
      startPathDive(ACCOUNT, CONSUMER, request(route({ plannedMoves: 7, extend: true })), {
        now: NOW
      })
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-extension' } });
  });
});

describe('resolvePathDiveRoute', () => {
  it.each([
    ['a tree route that is not stored', { socs: ['1137'], segmentLengths: [1] }],
    [
      'a hop that is not one of the end job’s free paths',
      { socs: ['2133', '1137', '1151'], segmentLengths: [2, 1] }
    ],
    ['a hop from a job with no doc', { socs: ['2133', '9998'], segmentLengths: [1, 1] }],
    ['a tree job from another country', { socCode: '15-1252' }],
    ['a tree job with no doc', { socCode: '9999' }]
  ])('refuses %s with a 400', async (_, overrides) => {
    await expect(resolvePathDiveRoute(ACCOUNT, request(overrides))).rejects.toMatchObject({
      statusCode: 400
    });
  });

  it('refuses a route back to the job it starts from, even one that is stored', async () => {
    const back = hopDoc();
    back.paths!.free[0]!.steps = [step('2134', 0.4)];
    getSocSkills.mockImplementation(async (soc: string) =>
      soc === '2134' ? ownDoc() : soc === '1137' ? back : null
    );
    await expect(
      resolvePathDiveRoute(
        ACCOUNT,
        request({ socs: ['2133', '1137', '2134'], segmentLengths: [2, 1] })
      )
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('refuses an account with no job group', async () => {
    await expect(
      resolvePathDiveRoute({ ...ACCOUNT, socCode: null }, request())
    ).rejects.toMatchObject({ statusCode: 400 });
  });
});

describe('the dive job doc', () => {
  it('fails a job stuck past the limit wherever it is read, and leaves a fresh one', async () => {
    await startPathDive(ACCOUNT, CONSUMER, request(), { now: NOW });

    await expect(getPathDiveStatus('u1', { now: NOW + 1000 })).resolves.toMatchObject({
      job: { status: 'writing' }
    });
    await expect(getPathDiveStatus('u1', { now: NOW + 300_000 })).resolves.toMatchObject({
      job: { status: 'failed', errorReason: 'timed-out' }
    });
    expect(job()).toMatchObject({ status: 'failed', errorReason: 'timed-out' });
    expect(spends()).toEqual([]);
  });

  it('answers null before any dive', async () => {
    await expect(getPathDiveStatus('u1', { now: NOW })).resolves.toEqual({ job: null });
    await expect(dismissPathDiveJob('u1', { now: NOW })).resolves.toEqual({ job: null });
  });

  it('dismisses a finished job, but not one still writing', async () => {
    const started = await startPathDive(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(clientAnswering(['2133', '1137']))
    });
    await expect(dismissPathDiveJob('u1', { now: NOW })).resolves.toMatchObject({
      job: { status: 'writing', dismissed: false }
    });
    await started.run();
    await expect(dismissPathDiveJob('u1', { now: NOW })).resolves.toMatchObject({
      job: { status: 'ready', dismissed: true }
    });
    expect(job().dismissedAt).toBe('2026-12-31T12:00:00.000Z');
    // a second close changes nothing
    await expect(dismissPathDiveJob('u1', { now: NOW + 5000 })).resolves.toMatchObject({
      job: { dismissed: true }
    });
    expect(job().dismissedAt).toBe('2026-12-31T12:00:00.000Z');
  });

  it('leaves a dive started meanwhile, in another tab, still showing its toast', async () => {
    const started = await startPathDive(ACCOUNT, CONSUMER, request(), {
      now: NOW,
      client: asClient(clientAnswering(['2133', '1137']))
    });
    await started.run();
    // between the dismiss's read and its write, another tab starts a new dive
    const db = store.db as unknown as { runTransaction: (fn: unknown) => Promise<unknown> };
    const runTransaction = db.runTransaction.bind(db);
    db.runTransaction = async (fn): Promise<unknown> => {
      db.runTransaction = runTransaction;
      store.docs.set(JOB, { ...job(), jobId: 'job-new', status: 'writing', stage: 'reading_cv' });
      return runTransaction(fn);
    };
    await expect(dismissPathDiveJob('u1', { now: NOW })).resolves.toMatchObject({
      job: { jobId: 'job-new', status: 'writing', dismissed: false }
    });
    expect(job().dismissedAt).toBeNull();
  });

  it('reports a stale job as failed under e2e without writing it', async () => {
    seed([
      [
        JOB,
        {
          jobId: 'j1',
          status: 'writing',
          startedAt: '2026-12-31T11:00:00.000Z',
          dismissedAt: null
        }
      ]
    ]);
    process.env.E2E = 'true';
    await expect(expireStaleDiveJob('u1', { now: NOW })).resolves.toMatchObject({
      status: 'failed',
      errorReason: 'timed-out'
    });
    expect(job().status).toBe('writing');
  });
});

describe('reading a plan', () => {
  beforeEach(() => {
    seed([[USER, { creditsBalance: 4 }]]);
  });

  it('reads the dive and every version', async () => {
    await diveAndRun();
    await diveAndRun({ rewrite: true });

    await expect(getPathDive('u1', '2134__2133_1137')).resolves.toMatchObject({
      id: '2134__2133_1137',
      socCode: '2134',
      socs: ['2133', '1137'],
      versionCount: 2,
      favouriteVersion: 1,
      plannedMoves: 2,
      versions: [{ version: 1 }, { version: 2 }]
    });
  });

  it.each([
    ['an id that is not one', 'nope'],
    ['no such plan', '2134__2133']
  ])('answers 404 for %s', async (_, id) => {
    await expect(getPathDive('u1', id)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('sets the favourite version, and refuses one that does not exist', async () => {
    await diveAndRun();
    await diveAndRun({ rewrite: true });

    await expect(
      setPathDiveFavourite('u1', '2134__2133_1137', { favouriteVersion: 2 }, { now: NOW })
    ).resolves.toMatchObject({ favouriteVersion: 2 });
    await expect(
      setPathDiveFavourite('u1', '2134__2133_1137', { favouriteVersion: 3 }, { now: NOW })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      setPathDiveFavourite('u1', '2134__2133_1137', null, { now: NOW })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      setPathDiveFavourite('u1', '2134__9999', { favouriteVersion: 1 }, { now: NOW })
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it('reads a dived path’s favourite plan for its report', async () => {
    await diveAndRun();
    await expect(
      readFavouritePlan(store.db, 'u1', '2134', '2134__2133_1137')
    ).resolves.toMatchObject({
      diveId: '2134__2133_1137',
      favouriteVersion: 1,
      versionCount: 1,
      plannedMoves: 2,
      totalMoves: 2
    });
    await expect(readFavouritePlan(store.db, 'u1', '2134', '2134__9999')).resolves.toBeNull();
    store.docs.delete(`${UNLOCKS}/2134/dives/2134__2133_1137/versions/1`);
    await expect(readFavouritePlan(store.db, 'u1', '2134', '2134__2133_1137')).resolves.toBeNull();
  });
});

describe('anonymisedDiveProfile', () => {
  it('keeps projects without their links, and a missing summary as null', () => {
    const profile = {
      summary: null,
      roles: [],
      careerBreaks: [],
      skills: [],
      education: [],
      certifications: [{ name: 'PRINCE2', status: 'held' }],
      projects: [
        {
          kind: 'project',
          title: 'Site for Sam Taylor',
          description: 'See https://example.com',
          start: null,
          end: null,
          hasLink: true
        },
        {
          kind: 'volunteering',
          title: 'Food bank',
          description: null,
          start: null,
          end: null,
          hasLink: false
        }
      ],
      languages: []
    } as unknown as ConfirmedCvProfile;

    const sent = anonymisedDiveProfile(profile, 'Sam Taylor');
    expect(sent.summary).toBeNull();
    expect(sent.certifications).toEqual([{ name: 'PRINCE2', status: 'held' }]);
    expect(JSON.stringify(sent)).not.toContain('Sam');
    expect(JSON.stringify(sent)).not.toContain('example.com');
    expect((sent.projects as Data[])[1]).toEqual({
      kind: 'volunteering',
      title: 'Food bank',
      description: null
    });
  });
});
