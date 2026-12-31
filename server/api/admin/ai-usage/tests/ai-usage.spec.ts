import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

// --- h3 and Nuxt globals over a fake event ------------------------------------------------------
type FakeEvent = { body: unknown; headers: Record<string, unknown> };
const fakeEvent = (over: Partial<FakeEvent> = {}): FakeEvent => ({
  body: undefined,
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
const getUser = vi.fn();
vi.mock('firebase-admin/auth', () => ({ getAuth: vi.fn(() => ({ getUser })) }));
const getAdminAiUsage = vi.fn();
vi.mock('../../../../utils/aiUsageAdmin', () => ({ getAdminAiUsage }));
const updateToolCreditPrices = vi.fn();
vi.mock('../../../../utils/consumer/creditPrices', () => ({ updateToolCreditPrices }));

type Handler = { default: (e: H3Event) => Promise<unknown> };
const read = ((await import('../index.get')) as Handler).default;
const save = ((await import('../prices.patch')) as Handler).default;

let logError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  verifyAdmin.mockResolvedValue({ uid: 'admin_1' });
  getUser.mockResolvedValue({ email: 'admin@example.com' });
  logError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('GET /api/admin/ai-usage', () => {
  it('checks the admin first and sends the figures, never cached', async () => {
    getAdminAiUsage.mockResolvedValueOnce({ month: '2026-12', rows: [] });
    const event = fakeEvent();
    await expect(read(asEvent(event))).resolves.toEqual({ month: '2026-12', rows: [] });
    expect(verifyAdmin.mock.invocationCallOrder[0]).toBeLessThan(
      getAdminAiUsage.mock.invocationCallOrder[0]!
    );
    expect(getAdminAiUsage).toHaveBeenCalledWith({ db });
    expect(event.headers['Cache-Control']).toBe('no-store');
  });

  it('reads nothing for anyone but an admin', async () => {
    verifyAdmin.mockRejectedValueOnce(new HttpError({ statusCode: 403, statusMessage: 'No' }));
    await expect(read(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 403 });
    expect(getAdminAiUsage).not.toHaveBeenCalled();
  });

  it('passes an opaque error on and turns anything else into a 503', async () => {
    getAdminAiUsage.mockRejectedValueOnce(
      new HttpError({ statusCode: 503, statusMessage: 'Credits are temporarily unavailable.' })
    );
    await expect(read(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 503 });
    getAdminAiUsage.mockRejectedValueOnce(new Error('index missing ?key=secret'));
    await expect(read(asEvent(fakeEvent()))).rejects.toMatchObject({
      statusCode: 503,
      message: 'Temporarily unavailable.'
    });
    getAdminAiUsage.mockRejectedValueOnce('boom');
    await expect(read(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 503 });
    expect(JSON.stringify(logError.mock.calls)).not.toContain('secret');
  });
});

describe('PATCH /api/admin/ai-usage/prices', () => {
  const body = { prices: { define_your_path: 2 }, cancel: ['cv_reread'] };

  it('saves the prices with the admin who saved them', async () => {
    updateToolCreditPrices.mockResolvedValueOnce({ effectiveFrom: '2027-01-01T00:00:00.000Z' });
    const event = fakeEvent({ body });
    await expect(save(asEvent(event))).resolves.toEqual({
      effectiveFrom: '2027-01-01T00:00:00.000Z'
    });
    expect(getUser).toHaveBeenCalledWith('admin_1');
    expect(updateToolCreditPrices).toHaveBeenCalledWith(
      { prices: { define_your_path: 2 }, cancel: ['cv_reread'] },
      { uid: 'admin_1', email: 'admin@example.com' },
      { db }
    );
    expect(event.headers['Cache-Control']).toBe('no-store');
  });

  it('saves without an email when the admin has none or it cannot be read', async () => {
    updateToolCreditPrices.mockResolvedValue({ effectiveFrom: null });
    getUser.mockResolvedValueOnce({});
    await save(asEvent(fakeEvent({ body })));
    getUser.mockRejectedValueOnce(new Error('auth down'));
    await save(asEvent(fakeEvent({ body })));
    expect(updateToolCreditPrices.mock.calls.map((call) => call[1])).toEqual([
      { uid: 'admin_1', email: null },
      { uid: 'admin_1', email: null }
    ]);
  });

  it.each([
    ['no body', undefined],
    ['an unreadable body', new Error('bad json')],
    ['a price of 0', { prices: { define_your_path: 0 } }],
    ['a price for the free score read', { prices: { cv_score: 1 } }]
  ])('refuses %s with a 400, saving nothing', async (_label, sent) => {
    await expect(save(asEvent(fakeEvent({ body: sent })))).rejects.toMatchObject({
      statusCode: 400
    });
    expect(updateToolCreditPrices).not.toHaveBeenCalled();
  });

  it('checks the admin before reading the body', async () => {
    verifyAdmin.mockRejectedValueOnce(new HttpError({ statusCode: 401, statusMessage: 'No' }));
    await expect(save(asEvent(fakeEvent({ body })))).rejects.toMatchObject({ statusCode: 401 });
    expect(updateToolCreditPrices).not.toHaveBeenCalled();
  });

  it('answers an opaque 503 when the save fails', async () => {
    updateToolCreditPrices.mockRejectedValueOnce(new Error('contention ?token=secret'));
    await expect(save(asEvent(fakeEvent({ body })))).rejects.toMatchObject({
      statusCode: 503,
      message: 'Temporarily unavailable.'
    });
    updateToolCreditPrices.mockRejectedValueOnce('boom');
    await expect(save(asEvent(fakeEvent({ body })))).rejects.toMatchObject({ statusCode: 503 });
    expect(JSON.stringify(logError.mock.calls)).not.toContain('secret');
  });
});
