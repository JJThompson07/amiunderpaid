import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type FakeEvent = { headers: Record<string, string> };
const fakeEvent = (): FakeEvent => ({ headers: {} });
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

let switches: Record<string, unknown> = {};
vi.stubGlobal('useRuntimeConfig', () => ({ public: switches }));
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.headers[name] = value;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal(
  'isError',
  (error: unknown): boolean => typeof (error as { statusCode?: unknown })?.statusCode === 'number'
);

const requireConsumer = vi.fn();
const limitConsumerByIp = vi.fn();
vi.mock('../../../utils/consumer/account', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  limitConsumerByIp,
  requireConsumer
}));
const getLatestExchangeRate = vi.fn();
vi.mock('../../../utils/exchangeRates', () => ({ getLatestExchangeRate }));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: vi.fn() }));

const handler = (
  (await import('../exchange-rate.get')) as { default: (e: H3Event) => Promise<unknown> }
).default;
const httpError = (statusCode: number): Error => Object.assign(new Error('x'), { statusCode });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  switches = { consumerAccountsEnabled: true, usAccountsEnabled: true };
  requireConsumer.mockResolvedValue({ uid: 'u1', emailVerified: true, email: 'a@b.test' });
  getLatestExchangeRate.mockResolvedValue({ usdPerGbp: 1.2775, date: '2026-12-24' });
});

describe('GET /api/account/exchange-rate', () => {
  it.each([
    [{ consumerAccountsEnabled: false, usAccountsEnabled: true }],
    [{ consumerAccountsEnabled: true, usAccountsEnabled: false }]
  ])('answers 404 unless both switches are on (%o), before any other work', async (value) => {
    switches = value;
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(limitConsumerByIp).not.toHaveBeenCalled();
    expect(getLatestExchangeRate).not.toHaveBeenCalled();
  });

  it("returns today's ECB-derived rate, never cached", async () => {
    const event = fakeEvent();
    await expect(handler(asEvent(event))).resolves.toEqual({
      source: 'ECB',
      usdPerGbp: 1.2775,
      date: '2026-12-24'
    });
    expect(limitConsumerByIp).toHaveBeenCalledWith(expect.anything(), 'exchangeRateRead');
    expect(event.headers['Cache-Control']).toBe('private, no-store');
  });

  it('passes a 429 and a 401 through', async () => {
    limitConsumerByIp.mockRejectedValueOnce(httpError(429));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 429 });
    requireConsumer.mockRejectedValueOnce(httpError(401));
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 401 });
    expect(getLatestExchangeRate).not.toHaveBeenCalled();
  });

  it('answers a provider failure with an opaque 503', async () => {
    getLatestExchangeRate.mockRejectedValueOnce(new Error('data-api.ecb.europa.eu ECONNRESET'));
    const error = (await handler(asEvent(fakeEvent())).catch((caught: unknown) => caught)) as {
      statusCode: number;
      statusMessage: string;
    };
    expect(error.statusCode).toBe(503);
    expect(error.statusMessage).not.toMatch(/ecb|ECONNRESET/i);
  });
});
