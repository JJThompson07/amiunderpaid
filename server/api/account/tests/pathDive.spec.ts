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
const startPathDive = vi.fn();
const getPathDiveStatus = vi.fn();
const dismissPathDiveJob = vi.fn();
const getPathDive = vi.fn();
const setPathDiveFavourite = vi.fn();
vi.mock('../../../utils/consumer/pathDive', () => ({
  dismissPathDiveJob,
  getPathDive,
  getPathDiveStatus,
  isAnySocCode: (value: unknown): boolean => typeof value === 'string' && /^\d{4}$/.test(value),
  setPathDiveFavourite,
  startPathDive
}));
const waitUntil = vi.fn();
vi.mock('@vercel/functions', () => ({ waitUntil }));

type Handler = (e: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const dive = await load('../paths/dive.post');
const status = await load('../paths/dive/status.get');
const dismiss = await load('../paths/dive/dismiss.post');
const read = await load('../paths/dive/[id].get');
const favourite = await load('../paths/dive/[id].patch');

const ACCOUNT = { uid: 'u1', socCode: '2134', aiProfileConsentAt: null };
const JOB = { jobId: 'j1', status: 'writing' };
const BODY = { socs: ['2133', '1137'], segmentLengths: [2], expectedCost: 1 };
const run = vi.fn(async () => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue(ACCOUNT);
  startPathDive.mockResolvedValue({ job: JOB, run });
});

describe('POST /api/account/paths/dive', () => {
  it('starts the dive, answers 202 with the job, and runs it under waitUntil', async () => {
    const event = fakeEvent({ body: BODY });
    await expect(dive(asEvent(event))).resolves.toEqual({ job: JOB });
    expect(event.status).toBe(202);
    expect(event.headers['Cache-Control']).toBe('private, no-store');
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsDive');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'pathsDive');
    expect(getCurrentCreditsBalance).toHaveBeenCalledWith('u1', {
      email: 'a@b.test',
      emailVerified: true
    });
    expect(startPathDive).toHaveBeenCalledWith(
      ACCOUNT,
      { email: 'a@b.test', emailVerified: true },
      expect.objectContaining({ socs: ['2133', '1137'], segmentLengths: [2], rewrite: false })
    );
    expect(run).toHaveBeenCalledOnce();
    expect(waitUntil).toHaveBeenCalledOnce();
  });

  it('answers 404 with the switch off, before any limit or auth', async () => {
    enabled = false;
    await expect(dive(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 404
    });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('needs a verified email before the user limit or any credit work', async () => {
    requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: false, email: 'a@b.test' });
    await expect(dive(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: 'email-verification-required' }
    });
    expect(limitConsumerByUser).not.toHaveBeenCalled();
    expect(startPathDive).not.toHaveBeenCalled();
  });

  it.each([
    ['no body', new Error('bad json')],
    ['a body that is not a route', { socs: [] }]
  ])('answers 400 for %s', async (_, body) => {
    await expect(dive(asEvent(fakeEvent({ body })))).rejects.toMatchObject({ statusCode: 400 });
    expect(startPathDive).not.toHaveBeenCalled();
  });

  it('answers 404 without an account', async () => {
    getConsumerAccount.mockResolvedValue(null);
    await expect(dive(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 404
    });
    expect(waitUntil).not.toHaveBeenCalled();
  });

  it('passes on a refusal from the start and runs nothing', async () => {
    startPathDive.mockRejectedValue(Object.assign(new Error('busy'), { statusCode: 409 }));
    await expect(dive(asEvent(fakeEvent({ body: BODY })))).rejects.toMatchObject({
      statusCode: 409
    });
    expect(waitUntil).not.toHaveBeenCalled();
  });
});

describe('the dive job and plan reads', () => {
  it('reads the job for the toast, uncached', async () => {
    getPathDiveStatus.mockResolvedValue({ job: JOB });
    const event = fakeEvent();
    await expect(status(asEvent(event))).resolves.toEqual({ job: JOB });
    expect(getPathDiveStatus).toHaveBeenCalledWith('u1');
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsDiveStatus');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('dismisses the job', async () => {
    dismissPathDiveJob.mockResolvedValue({ job: { ...JOB, dismissed: true } });
    await expect(dismiss(asEvent(fakeEvent()))).resolves.toEqual({
      job: { ...JOB, dismissed: true }
    });
    expect(dismissPathDiveJob).toHaveBeenCalledWith('u1');
  });

  it('reads one of their plans by id', async () => {
    getPathDive.mockResolvedValue({ id: '2134__2133' });
    await expect(read(asEvent(fakeEvent({ params: { id: '2134__2133' } })))).resolves.toEqual({
      id: '2134__2133'
    });
    expect(getPathDive).toHaveBeenCalledWith('u1', '2134__2133');
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsDiveRead');
  });

  it('sets the favourite version, and passes a bad body on to be refused', async () => {
    setPathDiveFavourite.mockResolvedValue({ favouriteVersion: 2 });
    await expect(
      favourite(asEvent(fakeEvent({ params: { id: '2134__2133' }, body: { favouriteVersion: 2 } })))
    ).resolves.toEqual({ favouriteVersion: 2 });
    expect(setPathDiveFavourite).toHaveBeenCalledWith('u1', '2134__2133', {
      favouriteVersion: 2
    });
    await favourite(asEvent(fakeEvent({ params: { id: '2134__2133' }, body: new Error('x') })));
    expect(setPathDiveFavourite).toHaveBeenLastCalledWith('u1', '2134__2133', null);
  });

  it.each([
    ['status', status],
    ['dismiss', dismiss],
    ['read', read],
    ['favourite', favourite]
  ])('answers 404 on %s with the switch off', async (_, handler) => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(requireConsumer).not.toHaveBeenCalled();
  });
});
