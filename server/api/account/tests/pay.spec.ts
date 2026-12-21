import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = { headers: Record<string, string> };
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

// --- collaborators: the real switch check, everything behind it faked ---------------------------
const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
const getConsumerAccount = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  defineConsumerHandler: <T>(fn: T): T => fn,
  getConsumerAccount,
  limitConsumerByIp,
  requireConsumer
}));
const getConsumerPaySummary = vi.fn();
vi.mock('../../../utils/consumer/pay', () => ({ getConsumerPaySummary }));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const handler = ((await import('../pay.get')) as { default: (e: H3Event) => Promise<unknown> })
  .default;

const ACCOUNT = { uid: 'u1', salary: 58000, socCode: '2134', location: 'Leeds' };
const READY = { status: 'ready', salary: 58000, typicalPay: 62400 };
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });

beforeEach(() => {
  vi.clearAllMocks();
  enabled = true;
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getConsumerAccount.mockResolvedValue(ACCOUNT);
  getConsumerPaySummary.mockResolvedValue(READY);
});

describe('GET /api/account/pay', () => {
  it('answers 404 with the switch off, before any limit, auth or store work', async () => {
    enabled = false;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(requireConsumer).not.toHaveBeenCalled();
    expect(getConsumerAccount).not.toHaveBeenCalled();
  });

  it("returns the pay summary for the caller's own stored account, never cached", async () => {
    const event = fakeEvent();
    await expect(handler(asEvent(event))).resolves.toEqual(READY);
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'payRead');
    expect(getConsumerAccount).toHaveBeenCalledWith('u1');
    expect(getConsumerPaySummary).toHaveBeenCalledWith(event, ACCOUNT);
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
    expect(getConsumerPaySummary).not.toHaveBeenCalled();
  });

  it('passes the opaque 503 for missing official figures through', async () => {
    getConsumerPaySummary.mockRejectedValueOnce(httpError(503));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 503 });
  });
});
