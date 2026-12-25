import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = { headers: Record<string, string>; query?: Record<string, string> };
const fakeEvent = (): FakeEvent => ({ headers: {} });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let enabled: unknown = true;
vi.stubGlobal('useRuntimeConfig', () => ({ public: { consumerAccountsEnabled: enabled } }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);
// the real consumer wrapper, so a raw failure is shown to become an opaque 503
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal(
  'isError',
  (error: unknown): boolean => typeof (error as { statusCode?: unknown })?.statusCode === 'number'
);

// --- collaborators: the real switch check and wrapper, everything behind them faked -------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const getConsumerAccount = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer
}));
const getConsumerMoneyAndPlace = vi.fn();
vi.mock('../../../utils/consumer/moneyAndPlace', () => ({ getConsumerMoneyAndPlace }));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const handler = (
  (await import('../money-and-place.get')) as { default: (e: H3Event) => Promise<unknown> }
).default;

const ACCOUNT = { uid: 'u1', salary: 58000, location: 'London', locationGss: 'E12000007' };
const READY = { status: 'ready', salary: 58000 };
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue(ACCOUNT);
  getConsumerMoneyAndPlace.mockResolvedValue(READY);
});

describe('GET /api/account/money-and-place', () => {
  it('answers 404 with the switch off, before any limit, auth or store work', async () => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
    expect(getConsumerAccount).not.toHaveBeenCalled();
  });

  it("returns the reading for the caller's own stored account, never cached", async () => {
    const event = fakeEvent();
    await expect(handler(asEvent(event))).resolves.toEqual(READY);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'moneyAndPlaceRead');
    expect(getConsumerAccount).toHaveBeenCalledWith('u1');
    expect(getConsumerMoneyAndPlace).toHaveBeenCalledWith('u1', ACCOUNT);
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('reads nothing from the query string', async () => {
    const event = { headers: {}, query: { salary: '99999', location: 'Scotland' } };
    await handler(asEvent(event));
    expect(getConsumerMoneyAndPlace).toHaveBeenCalledWith('u1', ACCOUNT);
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
    expect(getConsumerMoneyAndPlace).not.toHaveBeenCalled();
  });

  it('answers a data failure with an opaque 503 naming nothing internal', async () => {
    getConsumerMoneyAndPlace.mockRejectedValueOnce(
      new Error('uk_rents read failed for E12000008: DEADLINE_EXCEEDED')
    );
    const error = (await handler(asEvent(fakeEvent())).catch((caught: unknown) => caught)) as {
      statusCode: number;
      statusMessage: string;
    };
    expect(error.statusCode).toBe(503);
    expect(error.statusMessage).not.toMatch(/uk_rents|E12000008|DEADLINE/);
  });
});
