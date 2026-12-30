import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = {
  headers: Record<string, string>;
  body?: unknown;
  query?: Record<string, unknown>;
};
const fakeEvent = (extra: Partial<FakeEvent> = {}): FakeEvent => ({ headers: {}, ...extra });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal(
  'readBody',
  vi.fn(async (e: FakeEvent) => e.body)
);
vi.stubGlobal('getQuery', (e: FakeEvent) => e.query ?? {});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators: the real switch check, everything behind it faked ---------------------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const getConsumerAccount = vi.fn();
const limitConsumerByUser = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  limitConsumerByUser,
  requireConsumer
}));
const getConsumerPaths = vi.fn();
const unlockConsumerPaths = vi.fn();
const saveConsumerChosenPath = vi.fn();
const getConsumerPathPays = vi.fn();
vi.mock('../../../utils/consumer/paths', async (importOriginal) => ({
  parseChosenPathInput: (await importOriginal<Record<string, unknown>>()).parseChosenPathInput,
  getConsumerPathPays,
  getConsumerPaths,
  saveConsumerChosenPath,
  unlockConsumerPaths
}));
const getCurrentCreditsBalance = vi.fn();
vi.mock('../../../utils/consumer/credits', () => ({
  getCurrentCreditsBalance,
  newCreditSpendId: (): string => 'spend-1'
}));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

type Handler = (e: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const handler = await load('../paths.get');
const unlock = await load('../paths/unlock.post');
const chosen = await load('../paths/chosen.post');
const pay = await load('../paths/pay.get');

const ACCOUNT = { uid: 'u1', salary: 58000, socCode: '2134', location: 'Leeds' };
const READY = { status: 'ready', paths: [] };
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue(ACCOUNT);
  getConsumerPaths.mockResolvedValue(READY);
});

describe('GET /api/account/paths', () => {
  it('answers 404 with the switch off, before any limit, auth or store work', async () => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
    expect(getConsumerAccount).not.toHaveBeenCalled();
  });

  it("returns the paths for the caller's own stored account, never cached", async () => {
    const event = fakeEvent();
    await expect(handler(asEvent(event))).resolves.toEqual(READY);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsRead');
    expect(getConsumerAccount).toHaveBeenCalledWith('u1');
    expect(getConsumerPaths).toHaveBeenCalledWith(ACCOUNT);
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('passes a rate-limit 429 through before auth', async () => {
    limitConsumerByIp.mockRejectedValueOnce(httpError(429));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 429 });
    expect(requireConsumer).not.toHaveBeenCalled();
  });

  it('passes an auth failure through', async () => {
    requireConsumer.mockRejectedValueOnce(httpError(401));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 401 });
    expect(getConsumerAccount).not.toHaveBeenCalled();
  });

  it('answers 404 when the caller has no account', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(getConsumerPaths).not.toHaveBeenCalled();
  });

  it('passes the opaque 503 for a failed read through', async () => {
    getConsumerPaths.mockRejectedValueOnce(httpError(503));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 503 });
  });
});

describe('POST /api/account/paths/unlock', () => {
  it('unlocks from the stored account with a spend id made before the transaction', async () => {
    unlockConsumerPaths.mockResolvedValueOnce({
      status: 'ready',
      unlocked: true,
      creditsBalance: 9
    });
    const event = fakeEvent({ body: { cost: 0 } });
    await expect(unlock(asEvent(event))).resolves.toMatchObject({ creditsBalance: 9 });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsUnlock');
    expect(limitConsumerByUser).toHaveBeenCalledWith(expect.anything(), 'u1', 'pathsUnlock');
    expect(getConsumerAccount).toHaveBeenCalledWith('u1', { email: 'a@b.test' });
    expect(getCurrentCreditsBalance).toHaveBeenCalledWith('u1', {
      email: 'a@b.test',
      emailVerified: true
    });
    expect(unlockConsumerPaths).toHaveBeenCalledWith(ACCOUNT, 'spend-1');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('refuses an unverified email before the user limit or any spend', async () => {
    requireConsumer.mockResolvedValueOnce({ uid: 'u1', emailVerified: false, email: 'a@b.test' });
    await expect(unlock(asEvent(fakeEvent()))).rejects.toMatchObject({
      statusCode: 403,
      data: { reason: 'email-verification-required' }
    });
    expect(limitConsumerByUser).not.toHaveBeenCalled();
    expect(unlockConsumerPaths).not.toHaveBeenCalled();
  });

  it('answers 404 with the switch off and with no account', async () => {
    enabled = false;
    await expect(unlock(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    enabled = true;
    getConsumerAccount.mockResolvedValueOnce(null);
    await expect(unlock(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(unlockConsumerPaths).not.toHaveBeenCalled();
  });

  it('passes a 402 for too few credits through', async () => {
    unlockConsumerPaths.mockRejectedValueOnce(httpError(402));
    await expect(unlock(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 402 });
  });
});

describe('POST /api/account/paths/chosen', () => {
  it('saves a route or clears it for the stored account', async () => {
    saveConsumerChosenPath.mockResolvedValue({ chosenPath: null, pays: {} });
    await chosen(asEvent(fakeEvent({ body: { socs: ['2133', '1137'] } })));
    expect(saveConsumerChosenPath).toHaveBeenLastCalledWith(ACCOUNT, { socs: ['2133', '1137'] });
    await chosen(asEvent(fakeEvent({ body: { clear: true } })));
    expect(saveConsumerChosenPath).toHaveBeenLastCalledWith(ACCOUNT, { clear: true });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsChosen');
  });

  it.each([
    undefined,
    {},
    { socs: [] },
    { socs: ['a', 'b', 'c', 'd'] },
    { socs: [1] },
    { socs: ['x'.repeat(17)] },
    { clear: true, socs: ['2133'] },
    { clear: 'yes' }
  ])('answers 400 for body %j', async (body) => {
    await expect(chosen(asEvent(fakeEvent({ body })))).rejects.toMatchObject({ statusCode: 400 });
    expect(saveConsumerChosenPath).not.toHaveBeenCalled();
  });

  it('answers 400 for a body that is not JSON', async () => {
    vi.mocked(readBody).mockRejectedValueOnce(new Error('Unexpected token'));
    await expect(chosen(asEvent(fakeEvent({})))).rejects.toMatchObject({ statusCode: 400 });
    expect(saveConsumerChosenPath).not.toHaveBeenCalled();
  });

  it('answers 404 with no account', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    await expect(chosen(asEvent(fakeEvent({ body: { clear: true } })))).rejects.toMatchObject({
      statusCode: 404
    });
  });
});

describe('GET /api/account/paths/pay', () => {
  it('prices the asked jobs for the stored account', async () => {
    getConsumerPathPays.mockResolvedValueOnce({ pays: {} });
    const event = fakeEvent({ query: { socs: '2133,1137,' } });
    await expect(pay(asEvent(event))).resolves.toEqual({ pays: {} });
    expect(getConsumerPathPays).toHaveBeenCalledWith(ACCOUNT, ['2133', '1137']);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'pathsRead');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it.each([{}, { socs: '' }, { socs: ['a', 'b'] }, { socs: Array(201).fill('a').join(',') }])(
    'answers 400 for query %j',
    async (query) => {
      await expect(pay(asEvent(fakeEvent({ query })))).rejects.toMatchObject({ statusCode: 400 });
      expect(getConsumerPathPays).not.toHaveBeenCalled();
    }
  );

  it('answers 404 with no account', async () => {
    getConsumerAccount.mockResolvedValueOnce(null);
    await expect(pay(asEvent(fakeEvent({ query: { socs: '2133' } })))).rejects.toMatchObject({
      statusCode: 404
    });
  });
});
