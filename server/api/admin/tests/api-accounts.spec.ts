import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 and Nuxt globals over a fake event ------------------------------------------------------
type FakeEvent = {
  query: Record<string, unknown>;
  body: unknown;
  params: Record<string, string>;
  headers: Record<string, unknown>;
};
const fakeEvent = (over: Partial<FakeEvent> = {}): FakeEvent => ({
  query: {},
  body: undefined,
  params: {},
  headers: {},
  ...over
});
const asEvent = (e: FakeEvent): H3Event => e as unknown as H3Event;

class HttpError extends Error {
  statusCode: number;
  constructor({ statusCode, statusMessage }: { statusCode: number; statusMessage: string }) {
    super(statusMessage);
    this.statusCode = statusCode;
  }
}
vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);
vi.stubGlobal(
  'createError',
  (input: { statusCode: number; statusMessage: string }) => new HttpError(input)
);
vi.stubGlobal('isError', (error: unknown) => error instanceof HttpError);
vi.stubGlobal('getQuery', (e: FakeEvent) => e.query);
vi.stubGlobal('getRouterParam', (e: FakeEvent, name: string) => e.params[name]);
vi.stubGlobal('readBody', async (e: FakeEvent) => {
  if (e.body instanceof Error) {
    throw e.body;
  }
  return e.body;
});
vi.stubGlobal('setResponseHeader', (e: FakeEvent, name: string, value: unknown) => {
  e.headers[name] = value;
});
const verifyAdmin = vi.fn();
vi.stubGlobal('verifyAdmin', verifyAdmin);
const db = { name: 'db' };
vi.stubGlobal('useAdminFirestore', () => db);
vi.stubGlobal('useAdminApp', () => ({ name: 'app' }));

// --- collaborators ------------------------------------------------------------------------------
const auth = { name: 'auth' };
vi.mock('firebase-admin/auth', () => ({ getAuth: vi.fn(() => auth) }));
const redis = { name: 'redis' };
vi.mock('../../../utils/api/redis', () => ({ getRedis: vi.fn(() => redis) }));

const buildAdminAccountsReport = vi.fn();
const adjustBonusCalls = vi.fn();
vi.mock('../../../utils/api/adminAccounts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  adjustBonusCalls,
  buildAdminAccountsReport
}));

type Handler = (event: H3Event) => Promise<unknown>;
const load = async (path: string): Promise<Handler> =>
  ((await import(path)) as { default: Handler }).default;
const reportGet = await load('../api-accounts.get');
const bonusPost = await load('../api-accounts/[uid]/bonus.post');

// 2026-12-15T10:00:00Z
const NOW = Date.UTC(2026, 11, 15, 10);
const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  verifyAdmin.mockResolvedValue({ uid: 'admin-1' });
  buildAdminAccountsReport.mockResolvedValue({
    month: 'x',
    complete: true,
    totals: [],
    accounts: []
  });
  adjustBonusCalls.mockResolvedValue({ month: '2026-12', bonus: 500 });
});

describe('GET /api/admin/api-accounts', () => {
  it.each([
    [{}, '2026-12'],
    [{ month: 'current' }, '2026-12'],
    [{ month: 'previous' }, '2026-11']
  ])('builds the report for %o', async (query, month) => {
    const event = fakeEvent({ query });
    expect(await reportGet(asEvent(event))).toEqual({
      month: 'x',
      complete: true,
      totals: [],
      accounts: []
    });
    expect(buildAdminAccountsReport).toHaveBeenCalledWith({ db, redis, auth, month });
    expect(event.headers['Cache-Control']).toBe('no-store');
    expect(verifyAdmin).toHaveBeenCalled();
  });

  it.each([['2026-10'], ['last'], [['current', 'previous']]])(
    '400s any other month (spec: Older month requested): %o',
    async (month) => {
      await expect(reportGet(asEvent(fakeEvent({ query: { month } })))).rejects.toMatchObject({
        statusCode: 400
      });
      expect(buildAdminAccountsReport).not.toHaveBeenCalled();
    }
  );

  it('returns nothing to a non-admin (spec: Non-admin request)', async () => {
    verifyAdmin.mockRejectedValue(new HttpError({ statusCode: 403, statusMessage: 'Forbidden' }));
    await expect(reportGet(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 403 });
    expect(buildAdminAccountsReport).not.toHaveBeenCalled();
  });

  it('answers a store failure with an opaque 503 and a redacted log line', async () => {
    buildAdminAccountsReport.mockRejectedValue(
      new Error('fetch https://x.upstash.io/?token=secret123 failed')
    );
    await expect(reportGet(asEvent(fakeEvent()))).rejects.toMatchObject({
      statusCode: 503,
      message: 'Temporarily unavailable.'
    });
    expect(String(logged.mock.calls[0])).not.toContain('secret123');
  });

  it('logs a non-Error failure too', async () => {
    buildAdminAccountsReport.mockRejectedValue('boom');
    await expect(reportGet(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 503 });
    expect(logged).toHaveBeenCalledWith('API accounts report failed:', 'boom');
  });
});

describe('POST /api/admin/api-accounts/{uid}/bonus', () => {
  const post = (body: unknown, params: Record<string, string> = { uid: 'u1' }): Promise<unknown> =>
    bonusPost(asEvent(fakeEvent({ body, params })));

  it.each([[500], [-300]])('adjusts by %d as the signed-in admin', async (change) => {
    expect(await post({ change })).toEqual({ month: '2026-12', bonus: 500 });
    expect(adjustBonusCalls).toHaveBeenCalledWith({
      db,
      uid: 'u1',
      change,
      adminUid: 'admin-1',
      now: NOW
    });
  });

  it('ignores a month in the body: the server clock picks it', async () => {
    await post({ change: 100, month: '2026-11' });
    expect(adjustBonusCalls).toHaveBeenCalledWith(expect.objectContaining({ now: NOW }));
    expect(adjustBonusCalls.mock.calls[0]![0]).not.toHaveProperty('month');
  });

  it.each([
    [{ change: 0 }],
    [{ change: 2.5 }],
    [{ change: 100_001 }],
    [{ change: '500' }],
    [{}],
    [null]
  ])('400s %o without touching the account (spec: Invalid amount)', async (body) => {
    await expect(post(body)).rejects.toMatchObject({
      statusCode: 400,
      message: 'Enter a whole number of calls from 1 to 100,000.'
    });
    expect(adjustBonusCalls).not.toHaveBeenCalled();
  });

  it('400s an unreadable body or a missing uid', async () => {
    await expect(post(new Error('bad json'))).rejects.toMatchObject({ statusCode: 400 });
    await expect(post({ change: 5 }, {})).rejects.toMatchObject({ statusCode: 400 });
    expect(adjustBonusCalls).not.toHaveBeenCalled();
  });

  it('passes on its own 400s and 404s', async () => {
    adjustBonusCalls.mockRejectedValue(
      new HttpError({ statusCode: 404, statusMessage: 'No API account found.' })
    );
    await expect(post({ change: 5 })).rejects.toMatchObject({ statusCode: 404 });
    expect(logged).not.toHaveBeenCalled();
  });

  it('answers anything unexpected with an opaque 503', async () => {
    adjustBonusCalls.mockRejectedValue(new Error('DEADLINE_EXCEEDED'));
    await expect(post({ change: 5 })).rejects.toMatchObject({ statusCode: 503 });
    adjustBonusCalls.mockRejectedValue(42);
    await expect(post({ change: 5 })).rejects.toMatchObject({ statusCode: 503 });
    expect(logged).toHaveBeenCalledWith('Bonus calls adjustment failed:', '42');
  });

  it('returns nothing to a non-admin', async () => {
    verifyAdmin.mockRejectedValue(new HttpError({ statusCode: 403, statusMessage: 'Forbidden' }));
    await expect(post({ change: 5 })).rejects.toMatchObject({ statusCode: 403 });
    expect(adjustBonusCalls).not.toHaveBeenCalled();
  });
});
