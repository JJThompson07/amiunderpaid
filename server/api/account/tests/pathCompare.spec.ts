import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = {
  headers: Record<string, string>;
  status?: number;
  body?: unknown;
  params?: Record<string, string>;
};
const fakeEvent = (extra: Partial<FakeEvent> = {}): FakeEvent => ({ headers: {}, ...extra });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal(
  'readBody',
  vi.fn(async (e: FakeEvent) => {
    if (e.body instanceof Error) {
      throw e.body;
    }
    return e.body;
  })
);
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) => e.params?.[name]);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators: the real switch check and body parser, everything behind them faked ---------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const limitConsumerByUser = vi.fn();
const getConsumerAccount = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer
}));
const getCurrentCreditsBalance = vi.fn();
vi.mock('../../../utils/consumer/credits', () => ({ getCurrentCreditsBalance }));
const startPathCompare = vi.fn();
const getPathCompare = vi.fn();
const setPathCompareFavourite = vi.fn();
vi.mock('../../../utils/consumer/pathCompare', () => ({
  getPathCompare,
  setPathCompareFavourite,
  startPathCompare
}));
const waitUntil = vi.fn();
vi.mock('@vercel/functions', () => ({ waitUntil }));

type Handler = (e: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const compare = await load('../paths/compare.post');
const read = await load('../paths/compare/[id].get');
const favourite = await load('../paths/compare/[id].patch');

const ACCOUNT = { uid: 'u1', socCode: '2134', aiProfileConsentAt: null };
const JOB = { jobId: 'j1', kind: 'compare', status: 'writing' };
const BODY = {
  a: { socs: ['2133', '1137'], segmentLengths: [2] },
  b: { socs: ['2137'], segmentLengths: [1] },
  expectedCost: 1
};
const ID = '2134__2133_1137__2137';
const run = vi.fn(async () => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue(ACCOUNT);
  startPathCompare.mockResolvedValue({ job: JOB, run });
});

describe('POST /api/account/paths/compare (openspec paths-compare)', () => {
  it('starts the comparison, answers 202 with the job, and runs it under waitUntil', async () => {
    const event = fakeEvent({ body: BODY });
    await expect(compare(asEvent(event))).resolves.toEqual({ job: JOB });
    expect(event.status).toBe(202);
    expect(event.headers['Cache-Control']).toBe('private, no-store');
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsCompare');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'pathsCompare');
    expect(getCurrentCreditsBalance).toHaveBeenCalledWith('u1', {
      email: 'a@b.test',
      emailVerified: true
    });
    expect(startPathCompare).toHaveBeenCalledWith(
      ACCOUNT,
      { email: 'a@b.test', emailVerified: true },
      expect.objectContaining({ a: BODY.a, b: BODY.b, rewrite: false, expectedCost: 1 })
    );
    expect(run).toHaveBeenCalledOnce();
    expect(waitUntil).toHaveBeenCalledOnce();
  });

  it('answers 404 with the switch off, before any limit or auth', async () => {
    enabled = false;
    await expect(compare(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 404
    });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('needs a verified email before the user limit or any credit work', async () => {
    requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: false, email: 'a@b.test' });
    await expect(compare(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: 'email-verification-required' }
    });
    expect(limitConsumerByUser).not.toHaveBeenCalled();
    expect(startPathCompare).not.toHaveBeenCalled();
  });

  it.each([
    ['no body', new Error('bad json')],
    ['a path compared with itself', { ...BODY, b: BODY.a }],
    ['a body that is not two routes', { a: { socs: [] } }]
  ])('answers 400 for %s', async (_, body) => {
    await expect(compare(asEvent(fakeEvent({ body })))).rejects.toMatchObject({
      statusCode: 400
    });
    expect(startPathCompare).not.toHaveBeenCalled();
  });

  it('answers 404 without an account', async () => {
    getConsumerAccount.mockResolvedValue(null);
    await expect(compare(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 404
    });
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it('passes on a refusal from the start and runs nothing', async () => {
    startPathCompare.mockRejectedValue(Object.assign(new Error('busy'), { statusCode: 409 }));
    await expect(compare(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 409
    });
    expect(waitUntil).not.toHaveBeenCalled();
  });
});

describe('reading a comparison and choosing its favourite', () => {
  it('reads one of their comparisons by id, uncached', async () => {
    getPathCompare.mockResolvedValue({ id: ID });
    const event = fakeEvent({ params: { id: ID } });
    await expect(read(asEvent(event))).resolves.toEqual({ id: ID });
    expect(getPathCompare).toHaveBeenCalledWith('u1', ID);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsCompareRead');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('sets the favourite version, and passes a bad body on to be refused', async () => {
    setPathCompareFavourite.mockResolvedValue({ favouriteVersion: 2 });
    await expect(
      favourite(asEvent(fakeEvent({ params: { id: ID }, body: { favouriteVersion: 2 } })))
    ).resolves.toEqual({ favouriteVersion: 2 });
    expect(setPathCompareFavourite).toHaveBeenCalledWith('u1', ID, { favouriteVersion: 2 });
    await favourite(asEvent(fakeEvent({ params: { id: ID }, body: new Error('x') })));
    expect(setPathCompareFavourite).toHaveBeenLastCalledWith('u1', ID, null);
  });

  it.each([
    ['read', read],
    ['favourite', favourite]
  ])('answers 404 on %s with the switch off', async (_, handler) => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(requireConsumer).not.toHaveBeenCalled();
  });
});
