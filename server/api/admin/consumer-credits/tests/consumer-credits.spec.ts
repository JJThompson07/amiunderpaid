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
vi.stubGlobal('useRuntimeConfig', () => ({ resendApiKey: 're_test' }));

// --- collaborators ------------------------------------------------------------------------------
const auth = { name: 'auth' };
vi.mock('firebase-admin/auth', () => ({ getAuth: vi.fn(() => auth) }));
const lookupAdminConsumerCreditsByEmail = vi.fn();
const grantGoodwillCredits = vi.fn();
const refundConsumerPurchase = vi.fn();
vi.mock('../../../../utils/consumer/credits', () => ({
  grantGoodwillCredits,
  lookupAdminConsumerCreditsByEmail,
  refundConsumerPurchase
}));
const stripe = { name: 'stripe' };
const getConsumerStripe = vi.fn((): object => stripe);
vi.mock('../../../../utils/consumer/stripe', () => ({ getConsumerStripe }));
const alert = vi.fn();
const supportAlert = vi.fn((): typeof alert => alert);
vi.mock('../../../../utils/supportAlert', () => ({ supportAlert }));

type Handler = { default: (e: H3Event) => Promise<unknown> };
const lookup = ((await import('../index.get')) as Handler).default;
const goodwill = ((await import('../[uid]/goodwill.post')) as Handler).default;
const refund = ((await import('../[uid]/refund.post')) as Handler).default;

const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
const handlers = [
  ['lookup', lookup, fakeEvent({ query: { email: 'sam@example.com' } })],
  ['goodwill', goodwill, fakeEvent({ params: { uid: 'u1' }, body: { amount: 5, reason: 'x' } })],
  ['refund', refund, fakeEvent({ params: { uid: 'u1' }, body: { entryId: 'purchase_cs_1' } })]
] as const;

beforeEach(() => {
  vi.clearAllMocks();
  verifyAdmin.mockResolvedValue({ uid: 'admin1' });
  lookupAdminConsumerCreditsByEmail.mockResolvedValue({ uid: 'u1', balance: 10 });
  grantGoodwillCredits.mockResolvedValue({ balance: 15, entryId: 'e1' });
  refundConsumerPurchase.mockResolvedValue({ balance: 10 });
});

describe('admin consumer credits', () => {
  it.each(handlers)(
    '%s refuses a non-admin before doing anything',
    async (_name, handler, event) => {
      verifyAdmin.mockRejectedValueOnce(new HttpError({ statusCode: 403, statusMessage: 'No' }));
      await expect(handler(asEvent(event))).rejects.toMatchObject({ statusCode: 403 });
      expect(lookupAdminConsumerCreditsByEmail).not.toHaveBeenCalled();
      expect(grantGoodwillCredits).not.toHaveBeenCalled();
      expect(refundConsumerPurchase).not.toHaveBeenCalled();
      expect(getConsumerStripe).not.toHaveBeenCalled();
    }
  );

  it.each(handlers)(
    '%s passes its own errors through and hides unexpected ones behind a 503',
    async (name, handler, event) => {
      const own = new HttpError({ statusCode: 409, statusMessage: 'Already refunded.' });
      const unexpected = new Error('firestore down: api_key=leaked');
      const mock = {
        lookup: lookupAdminConsumerCreditsByEmail,
        goodwill: grantGoodwillCredits,
        refund: refundConsumerPurchase
      }[name];
      mock.mockRejectedValueOnce(own).mockRejectedValueOnce(unexpected).mockRejectedValueOnce('x');
      await expect(handler(asEvent(event))).rejects.toBe(own);
      await expect(handler(asEvent(event))).rejects.toMatchObject({ statusCode: 503 });
      await expect(handler(asEvent(event))).rejects.toMatchObject({ statusCode: 503 });
      expect(String(errors.mock.calls)).not.toContain('leaked');
    }
  );

  it('looks a consumer up by email, never cached', async () => {
    const event = fakeEvent({ query: { email: 'sam@example.com' } });
    await expect(lookup(asEvent(event))).resolves.toEqual({ uid: 'u1', balance: 10 });
    expect(lookupAdminConsumerCreditsByEmail).toHaveBeenCalledWith('sam@example.com', {
      db,
      auth
    });
    expect(event.headers['Cache-Control']).toBe('no-store');
  });

  it('grants goodwill as the signed-in admin', async () => {
    await expect(
      goodwill(asEvent(fakeEvent({ params: { uid: 'u1' }, body: { amount: 5, reason: 'x' } })))
    ).resolves.toEqual({ balance: 15, entryId: 'e1' });
    expect(grantGoodwillCredits).toHaveBeenCalledWith('u1', { amount: 5, reason: 'x' }, 'admin1', {
      db
    });
    await goodwill(asEvent(fakeEvent({ params: { uid: 'u1' }, body: new Error('bad json') })));
    expect(grantGoodwillCredits).toHaveBeenLastCalledWith('u1', null, 'admin1', { db });
  });

  it('refunds as the signed-in admin, with the consumer payment client and support alerts', async () => {
    await expect(
      refund(asEvent(fakeEvent({ params: { uid: 'u1' }, body: { entryId: 'purchase_cs_1' } })))
    ).resolves.toEqual({ balance: 10 });
    expect(refundConsumerPurchase).toHaveBeenCalledWith('u1', 'purchase_cs_1', {
      adminUid: 'admin1',
      stripe,
      alert,
      db
    });
    expect(supportAlert).toHaveBeenCalledWith('re_test');
    await refund(asEvent(fakeEvent({ params: { uid: 'u1' }, body: new Error('bad json') })));
    expect(refundConsumerPurchase).toHaveBeenLastCalledWith('u1', undefined, expect.anything());
  });

  it.each([
    ['goodwill', goodwill],
    ['refund', refund]
  ])('%s answers 400 with no uid', async (_name, handler) => {
    await expect(handler(asEvent(fakeEvent()))).rejects.toMatchObject({ statusCode: 400 });
  });
});
