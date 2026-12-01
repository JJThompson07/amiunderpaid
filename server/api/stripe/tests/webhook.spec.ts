import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type WebhookHandler = (event: H3Event) => Promise<{ received: boolean }>;

vi.stubGlobal('defineEventHandler', (fn: WebhookHandler) => fn);
const config: { stripeSecretKey?: string; stripeWebhookSecret?: string } = {};
vi.stubGlobal('useRuntimeConfig', () => config);
let rawBody: string | undefined;
let signature: string | undefined;
vi.stubGlobal('readRawBody', async () => rawBody);
vi.stubGlobal('getHeader', () => signature);
vi.stubGlobal(
  'createError',
  (err: { message?: string; statusMessage?: string; statusCode?: number }) =>
    Object.assign(new Error(err.message ?? err.statusMessage), { statusCode: err.statusCode })
);

const { mockConstructEvent, mockGetFirestore, mockApplyApiBillingEvent } = vi.hoisted(() => ({
  mockConstructEvent: vi.fn(),
  mockGetFirestore: vi.fn(() => ({ collection: vi.fn() })),
  mockApplyApiBillingEvent: vi.fn()
}));

vi.mock('stripe', () => ({
  default: class Stripe {
    webhooks = { constructEvent: mockConstructEvent };
  }
}));

vi.mock('firebase-admin/firestore', () => ({ getFirestore: mockGetFirestore }));

// The real event filter; the account write and its stripe_events dedup are tested in
// server/utils/api/tests/billing.spec.ts
vi.mock('~~/server/utils/api/billing', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  applyApiBillingEvent: mockApplyApiBillingEvent
}));

describe('Stripe webhook', () => {
  let handler: WebhookHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    config.stripeSecretKey = 'sk_test_123';
    // cspell:disable-next-line
    config.stripeWebhookSecret = 'whsec_123';
    rawBody = 'raw_body_string';
    signature = 'signature_123';
    handler = (await import('../webhook.post')).default;
  });

  it('500s, without reading the request, when the webhook secret is missing', async () => {
    config.stripeWebhookSecret = '';
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 500 });
    expect(mockConstructEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['body', (): void => void (rawBody = undefined)],
    ['signature header', (): void => void (signature = undefined)]
  ])('400s a request with no %s', async (_label, drop) => {
    drop();
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockConstructEvent).not.toHaveBeenCalled();
  });

  it('rejects an invalid signature with a 400', async () => {
    mockConstructEvent.mockImplementationOnce(() => {
      throw new Error('No signatures found');
    });

    await expect(handler({} as H3Event)).rejects.toMatchObject({
      message: 'Invalid signature',
      statusCode: 400
    });
    expect(mockApplyApiBillingEvent).not.toHaveBeenCalled();
  });

  it('verifies the signature over the raw body', async () => {
    mockConstructEvent.mockReturnValue({ id: 'evt_1', type: 'invoice.paid', data: { object: {} } });

    await handler({} as H3Event);

    expect(mockConstructEvent).toHaveBeenCalledWith(
      'raw_body_string',
      'signature_123',
      // cspell:disable-next-line
      'whsec_123'
    );
  });

  it.each([
    ['checkout.session.completed', { id: 'cs_api', metadata: { product: 'bmr_api', uid: 'u1' } }],
    ['customer.subscription.updated', { id: 'sub_api', metadata: { product: 'bmr_api' } }],
    ['customer.subscription.deleted', { id: 'sub_api', metadata: { product: 'bmr_api' } }]
  ])('hands an API %s event to the API billing branch', async (type, object) => {
    const stripeEvent = { id: 'evt_api', type, data: { object } };
    mockConstructEvent.mockReturnValue(stripeEvent);
    mockApplyApiBillingEvent.mockResolvedValue('applied');

    await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
    expect(mockApplyApiBillingEvent).toHaveBeenCalledWith(stripeEvent, {
      db: expect.anything(),
      client: expect.anything()
    });
  });

  it.each([
    // a leftover event from the retired territory product
    [
      'checkout.session.completed',
      { id: 'cs_t', metadata: { userId: 'u1', cart: '1:dev:1:none' } }
    ],
    ['customer.subscription.deleted', { id: 'sub_t', metadata: {} }],
    ['invoice.paid', { id: 'in_1', metadata: { product: 'bmr_api' } }]
  ])('acknowledges a non-API %s event without writing anything', async (type, object) => {
    mockConstructEvent.mockReturnValue({ id: 'evt_x', type, data: { object } });

    await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
    expect(mockApplyApiBillingEvent).not.toHaveBeenCalled();
    expect(mockGetFirestore).not.toHaveBeenCalled();
  });

  it('fails the request so Stripe retries when the account write fails', async () => {
    mockConstructEvent.mockReturnValue({
      id: 'evt_api',
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_api', metadata: { product: 'bmr_api' } } }
    });
    mockApplyApiBillingEvent.mockRejectedValue(new Error('firestore down'));

    await expect(handler({} as H3Event)).rejects.toThrow('firestore down');
  });
});
