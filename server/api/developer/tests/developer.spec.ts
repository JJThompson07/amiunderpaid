import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 globals over a fake event ---------------------------------------------------------------
type FakeEvent = {
  body: unknown;
  params: Record<string, string>;
  status: number;
  headers: Record<string, unknown>;
};
const fakeEvent = (body: unknown = undefined, params: Record<string, string> = {}): FakeEvent => ({
  body,
  params,
  status: 200,
  headers: {}
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) => e.params[name]);
vi.stubGlobal('setResponseStatus', (e: FakeEvent, status: number) => {
  e.status = status;
});
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: unknown) => {
  e.headers[name] = value;
});
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

// --- collaborators ------------------------------------------------------------------------------
const requireDeveloper = vi.fn();
const limitByIp = vi.fn();
vi.mock('../../../utils/api/developer', () => ({
  defineDeveloperHandler: <T>(fn: T): T => fn,
  limitByIp,
  requireDeveloper
}));

const createAccount = vi.fn();
const getAccount = vi.fn();
vi.mock('../../../utils/api/plans', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createAccount,
  getAccount
}));

const listKeys = vi.fn();
const createKey = vi.fn();
const revokeKey = vi.fn();
vi.mock('../../../utils/api/keys', () => ({ createKey, listKeys, revokeKey }));

const readUsage = vi.fn();
vi.mock('../../../utils/api/metering', () => ({ readUsage }));

const runAsAccount = vi.fn();
vi.mock('../../../utils/api/auth', () => ({ runAsAccount }));

const benchmarkHandler = vi.fn();
const rolesSearchHandler = vi.fn();
const geoEconomicsHandler = vi.fn();
vi.mock('../../../utils/api/handlers/benchmark', () => ({ benchmarkHandler }));
vi.mock('../../../utils/api/handlers/roles', () => ({ rolesSearchHandler }));
vi.mock('../../../utils/api/handlers/geo', () => ({ geoEconomicsHandler }));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;

const accountPost = await load('../account.post');
const keysGet = await load('../keys.get');
const keysPost = await load('../keys.post');
const keyDelete = await load('../keys/[id].delete');
const usageGet = await load('../usage.get');
const playgroundPost = await load('../playground.post');

const account = {
  uid: 'u1',
  plan: 'hobby_15k',
  activeKeyCount: 1,
  stripeCustomerId: 'cus_1',
  subscriptionId: 'sub_1',
  status: 'active',
  monthlyAllowance: {} as Record<string, number>,
  carriedOverage: {} as Record<string, number>
};
const KEY_ID = 'a'.repeat(64);

beforeEach(() => {
  vi.clearAllMocks();
  limitByIp.mockResolvedValue(undefined);
  requireDeveloper.mockResolvedValue({ uid: 'u1', emailVerified: true });
  getAccount.mockResolvedValue(account);
});

describe('POST /api/developer/account', () => {
  it('creates a free account, 201, after the per-IP limit and token check', async () => {
    createAccount.mockResolvedValue({
      account: { ...account, plan: 'free', activeKeyCount: 0 },
      created: true
    });
    const event = fakeEvent();
    expect(await accountPost(asEvent(event))).toEqual({ plan: 'free', activeKeyCount: 0 });
    expect(event.status).toBe(201);
    expect(limitByIp).toHaveBeenCalledWith(event, 'account');
    expect(createAccount).toHaveBeenCalledWith('u1');
  });

  it('answers 200 with the existing account', async () => {
    createAccount.mockResolvedValue({ account, created: false });
    const event = fakeEvent();
    expect(await accountPost(asEvent(event))).toEqual({ plan: 'hobby_15k', activeKeyCount: 1 });
    expect(event.status).toBe(200);
  });

  it('checks the IP limit before the token', async () => {
    limitByIp.mockRejectedValue(Object.assign(new Error('slow down'), { statusCode: 429 }));
    await expect(accountPost(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 429 });
    expect(requireDeveloper).not.toHaveBeenCalled();
  });
});

describe('GET /api/developer/keys', () => {
  it("lists only the caller's keys, uncached", async () => {
    listKeys.mockResolvedValue([{ id: KEY_ID }]);
    const event = fakeEvent();
    expect(await keysGet(asEvent(event))).toEqual({ keys: [{ id: KEY_ID }] });
    expect(listKeys).toHaveBeenCalledWith('u1');
    expect(event.headers['Cache-Control']).toBe('no-store');
    expect(limitByIp).toHaveBeenCalledWith(event, 'read');
  });

  it('401s without a valid token', async () => {
    requireDeveloper.mockRejectedValue(Object.assign(new Error('sign in'), { statusCode: 401 }));
    await expect(keysGet(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 401 });
    expect(listKeys).not.toHaveBeenCalled();
  });
});

describe('POST /api/developer/keys', () => {
  it('creates a named key, 201 and uncached', async () => {
    createKey.mockResolvedValue({ id: KEY_ID, key: 'bmr_live_x' });
    const event = fakeEvent({ name: 'CI' });
    expect(await keysPost(asEvent(event))).toEqual({ id: KEY_ID, key: 'bmr_live_x' });
    expect(createKey).toHaveBeenCalledWith('u1', 'CI', true);
    expect(limitByIp).toHaveBeenCalledWith(event, 'keys');
    expect(event.status).toBe(201);
    expect(event.headers['Cache-Control']).toBe('no-store');
  });

  it('passes the email verification through for createKey to refuse', async () => {
    requireDeveloper.mockResolvedValue({ uid: 'u1', emailVerified: false });
    createKey.mockRejectedValue(Object.assign(new Error('verify'), { statusCode: 403 }));
    await expect(keysPost(asEvent(fakeEvent({})))).rejects.toMatchObject({ statusCode: 403 });
    expect(createKey).toHaveBeenCalledWith('u1', undefined, false);
  });

  it('tolerates a missing or unreadable body', async () => {
    createKey.mockResolvedValue({});
    await keysPost(asEvent(fakeEvent(null)));
    await keysPost(asEvent(fakeEvent(new Error('bad json'))));
    expect(createKey.mock.calls.map((call) => call[1])).toEqual([undefined, undefined]);
  });
});

describe('DELETE /api/developer/keys/{id}', () => {
  it("revokes the caller's key", async () => {
    revokeKey.mockResolvedValue(undefined);
    const event = fakeEvent(undefined, { id: KEY_ID });
    expect(await keyDelete(asEvent(event))).toEqual({ revoked: true });
    expect(revokeKey).toHaveBeenCalledWith('u1', KEY_ID);
    expect(limitByIp).toHaveBeenCalledWith(event, 'revoke');
  });

  it("404s another user's key (revokeKey checks ownership)", async () => {
    revokeKey.mockRejectedValue(Object.assign(new Error('Key not found.'), { statusCode: 404 }));
    await expect(keyDelete(asEvent(fakeEvent(undefined, { id: KEY_ID })))).rejects.toMatchObject({
      statusCode: 404
    });
  });

  it.each([undefined, 'not-a-key', 'A'.repeat(64)])('404s a malformed id %s unread', async (id) => {
    await expect(
      keyDelete(asEvent(fakeEvent(undefined, id === undefined ? {} : { id })))
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(revokeKey).not.toHaveBeenCalled();
  });
});

describe('GET /api/developer/usage', () => {
  it("returns the plan and this month's usage", async () => {
    readUsage.mockResolvedValue({ month: '2026-11', used: 1234, complete: true });
    const event = fakeEvent();
    expect(await usageGet(asEvent(event))).toEqual({
      plan: 'hobby_15k',
      family: 'hobby',
      priceGbp: 10,
      included: 15000,
      rps: 5,
      maxKeys: 1,
      activeKeyCount: 1,
      status: 'active',
      overdue: false,
      month: '2026-11',
      used: 1234,
      complete: true,
      bonus: 0
    });
    expect(readUsage).toHaveBeenCalledWith('u1');
    expect(event.headers['Cache-Control']).toBe('no-store');
  });

  it('is rate-limited per IP before anything is read', async () => {
    limitByIp.mockRejectedValue(Object.assign(new Error('slow down'), { statusCode: 429 }));
    await expect(usageGet(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 429 });
    expect(limitByIp).toHaveBeenCalledWith(expect.anything(), 'read');
    expect(getAccount).not.toHaveBeenCalled();
  });

  it('says when a payment is overdue', async () => {
    getAccount.mockResolvedValue({ ...account, status: 'past_due' });
    readUsage.mockResolvedValue({ month: '2026-12', used: 10, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ overdue: true });
  });

  it("shows the month's paid-for allowance on a paid plan", async () => {
    // a first part-month: Hobby 15k from 16 December pays for 7,740
    getAccount.mockResolvedValue({ ...account, monthlyAllowance: { '2026-12': 7740 } });
    readUsage.mockResolvedValue({ month: '2026-12', used: 10, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ included: 7740 });
  });

  it('counts overage billed against a plan that ended this month as included', async () => {
    // hobby_5k ended with 2,000 overage billed; a new one raised December to 7,580
    getAccount.mockResolvedValue({
      ...account,
      plan: 'hobby_5k',
      monthlyAllowance: { '2026-12': 7580 },
      carriedOverage: { '2026-11': 900, '2026-12': 2000 }
    });
    readUsage.mockResolvedValue({ month: '2026-12', used: 7000, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ included: 9580 });
  });

  it('shows an allowance below zero as 0', async () => {
    getAccount.mockResolvedValue({ ...account, monthlyAllowance: { '2026-12': -20 } });
    readUsage.mockResolvedValue({ month: '2026-12', used: 10, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ included: 0 });
  });

  it("keeps Free's fixed allowance, whatever an earlier paid month recorded", async () => {
    getAccount.mockResolvedValue({
      ...account,
      plan: 'free',
      monthlyAllowance: { '2026-12': 7740 }
    });
    readUsage.mockResolvedValue({ month: '2026-12', used: 10, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ included: 500 });
  });

  it("adds the month's bonus calls to the allowance (spec: Bonus calls shown)", async () => {
    getAccount.mockResolvedValue({
      ...account,
      plan: 'free',
      bonusCalls: { '2026-11': 2000, '2026-12': 500 }
    });
    readUsage.mockResolvedValue({ month: '2026-12', used: 10, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ included: 1000, bonus: 500 });
  });

  it("adds bonus calls to a paid plan's paid-for allowance", async () => {
    getAccount.mockResolvedValue({
      ...account,
      monthlyAllowance: { '2026-12': 7740 },
      bonusCalls: { '2026-12': 260 }
    });
    readUsage.mockResolvedValue({ month: '2026-12', used: 10, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ included: 8000, bonus: 260 });
  });

  it('shows no allowance for an unlimited plan', async () => {
    getAccount.mockResolvedValue({ ...account, plan: 'enterprise', bonusCalls: { '2026-12': 9 } });
    readUsage.mockResolvedValue({ month: '2026-12', used: 10, complete: true });
    expect(await usageGet(asEvent(fakeEvent()))).toMatchObject({ included: null, bonus: 0 });
  });

  it('404s without an account', async () => {
    getAccount.mockResolvedValue(null);
    await expect(usageGet(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 404 });
    expect(readUsage).not.toHaveBeenCalled();
  });
});

describe('POST /api/developer/playground', () => {
  const envelope = { data: { ok: true }, meta: {} };

  beforeEach(() => {
    runAsAccount.mockResolvedValue(envelope);
  });

  it.each([
    ['benchmark', benchmarkHandler],
    ['roles/search', rolesSearchHandler],
    ['geo/economics', geoEconomicsHandler]
  ])(
    'runs %s in-process as the caller, metered on the playground bucket',
    async (endpoint, handler) => {
      const event = fakeEvent({ endpoint, params: { role: 'nurse', salary: 30000, strict: true } });
      expect(await playgroundPost(asEvent(event))).toBe(envelope);
      expect(limitByIp).toHaveBeenCalledWith(event, 'playground');
      expect(runAsAccount).toHaveBeenCalledWith(
        event,
        {
          requestId: expect.stringMatching(/^req_[0-9a-f]{16}$/),
          uid: 'u1',
          bucket: 'account:u1',
          params: { role: 'nurse', salary: '30000', strict: 'true' }
        },
        handler
      );
      expect(event.headers['X-Request-Id']).toBe(runAsAccount.mock.calls[0]![1].requestId);
    }
  );

  it('accepts a request without params', async () => {
    await playgroundPost(asEvent(fakeEvent({ endpoint: 'roles/search' })));
    expect(runAsAccount.mock.calls[0]![1].params).toEqual({});
  });

  it('403s an unverified email', async () => {
    requireDeveloper.mockResolvedValue({ uid: 'u1', emailVerified: false });
    await expect(
      playgroundPost(asEvent(fakeEvent({ endpoint: 'benchmark' })))
    ).rejects.toMatchObject({ statusCode: 403 });
    expect(runAsAccount).not.toHaveBeenCalled();
  });

  it.each([
    null,
    new Error('bad json'),
    { endpoint: 'admin' },
    { endpoint: 'toString' },
    { endpoint: 'benchmark', params: 'role=nurse' },
    { endpoint: 'benchmark', params: ['nurse'] },
    { endpoint: 'benchmark', params: { role: { nested: true } } },
    { endpoint: 'benchmark', params: { role: 'x'.repeat(201) } },
    {
      endpoint: 'benchmark',
      params: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`p${i}`, 'x']))
    }
  ])('400s %o', async (body) => {
    await expect(playgroundPost(asEvent(fakeEvent(body)))).rejects.toMatchObject({
      statusCode: 400
    });
    expect(runAsAccount).not.toHaveBeenCalled();
  });

  it('404s without an account', async () => {
    getAccount.mockResolvedValue(null);
    await expect(
      playgroundPost(asEvent(fakeEvent({ endpoint: 'benchmark' })))
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(runAsAccount).not.toHaveBeenCalled();
  });
});
