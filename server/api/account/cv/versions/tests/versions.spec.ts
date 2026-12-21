// The career profile version routes (openspec cv-confirm-form, cv-score) with the real switch check
// and request parsing, and the store faked.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { body?: unknown; version?: string };
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
const statuses: number[] = [];
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) =>
  name === 'version' ? e.version : undefined
);
vi.stubGlobal('setResponseStatus', (_e: unknown, status: number) => {
  statuses.push(status);
});
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string; data?: unknown }) =>
    Object.assign(new Error(input.statusMessage), input)
);

const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const limitConsumerByUser = vi.fn();
vi.mock('../../../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer
}));
vi.mock('../../../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));
const listCvVersions = vi.fn();
const saveCvVersion = vi.fn();
const scoreCvVersion = vi.fn();
const answerCvScore = vi.fn();
vi.mock('../../../../../utils/cv/versions', () => ({
  answerCvScore,
  listCvVersions,
  saveCvVersion,
  scoreCvVersion
}));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const list = await load('../index.get');
const save = await load('../index.post');
const score = await load('../[version]/score.post');
const answer = await load('../[version]/score.patch');

const PROFILE = {
  summary: null,
  roles: [
    {
      title: 'Nurse',
      employer: null,
      start: '2019-01',
      end: 'present',
      partTime: false,
      responsibilities: [],
      achievements: [],
      socCode: '2231',
      matchedRole: 'Forged by the page'
    }
  ],
  careerBreaks: [],
  skills: [],
  education: [],
  certifications: [],
  projects: [],
  languages: []
};
const VERSION = { version: 1, source: 'manual' };

beforeEach(() => {
  vi.clearAllMocks();
  statuses.length = 0;
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  limitConsumerByIp.mockResolvedValue(undefined);
  limitConsumerByUser.mockResolvedValue(undefined);
  listCvVersions.mockResolvedValue({ versions: [VERSION], autoScoreDue: false });
  saveCvVersion.mockResolvedValue({ version: VERSION, versions: [VERSION] });
  scoreCvVersion.mockResolvedValue({ version: VERSION, versions: [VERSION] });
  answerCvScore.mockResolvedValue({ version: VERSION, versions: [VERSION] });
});

describe('the switch and sign-in', () => {
  it.each([
    ['GET', list],
    ['POST', save],
    ['POST score', score],
    ['PATCH score', answer]
  ] as const)(
    '%s answers 404 with the switch off before checking anything',
    async (_m, handler) => {
      enabled = false;
      await expect(handler(asEvent({ body: {} }))).rejects.toMatchObject({ statusCode: 404 });
      expect(limitConsumerByIp).not.toHaveBeenCalled();
      expect(requireConsumer).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['GET', list],
    ['POST', save],
    ['POST score', score],
    ['PATCH score', answer]
  ] as const)('%s answers 401 signed out and touches nothing', async (_m, handler) => {
    requireConsumer.mockRejectedValue(Object.assign(new Error('Sign in'), { statusCode: 401 }));
    await expect(handler(asEvent({ body: {}, version: '1' }))).rejects.toMatchObject({
      statusCode: 401
    });
    expect(listCvVersions).not.toHaveBeenCalled();
    expect(saveCvVersion).not.toHaveBeenCalled();
    expect(scoreCvVersion).not.toHaveBeenCalled();
    expect(answerCvScore).not.toHaveBeenCalled();
  });
});

describe('GET /api/account/cv/versions', () => {
  it("lists the user's versions behind the IP limit", async () => {
    await expect(list(asEvent({}))).resolves.toEqual({ versions: [VERSION], autoScoreDue: false });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvVersionList');
    expect(listCvVersions).toHaveBeenCalledWith('u1');
  });
});

describe('POST /api/account/cv/versions', () => {
  it('saves a checked request, dropping any band or matched role the page sent', async () => {
    const result = await save(
      asEvent({
        body: { source: 'manual', profile: PROFILE, experience: { band: 'veteran' } }
      })
    );
    expect(result).toEqual({ version: VERSION, versions: [VERSION] });
    expect(statuses).toEqual([201]);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvVersionSave');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'cvVersionSave');
    const [uid, request] = saveCvVersion.mock.calls[0]!;
    expect(uid).toBe('u1');
    expect(request).toEqual({
      source: 'manual',
      sourceCvId: null,
      profile: { ...PROFILE, roles: [{ ...PROFILE.roles[0], matchedRole: null }] },
      aiConsent: false
    });
  });

  it.each([
    ['an unreadable body', new Error('bad json')],
    ['no body', null],
    ['an invalid profile', { source: 'manual', profile: { roles: 'x' } }]
  ])('answers 400 invalid-cv-profile for %s and saves nothing', async (_label, body) => {
    await expect(save(asEvent({ body }))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'invalid-cv-profile' }
    });
    expect(saveCvVersion).not.toHaveBeenCalled();
  });

  it('stops at the per-user limit before reading the body', async () => {
    limitConsumerByUser.mockRejectedValue(
      Object.assign(new Error('Slow down'), { statusCode: 429 })
    );
    await expect(
      save(asEvent({ body: { source: 'manual', profile: PROFILE } }))
    ).rejects.toMatchObject({
      statusCode: 429
    });
    expect(saveCvVersion).not.toHaveBeenCalled();
  });
});

describe('POST /api/account/cv/versions/[version]/score', () => {
  it('scores the version behind both limits, passing consent on', async () => {
    await expect(score(asEvent({ version: '3', body: { aiConsent: true } }))).resolves.toEqual({
      version: VERSION,
      versions: [VERSION]
    });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvScore');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'cvScore');
    expect(scoreCvVersion).toHaveBeenCalledWith('u1', 3, { aiConsent: true });
  });

  it.each([
    ['no body', null],
    ['an unreadable body', new Error('bad json')],
    ['a body with no consent', {}]
  ])('reads %s as no consent', async (_label, body) => {
    await score(asEvent({ version: '1', body }));
    expect(scoreCvVersion).toHaveBeenCalledWith('u1', 1, { aiConsent: false });
  });

  it('answers 400 for consent that is not true or false', async () => {
    await expect(
      score(asEvent({ version: '1', body: { aiConsent: 'yes' } }))
    ).rejects.toMatchObject({ statusCode: 400, data: { reason: 'invalid-score-answer' } });
    expect(scoreCvVersion).not.toHaveBeenCalled();
  });

  it('answers 409 for a version that is not a number', async () => {
    await expect(score(asEvent({ version: 'abc' }))).rejects.toMatchObject({ statusCode: 409 });
    expect(scoreCvVersion).not.toHaveBeenCalled();
  });

  it('stops at the per-user limit before scoring', async () => {
    limitConsumerByUser.mockRejectedValue(Object.assign(new Error('Slow'), { statusCode: 429 }));
    await expect(score(asEvent({ version: '1' }))).rejects.toMatchObject({ statusCode: 429 });
    expect(scoreCvVersion).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/account/cv/versions/[version]/score', () => {
  it('applies a checked answer behind both limits', async () => {
    await answer(asEvent({ version: '2', body: { action: 'accept_word', word: 'ETL' } }));
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'cvScoreAnswer');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'cvScoreAnswer');
    expect(answerCvScore).toHaveBeenCalledWith('u1', 2, { action: 'accept_word', word: 'etl' });
  });

  it.each([
    ['no body', null],
    ['an unreadable body', new Error('bad json')],
    ['an unknown action', { action: 'delete' }]
  ])('answers 400 for %s', async (_label, body) => {
    await expect(answer(asEvent({ version: '1', body }))).rejects.toMatchObject({
      statusCode: 400,
      data: { reason: 'invalid-score-answer' }
    });
    expect(answerCvScore).not.toHaveBeenCalled();
  });

  it('answers 409 for a version that is not a number', async () => {
    await expect(
      answer(asEvent({ version: '0', body: { action: 'keep_role_order' } }))
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
