import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: object) => Promise<unknown>;
vi.stubGlobal('defineEventHandler', (fn: Handler) => fn);
let config: Record<string, unknown> = {};
vi.stubGlobal('useRuntimeConfig', () => config);
let rawBody: string | undefined = '{}';
let signature: string | undefined = 'sig';
vi.stubGlobal('readRawBody', async () => rawBody);
vi.stubGlobal('getHeader', () => signature);
vi.stubGlobal('isError', (e: unknown) => e instanceof Error && 'statusCode' in e);
vi.stubGlobal('createError', (input: { statusCode: number; statusMessage: string }) =>
  Object.assign(new Error(input.statusMessage), input)
);

const constructEvent = vi.fn();
const refundsList = vi.fn();
const getConsumerStripe = vi.fn((): object => ({
  webhooks: { constructEvent },
  refunds: { list: refundsList }
}));
vi.mock('../../../utils/consumer/stripe', () => ({ getConsumerStripe }));
const applyCreditPurchase = vi.fn();
const applyCreditRefund = vi.fn();
const recordIgnoredStripeEvent = vi.fn();
const isStripeEventProcessed = vi.fn();
vi.mock('../../../utils/consumer/credits', () => ({
  applyCreditPurchase,
  applyCreditRefund,
  isStripeEventProcessed,
  recordIgnoredStripeEvent
}));
const sendCreditReceiptEmail = vi.fn();
vi.mock('../../../utils/consumer/creditReceiptEmail', () => ({ sendCreditReceiptEmail }));
const alert = vi.fn();
vi.mock('../../../utils/supportAlert', () => ({ supportAlert: (): typeof alert => alert }));
const sender = vi.fn();
vi.mock('../../../utils/resend', () => ({
  resendSender: (key?: string): typeof sender | null => (key ? sender : null)
}));
vi.mock('../../../utils/firebase', () => ({ useAdminFirestore: (): string => 'db' }));

const handler = ((await import('../consumer-webhook.post')) as { default: Handler }).default;
const run = (): Promise<unknown> => handler({});
const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);

const PAID_AT = '2026-12-23T10:00:00.000Z';
const session = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'cs_test_1',
  payment_status: 'paid',
  amount_subtotal: 1000,
  amount_total: 1000,
  total_details: { amount_tax: 0 },
  currency: 'gbp',
  payment_intent: 'pi_1',
  customer_email: 'sam@example.com',
  customer_details: { email: 'other@example.com' },
  metadata: { product: 'ami_credits', uid: 'u1', bundleId: 'bundle_100', credits: '100' },
  ...overrides
});
const purchaseEvent = (
  object: Record<string, unknown> = session(),
  type = 'checkout.session.completed'
): object => ({ id: 'evt_1', type, data: { object } });

// a charge whose `refunds` can't be read: the handler must fetch refunds instead
const charge = (overrides: Record<string, unknown> = {}): Record<string, unknown> => {
  const object = {
    id: 'ch_1',
    refunded: true,
    amount: 1000,
    amount_refunded: 1000,
    payment_intent: 'pi_1',
    metadata: { product: 'ami_credits', uid: 'u1' },
    ...overrides
  };
  Object.defineProperty(object, 'refunds', {
    get: () => {
      throw new Error('charge.refunds must not be read');
    }
  });
  return object;
};
const refundEvent = (object: Record<string, unknown> = charge()): object => ({
  id: 'evt_r',
  type: 'charge.refunded',
  data: { object }
});

beforeEach(() => {
  vi.clearAllMocks();
  config = { consumerStripeWebhookSecret: 'webhook-secret-test', resendApiKey: 're_test' };
  rawBody = '{}';
  signature = 'sig';
  constructEvent.mockReturnValue(purchaseEvent());
  applyCreditPurchase.mockResolvedValue({
    outcome: 'applied',
    purchase: { balanceAfter: 110, createdAt: PAID_AT },
    displayName: 'Sam'
  });
  applyCreditRefund.mockResolvedValue({ outcome: 'applied', balance: 10, depleted: false });
  isStripeEventProcessed.mockResolvedValue(false);
  refundsList.mockResolvedValue({
    data: [
      { id: 're_failed', status: 'failed', metadata: {} },
      { id: 're_1', status: 'succeeded', metadata: { adminUid: 'admin1' } }
    ]
  });
  sendCreditReceiptEmail.mockResolvedValue('sent');
});

describe('POST /api/stripe/consumer-webhook: verification', () => {
  it('answers 500 with no webhook secret, and when the key is missing', async () => {
    config = {};
    await expect(run()).rejects.toMatchObject({ statusCode: 500 });
    getConsumerStripe.mockImplementationOnce(() => {
      throw Object.assign(new Error('x'), { statusCode: 500 });
    });
    config = { consumerStripeWebhookSecret: 'webhook-secret-test' };
    await expect(run()).rejects.toMatchObject({ statusCode: 500 });
    expect(constructEvent).not.toHaveBeenCalled();
  });

  it('answers 400 with no body, no signature or a bad signature', async () => {
    rawBody = undefined;
    await expect(run()).rejects.toMatchObject({ statusCode: 400 });
    rawBody = '{}';
    signature = undefined;
    await expect(run()).rejects.toMatchObject({ statusCode: 400 });
    signature = 'sig';
    constructEvent.mockImplementationOnce(() => {
      throw new Error('bad signature');
    });
    await expect(run()).rejects.toMatchObject({ statusCode: 400 });
    expect(applyCreditPurchase).not.toHaveBeenCalled();
  });

  it('verifies against the consumer secret and acknowledges unrelated events', async () => {
    constructEvent.mockReturnValueOnce({ id: 'evt_x', type: 'invoice.paid', data: { object: {} } });
    await expect(run()).resolves.toEqual({ received: true });
    expect(constructEvent).toHaveBeenCalledWith('{}', 'sig', 'webhook-secret-test');
  });
});

describe('POST /api/stripe/consumer-webhook: purchases', () => {
  it.each([['checkout.session.completed'], ['checkout.session.async_payment_succeeded']])(
    'adds the bundle from %s and sends the receipt',
    async (type) => {
      constructEvent.mockReturnValueOnce(purchaseEvent(session(), type));
      await expect(run()).resolves.toEqual({ received: true });
      expect(applyCreditPurchase).toHaveBeenCalledWith({
        eventId: 'evt_1',
        eventType: type,
        uid: 'u1',
        sessionId: 'cs_test_1',
        paymentIntentId: 'pi_1',
        bundle: expect.objectContaining({ id: 'bundle_100', credits: 100 }),
        currency: 'GBP',
        priceMinor: 1000,
        taxMinor: null
      });
      expect(sendCreditReceiptEmail).toHaveBeenCalledWith(
        { db: 'db', send: sender, now: Date.now },
        {
          sessionId: 'cs_test_1',
          uid: 'u1',
          credits: 100,
          currency: 'GBP',
          priceMinor: 1000,
          taxMinor: null,
          paidAt: Date.parse(PAID_AT),
          balanceAfter: 110,
          displayName: 'Sam'
        },
        'sam@example.com'
      );
    }
  );

  it('retries only the receipt for a duplicate, and falls back to the details email', async () => {
    applyCreditPurchase.mockResolvedValueOnce({
      outcome: 'duplicate',
      purchase: { balanceAfter: 110, createdAt: PAID_AT }
    });
    constructEvent.mockReturnValueOnce(purchaseEvent(session({ customer_email: null })));
    await run();
    expect(sendCreditReceiptEmail.mock.calls[0]![2]).toBe('other@example.com');
    applyCreditPurchase.mockResolvedValueOnce({ outcome: 'duplicate', purchase: null });
    constructEvent.mockReturnValueOnce(
      purchaseEvent(session({ customer_email: null, customer_details: null }))
    );
    await expect(run()).resolves.toEqual({ received: true });
    expect(sendCreditReceiptEmail).toHaveBeenCalledTimes(1);
    constructEvent.mockReturnValueOnce(
      purchaseEvent(session({ customer_email: null, customer_details: null }))
    );
    await run();
    expect(sendCreditReceiptEmail.mock.calls[1]![2]).toBeNull();
  });

  it.each([
    ['another product', session({ metadata: { product: 'api', uid: 'u1' } })],
    ['no metadata', session({ metadata: null })],
    ['an unpaid delayed payment', session({ payment_status: 'unpaid' })]
  ])('acknowledges %s without adding credits', async (_label, object) => {
    constructEvent.mockReturnValueOnce(purchaseEvent(object));
    await expect(run()).resolves.toEqual({ received: true });
    expect(applyCreditPurchase).not.toHaveBeenCalled();
    expect(recordIgnoredStripeEvent).not.toHaveBeenCalled();
  });

  it.each([
    ['a wrong amount', { amount_subtotal: 1, amount_total: 1 }],
    ['a total that is not the price plus tax', { amount_total: 1100 }],
    ['the pound price charged in dollars', { currency: 'usd' }],
    ['a currency we do not sell in', { currency: 'eur' }],
    ['tax on pounds', { amount_total: 1200, total_details: { amount_tax: 200 } }],
    [
      'a negative tax',
      {
        currency: 'usd',
        amount_subtotal: 1299,
        amount_total: 1289,
        total_details: { amount_tax: -10 }
      }
    ],
    ['an unknown bundle', { metadata: { product: 'ami_credits', uid: 'u1', bundleId: 'x' } }],
    ['no uid', { metadata: { product: 'ami_credits', uid: '', bundleId: 'bundle_100' } }]
  ])('records and alerts on %s, adding nothing', async (_label, overrides) => {
    constructEvent.mockReturnValueOnce(purchaseEvent(session(overrides)));
    await expect(run()).resolves.toEqual({ received: true });
    expect(recordIgnoredStripeEvent).toHaveBeenCalledWith('evt_1', {
      type: 'checkout.session.completed',
      reason: 'unexpected-session'
    });
    expect(alert).toHaveBeenCalled();
    expect(applyCreditPurchase).not.toHaveBeenCalled();
  });

  describe('in dollars (openspec us-credits)', () => {
    const usd = (overrides: Record<string, unknown> = {}): Record<string, unknown> =>
      session({
        currency: 'usd',
        amount_subtotal: 699,
        amount_total: 699,
        total_details: { amount_tax: 0 },
        metadata: { product: 'ami_credits', uid: 'u1', bundleId: 'bundle_30', credits: '30' },
        ...overrides
      });

    it('adds a dollar purchase with no tax', async () => {
      constructEvent.mockReturnValueOnce(purchaseEvent(usd()));
      await run();
      expect(applyCreditPurchase.mock.calls[0]![0]).toMatchObject({
        currency: 'USD',
        priceMinor: 699,
        taxMinor: null
      });
    });

    it('checks the price before tax, and records the tax Stripe charged', async () => {
      constructEvent.mockReturnValueOnce(
        purchaseEvent(usd({ amount_total: 757, total_details: { amount_tax: 58 } }))
      );
      await run();
      expect(applyCreditPurchase.mock.calls[0]![0]).toMatchObject({
        currency: 'USD',
        priceMinor: 699,
        taxMinor: 58
      });
      expect(sendCreditReceiptEmail.mock.calls[0]![1]).toMatchObject({
        currency: 'USD',
        priceMinor: 699,
        taxMinor: 58
      });
    });

    it('reads the total as the price when Stripe sends no subtotal', async () => {
      constructEvent.mockReturnValueOnce(
        purchaseEvent(usd({ amount_subtotal: null, total_details: null }))
      );
      await run();
      expect(applyCreditPurchase.mock.calls[0]![0]).toMatchObject({ priceMinor: 699 });
    });
  });

  it('alerts support when the account was deleted before the payment arrived', async () => {
    applyCreditPurchase.mockResolvedValueOnce({ outcome: 'no-account', purchase: null });
    await expect(run()).resolves.toEqual({ received: true });
    expect(alert).toHaveBeenCalledWith('Credits paid for a deleted account', expect.any(String));
    expect(sendCreditReceiptEmail).not.toHaveBeenCalled();
  });

  it('answers 503 when the receipt fails, so Stripe redelivers', async () => {
    sendCreditReceiptEmail.mockRejectedValueOnce(new Error('Email failed: re_secret'));
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
  });

  it('answers 503 when the ledger write fails', async () => {
    applyCreditPurchase.mockRejectedValueOnce(new Error('firestore unavailable'));
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
    applyCreditPurchase.mockRejectedValueOnce('plain');
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
    expect(errors).toHaveBeenCalled();
  });

  it('sends with no sender when Resend has no key', async () => {
    config = { consumerStripeWebhookSecret: 'webhook-secret-test' };
    await run();
    expect(sendCreditReceiptEmail.mock.calls[0]![0]).toMatchObject({ send: null });
  });
});

describe('POST /api/stripe/consumer-webhook: refunds', () => {
  it('stops at a redelivery already handled, before asking Stripe', async () => {
    constructEvent.mockReturnValueOnce(refundEvent());
    isStripeEventProcessed.mockResolvedValueOnce(true);
    await expect(run()).resolves.toEqual({ received: true });
    expect(isStripeEventProcessed).toHaveBeenCalledWith('evt_r');
    expect(refundsList).not.toHaveBeenCalled();
    expect(applyCreditRefund).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('fetches the refund, never reading charge.refunds, and takes the credits back', async () => {
    constructEvent.mockReturnValueOnce(refundEvent());
    await expect(run()).resolves.toEqual({ received: true });
    expect(refundsList).toHaveBeenCalledWith({ charge: 'ch_1', limit: 10 });
    expect(applyCreditRefund).toHaveBeenCalledWith({
      eventId: 'evt_r',
      uid: 'u1',
      paymentIntentId: 'pi_1',
      refundId: 're_1',
      adminUid: 'admin1'
    });
    expect(alert).not.toHaveBeenCalled();
  });

  it('records a dashboard refund with no admin', async () => {
    refundsList.mockResolvedValueOnce({
      data: [{ id: 're_2', status: 'pending', metadata: null }]
    });
    constructEvent.mockReturnValueOnce(refundEvent());
    await run();
    expect(applyCreditRefund).toHaveBeenCalledWith(expect.objectContaining({ adminUid: null }));
  });

  it('acknowledges a refund for another product', async () => {
    constructEvent.mockReturnValueOnce(refundEvent(charge({ metadata: { product: 'api' } })));
    await expect(run()).resolves.toEqual({ received: true });
    constructEvent.mockReturnValueOnce(refundEvent(charge({ metadata: null })));
    await expect(run()).resolves.toEqual({ received: true });
    expect(refundsList).not.toHaveBeenCalled();
  });

  it.each([
    ['a partial refund', { refunded: false, amount_refunded: 300 }, 'partial-refund'],
    ['no uid', { metadata: { product: 'ami_credits' } }, 'unexpected-charge'],
    ['no payment', { payment_intent: null }, 'unexpected-charge']
  ])('records and alerts on %s, removing nothing', async (_label, overrides, reason) => {
    constructEvent.mockReturnValueOnce(refundEvent(charge(overrides)));
    await expect(run()).resolves.toEqual({ received: true });
    expect(recordIgnoredStripeEvent).toHaveBeenCalledWith('evt_r', {
      type: 'charge.refunded',
      reason
    });
    expect(alert).toHaveBeenCalled();
    expect(applyCreditRefund).not.toHaveBeenCalled();
  });

  it('answers 503 when the refund lookup fails or lists nothing yet, writing nothing', async () => {
    refundsList.mockRejectedValueOnce(new Error('api_key=leaked'));
    constructEvent.mockReturnValueOnce(refundEvent());
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
    refundsList.mockResolvedValueOnce({ data: [{ id: 're_x', status: 'failed' }] });
    constructEvent.mockReturnValueOnce(refundEvent());
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
    expect(applyCreditRefund).not.toHaveBeenCalled();
    expect(String(errors.mock.calls)).not.toContain('leaked');
  });

  it('alerts support for a refund with no purchase, or one after some were spent', async () => {
    applyCreditRefund.mockResolvedValueOnce({
      outcome: 'no-purchase',
      balance: null,
      depleted: false
    });
    constructEvent.mockReturnValueOnce(refundEvent());
    await run();
    expect(alert).toHaveBeenLastCalledWith('Credits refund with no purchase', expect.any(String));
    applyCreditRefund.mockResolvedValueOnce({ outcome: 'applied', balance: 0, depleted: true });
    constructEvent.mockReturnValueOnce(refundEvent());
    await run();
    expect(alert).toHaveBeenLastCalledWith(
      'Credits refund after some were spent',
      expect.any(String)
    );
  });

  it('answers 503 when the ledger write fails', async () => {
    applyCreditRefund.mockRejectedValueOnce(new Error('firestore unavailable'));
    constructEvent.mockReturnValueOnce(refundEvent());
    await expect(run()).rejects.toMatchObject({ statusCode: 503 });
  });
});
