import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';
import type * as MeteringModule from '../metering';
import type * as PlansModule from '../plans';

// --- h3 / Nuxt globals over a fake event --------------------------------------------------------
type FakeEvent = {
  headers: Record<string, string>;
  query: Record<string, string>;
  params: Record<string, string>;
  status: number;
  responseHeaders: Record<string, string>;
  waitUntil: (promise: Promise<unknown>) => void;
};
// work the wrapper keeps alive past its response (Nitro's event.waitUntil)
const keptAlive: Promise<unknown>[] = [];
const fakeEvent = (authorization?: string): FakeEvent => ({
  headers: authorization === undefined ? {} : { authorization },
  query: {},
  params: {},
  status: 200,
  responseHeaders: {},
  waitUntil: (promise): void => {
    keptAlive.push(promise);
  }
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal('getRequestHeader', (e: FakeEvent, name: string) => e.headers[name]);
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: string) => {
  e.responseHeaders[name] = value;
});
vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal('getResponseStatus', (e: FakeEvent) => e.status);
vi.stubGlobal('getQuery', (e: FakeEvent) => e.query);
vi.stubGlobal('getRouterParams', (e: FakeEvent) => e.params);
const config: { resendApiKey?: string } = { resendApiKey: 're_test' };
vi.stubGlobal('useRuntimeConfig', () => config);

// --- collaborators ------------------------------------------------------------------------------
const lookupKey = vi.fn();
const markKeyUsed = vi.fn();
vi.mock('../keys', () => ({ lookupKey, markKeyUsed }));

const getAccount = vi.fn();
vi.mock('../plans', async (importOriginal) => ({
  ...(await importOriginal<typeof PlansModule>()),
  getAccount
}));

const checkRateLimit = vi.fn();
vi.mock('../rateLimit', () => ({ checkRateLimit }));

const checkQuota = vi.fn();
const recordBillable = vi.fn();
vi.mock('../metering', async (importOriginal) => ({
  ...(await importOriginal<typeof MeteringModule>()),
  checkQuota,
  recordBillable
}));

const send = vi.fn();
vi.mock('resend', () => ({
  Resend: class {
    emails = { send };
  }
}));

const { clearCeilingAlerts, runAsAccount, withApi } = await import('../auth');

const KEY = `bmr_live_${'A'.repeat(43)}`;
const account = (plan: string): Record<string, unknown> => ({
  uid: 'u1',
  plan,
  activeKeyCount: 1,
  stripeCustomerId: null,
  subscriptionId: null,
  status: null,
  monthlyAllowance: {},
  carriedOverage: {}
});
const okBody = {
  data: { ok: true },
  meta: { requestId: 'r', version: 'v', dataYear: null, sources: [] }
};
const handler = vi.fn();
const api = withApi(handler);

const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  clearCeilingAlerts();
  config.resendApiKey = 're_test';
  lookupKey.mockResolvedValue({ keyId: 'hash1', uid: 'u1', last4: 'AAAA' });
  getAccount.mockResolvedValue(account('free'));
  checkRateLimit.mockResolvedValue({
    allowed: true,
    limit: 2,
    remaining: 1,
    retryAfter: 1,
    degraded: false
  });
  checkQuota.mockResolvedValue({ allowed: true, used: 10, remaining: 490 });
  recordBillable.mockResolvedValue('redis');
  markKeyUsed.mockResolvedValue(undefined);
  handler.mockResolvedValue(okBody);
  send.mockResolvedValue({});
});

describe('withApi: authentication', () => {
  it.each([
    ['no header', undefined],
    ['a non-Bearer scheme', `Basic ${KEY}`],
    ['an empty bearer', 'Bearer '],
    ['two tokens', `Bearer ${KEY} extra`]
  ])('401s %s without looking anything up', async (_case, header) => {
    const event = fakeEvent(header);
    const body = await api(asEvent(event));
    expect(event.status).toBe(401);
    expect(body).toMatchObject({ error: { code: 'invalid_api_key' } });
    expect(lookupKey).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
  });

  it('401s an unknown or revoked key', async () => {
    lookupKey.mockResolvedValue(null);
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'invalid_api_key' } });
    expect(event.status).toBe(401);
    expect(lookupKey).toHaveBeenCalledWith(KEY);
  });

  it('401s a key whose account no longer exists', async () => {
    getAccount.mockResolvedValue(null);
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'invalid_api_key' } });
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it('sets a request id on every response, matching the error body', async () => {
    const event = fakeEvent();
    const body = (await api(asEvent(event))) as { error: { requestId: string } };
    expect(event.responseHeaders['X-Request-Id']).toMatch(/^req_[0-9a-f]{16}$/);
    expect(body.error.requestId).toBe(event.responseHeaders['X-Request-Id']);
  });

  it('503s when the key store fails, without leaking the cause', async () => {
    lookupKey.mockRejectedValue(new Error('firestore https://x?token=secret'));
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({
      error: { code: 'service_unavailable', message: expect.not.stringContaining('firestore') }
    });
    expect(event.status).toBe(503);
    expect(String(error.mock.calls[0]?.[1])).not.toContain('secret');
  });

  it('503s when the account read fails', async () => {
    getAccount.mockRejectedValue(new Error('down'));
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'service_unavailable' } });
  });
});

describe('withApi: limits', () => {
  it('429s over the per-second rate with Retry-After, rate-limited per account (shared by its keys) at the plan rate', async () => {
    getAccount.mockResolvedValue(account('team_50k'));
    checkRateLimit.mockResolvedValue({
      allowed: false,
      limit: 20,
      remaining: 0,
      retryAfter: 1,
      degraded: false
    });
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'rate_limited' } });
    expect(event.status).toBe(429);
    expect(checkRateLimit).toHaveBeenCalledWith('account:u1', 20, 1, expect.any(Object));
    expect(event.responseHeaders).toMatchObject({
      'Retry-After': 1,
      'X-RateLimit-Limit': '20',
      'X-RateLimit-Remaining': '0'
    });
    expect(handler).not.toHaveBeenCalled();
    expect(recordBillable).not.toHaveBeenCalled();
  });

  it('429s a free account over its quota with no quota left', async () => {
    checkQuota.mockResolvedValue({ allowed: false, reason: 'quota', used: 500, remaining: 0 });
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'quota_exceeded' } });
    expect(event.status).toBe(429);
    expect(event.responseHeaders['X-Quota-Remaining']).toBe('0');
    expect(send).not.toHaveBeenCalled();
    expect(recordBillable).not.toHaveBeenCalled();
  });

  it("passes this month's overage billed against an ended plan to the quota check", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 15, 10));
    try {
      getAccount.mockResolvedValue({
        ...account('hobby_5k'),
        carriedOverage: { '2026-11': 9000, '2026-12': 2000 }
      });
      checkQuota.mockResolvedValue({ allowed: true, used: 7000, remaining: null });
      expect(await api(asEvent(fakeEvent(`Bearer ${KEY}`)))).toBe(okBody);
      expect(checkQuota).toHaveBeenCalledWith(
        'u1',
        'hobby_5k',
        expect.objectContaining({ carriedOverage: 2000 })
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes this month's bonus calls to the quota check, and only this month's", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 15, 10));
    try {
      getAccount.mockResolvedValue({
        ...account('free'),
        bonusCalls: { '2026-11': 9000, '2026-12': 1000 }
      });
      checkQuota.mockResolvedValue({ allowed: true, used: 1200, remaining: 300 });
      const event = fakeEvent(`Bearer ${KEY}`);
      expect(await api(asEvent(event))).toBe(okBody);
      expect(checkQuota).toHaveBeenCalledWith(
        'u1',
        'free',
        expect.objectContaining({ bonus: 1000 })
      );
      expect(event.responseHeaders['X-Quota-Remaining']).toBe('299');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['past_due', true],
    ['active', false],
    [null, false]
  ])('passes overdue for a %s subscription: %s', async (status, overdue) => {
    getAccount.mockResolvedValue({ ...account('hobby_5k'), status });
    await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    expect(checkQuota).toHaveBeenCalledWith('u1', 'hobby_5k', expect.objectContaining({ overdue }));
  });

  it('passes no bonus for an account without any', async () => {
    const event = fakeEvent(`Bearer ${KEY}`);
    await api(asEvent(event));
    expect(checkQuota).toHaveBeenCalledWith('u1', 'free', expect.objectContaining({ bonus: 0 }));
  });

  it("passes an overdue account this month's recorded allowance, and gives it the quota header", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.UTC(2026, 11, 15, 10));
    try {
      getAccount.mockResolvedValue({
        ...account('hobby_5k'),
        status: 'past_due',
        monthlyAllowance: { '2026-11': 9000, '2026-12': 2580 }
      });
      checkQuota.mockResolvedValue({ allowed: true, used: 2000, remaining: 580 });
      const event = fakeEvent(`Bearer ${KEY}`);
      expect(await api(asEvent(event))).toBe(okBody);
      expect(checkQuota).toHaveBeenCalledWith(
        'u1',
        'hobby_5k',
        expect.objectContaining({ overdue: true, allowance: 2580 })
      );
      expect(event.responseHeaders['X-Quota-Remaining']).toBe('579');
    } finally {
      vi.useRealTimers();
    }
  });

  it('429s an overdue account at its allowance, with no quota left', async () => {
    getAccount.mockResolvedValue({ ...account('hobby_5k'), status: 'past_due' });
    checkQuota.mockResolvedValue({ allowed: false, reason: 'quota', used: 5000, remaining: 0 });
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'quota_exceeded' } });
    expect(event.responseHeaders['X-Quota-Remaining']).toBe('0');
  });

  it('serves a paid account past its allowance, without a quota header', async () => {
    getAccount.mockResolvedValue(account('hobby_5k'));
    checkQuota.mockResolvedValue({ allowed: true, used: 7000, remaining: null });
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toBe(okBody);
    expect(event.responseHeaders['X-Quota-Remaining']).toBeUndefined();
    expect(recordBillable).toHaveBeenCalledWith('u1', expect.any(Object));
  });

  it('429s a paid account at its safety ceiling and emails support once a month', async () => {
    getAccount.mockResolvedValue(account('hobby_5k'));
    checkQuota.mockResolvedValue({ allowed: false, reason: 'ceiling', used: 100000, remaining: 0 });
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'quota_exceeded' } });
    await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      to: 'support@amiunderpaid.com',
      subject: '⚠️ API safety ceiling reached: u1'
    });
    expect(event.responseHeaders['X-Quota-Remaining']).toBeUndefined();
  });

  it('logs the ceiling instead of emailing when no email key is set', async () => {
    config.resendApiKey = undefined;
    getAccount.mockResolvedValue(account('team_50k'));
    checkQuota.mockResolvedValue({ allowed: false, reason: 'ceiling', used: 1e6, remaining: 0 });
    await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    expect(send).not.toHaveBeenCalled();
    expect(String(error.mock.calls[0]?.[0])).toContain('safety ceiling');
  });

  it('keeps serving the 429 when the alert email fails', async () => {
    send.mockRejectedValue(new Error('resend down'));
    getAccount.mockResolvedValue(account('team_50k'));
    checkQuota.mockResolvedValue({ allowed: false, reason: 'ceiling', used: 1e6, remaining: 0 });
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'quota_exceeded' } });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('alert failed: resend down'));
  });

  it('forgets old alerts once the set is full', async () => {
    checkQuota.mockResolvedValue({ allowed: false, reason: 'ceiling', used: 1e6, remaining: 0 });
    for (let i = 0; i < 1001; i++) {
      getAccount.mockResolvedValueOnce({ ...account('team_50k'), uid: `u${i}` });
      lookupKey.mockResolvedValueOnce({ keyId: `h${i}`, uid: `u${i}`, last4: 'x' });
      await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    }
    expect(send).toHaveBeenCalledTimes(1001);
  });
});

describe('withApi: handler and metering', () => {
  it('runs the handler with the account context and meters a 2xx', async () => {
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toBe(okBody);
    expect(handler).toHaveBeenCalledWith(
      event,
      expect.objectContaining({
        uid: 'u1',
        plan: 'free',
        requestId: event.responseHeaders['X-Request-Id']
      })
    );
    expect(recordBillable).toHaveBeenCalledTimes(1);
    expect(markKeyUsed).toHaveBeenCalledWith('hash1', expect.any(Object));
    // kept alive past the response rather than left to a frozen instance
    expect(keptAlive).toContain(markKeyUsed.mock.results.at(-1)!.value);
    expect(event.responseHeaders).toMatchObject({
      'X-RateLimit-Limit': '2',
      'X-RateLimit-Remaining': '1',
      'X-Quota-Remaining': '489'
    });
  });

  it.each([400, 404, 422, 503])('does not meter a %s', async (status) => {
    handler.mockImplementation(async (event: FakeEvent) => {
      event.status = status;
      return { error: { code: 'invalid_request', message: 'x', requestId: 'r' } };
    });
    await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    expect(recordBillable).not.toHaveBeenCalled();
    expect(markKeyUsed).not.toHaveBeenCalled();
  });

  it('answers a throwing handler with 503 and does not meter it', async () => {
    handler.mockRejectedValue(new Error('engine exploded'));
    const event = fakeEvent(`Bearer ${KEY}`);
    expect(await api(asEvent(event))).toMatchObject({ error: { code: 'service_unavailable' } });
    expect(event.status).toBe(503);
    expect(recordBillable).not.toHaveBeenCalled();
  });

  it('never passes the raw key to the console', async () => {
    handler.mockRejectedValue(new Error('boom'));
    lookupKey.mockResolvedValueOnce(null);
    await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    lookupKey.mockRejectedValueOnce(new Error('x'));
    await api(asEvent(fakeEvent(`Bearer ${KEY}`)));
    for (const spy of [log, warn, error]) {
      for (const call of spy.mock.calls) {
        expect(JSON.stringify(call)).not.toContain(KEY.slice(9));
      }
    }
  });
});

describe('request params', () => {
  it('gives the handler the query and decoded route params', async () => {
    const event = fakeEvent(`Bearer ${KEY}`);
    event.query = { role: 'nurse', location: 'Leeds' };
    event.params = { location: 'CV34 4AB' };
    await api(asEvent(event));
    expect(handler.mock.calls[0]![1].params).toEqual({ role: 'nurse', location: 'CV34 4AB' });
  });
});

describe('runAsAccount', () => {
  it('runs a keyless request (the playground) without touching lastUsedAt', async () => {
    const event = fakeEvent();
    const body = await runAsAccount(
      asEvent(event),
      { requestId: 'req_x', uid: 'u1', bucket: 'playground:u1', params: { q: 'nurse' } },
      handler
    );
    expect(body).toBe(okBody);
    expect(handler.mock.calls[0]![1]).toMatchObject({ params: { q: 'nurse' } });
    expect(checkRateLimit).toHaveBeenCalledWith('playground:u1', 2, 1, expect.any(Object));
    expect(recordBillable).toHaveBeenCalled();
    expect(markKeyUsed).not.toHaveBeenCalled();
  });
});
