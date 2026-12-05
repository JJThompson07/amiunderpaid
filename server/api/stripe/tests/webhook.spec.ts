import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type WebhookHandler = (event: H3Event) => Promise<{ received: boolean }>;

vi.stubGlobal('defineEventHandler', (fn: WebhookHandler) => fn);
const config: { stripeSecretKey?: string; stripeWebhookSecret?: string; resendApiKey?: string } =
  {};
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

const {
  mockConstructEvent,
  mockGetFirestore,
  mockApplyApiBillingEvent,
  mockReportEndedMonth,
  mockSendInvoiceEmail,
  mockSendPlanChangeEmail,
  mockResendSender,
  mockContainDuplicate,
  mockSupportAlert,
  mockSendPlanEndedEmail,
  mockEndFailedSubscription
} = vi.hoisted(() => ({
  mockSendPlanEndedEmail: vi.fn(),
  mockEndFailedSubscription: vi.fn(),
  mockContainDuplicate: vi.fn(),
  mockSupportAlert: vi.fn(() => 'alert-sender'),
  mockConstructEvent: vi.fn(),
  mockGetFirestore: vi.fn(() => ({ collection: vi.fn() })),
  mockApplyApiBillingEvent: vi.fn(),
  mockReportEndedMonth: vi.fn(),
  mockSendInvoiceEmail: vi.fn(),
  mockSendPlanChangeEmail: vi.fn(),
  mockResendSender: vi.fn(() => null)
}));

// What each email says and how it's sent once is tested in server/utils/api/tests/billingEmails.spec.ts
vi.mock('~~/server/utils/api/billingEmails', () => ({
  firebaseUserEmail: vi.fn(),
  resendSender: mockResendSender,
  sendInvoiceEmail: mockSendInvoiceEmail,
  sendPlanChangeEmail: mockSendPlanChangeEmail,
  sendPlanEndedEmail: mockSendPlanEndedEmail
}));

// Which subscriptions count and what ending one does is tested in failedPayment.spec.ts
vi.mock('~~/server/utils/api/failedPayment', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  endFailedSubscription: mockEndFailedSubscription
}));

// What the containment does is tested in server/utils/api/tests/duplicateSubscription.spec.ts
vi.mock('~~/server/utils/api/duplicateSubscription', () => ({
  containDuplicateSubscription: mockContainDuplicate
}));
vi.mock('~~/server/utils/supportAlert', () => ({ supportAlert: mockSupportAlert }));

vi.mock('~~/server/utils/api/reportUsage', () => ({ reportEndedMonth: mockReportEndedMonth }));
vi.mock('~~/server/utils/api/redis', () => ({ getRedis: (): null => null }));
const mockReadUsage = vi.fn();
vi.mock('~~/server/utils/api/metering', () => ({ readUsage: mockReadUsage }));

vi.mock('stripe', () => ({
  default: class Stripe {
    webhooks = { constructEvent: mockConstructEvent };
    invoices = { retrieve: vi.fn() };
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
      client: expect.anything(),
      usageSoFar: expect.any(Function)
    });
  });

  describe("a new subscription's usage baseline", () => {
    const usageSoFar = async (): Promise<(uid: string, at: number) => Promise<number>> => {
      mockConstructEvent.mockReturnValue({
        id: 'evt_api',
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_api', metadata: { product: 'bmr_api' } } }
      });
      mockApplyApiBillingEvent.mockResolvedValue('applied');
      await handler({} as H3Event);
      return mockApplyApiBillingEvent.mock.calls[0]![1].usageSoFar;
    };

    it("reads the month's usage at the subscription's start", async () => {
      mockReadUsage.mockResolvedValue({ month: '2026-12', used: 250, complete: true });
      await expect((await usageSoFar())('u1', 1_000)).resolves.toBe(250);
      expect(mockReadUsage).toHaveBeenCalledWith('u1', expect.objectContaining({ now: 1_000 }));
    });

    it('throws when the count is incomplete, so Stripe redelivers rather than record too little', async () => {
      mockReadUsage.mockResolvedValue({ month: '2026-12', used: 3, complete: false });
      await expect((await usageSoFar())('u1', 1_000)).rejects.toThrow('Usage store unavailable');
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

  // audit C5: a second Checkout tab's subscription
  describe('a duplicate subscription', () => {
    const checkoutEvent = (subscription: unknown): unknown => ({
      id: 'evt_dup',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_2', subscription, metadata: { product: 'bmr_api', uid: 'u1' } } }
    });

    it.each([
      ['an id', 'sub_dup'],
      ['an expanded subscription', { id: 'sub_dup' }]
    ])(
      'is cancelled and refunded, keeping the account on its first (%s)',
      async (_l, subscription) => {
        config.resendApiKey = 're_key';
        mockConstructEvent.mockReturnValue(checkoutEvent(subscription));
        mockApplyApiBillingEvent.mockResolvedValue({
          outcome: 'duplicate-subscription',
          kept: 'sub_first'
        });

        await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
        expect(mockSupportAlert).toHaveBeenCalledWith('re_key');
        expect(mockContainDuplicate).toHaveBeenCalledWith(
          expect.anything(),
          { uid: 'u1', kept: 'sub_first', duplicate: 'sub_dup' },
          'alert-sender'
        );
      }
    );

    it.each(['applied', 'ignored', 'duplicate'])(
      'is not touched on a %s outcome',
      async (outcome) => {
        mockConstructEvent.mockReturnValue(checkoutEvent('sub_dup'));
        mockApplyApiBillingEvent.mockResolvedValue(outcome);
        await handler({} as H3Event);
        expect(mockContainDuplicate).not.toHaveBeenCalled();
      }
    );

    it('does nothing without a subscription id', async () => {
      mockConstructEvent.mockReturnValue(checkoutEvent(null));
      mockApplyApiBillingEvent.mockResolvedValue({
        outcome: 'duplicate-subscription',
        kept: 'sub_first'
      });
      await handler({} as H3Event);
      expect(mockContainDuplicate).not.toHaveBeenCalled();
    });
  });

  it('fails the request so Stripe retries when the account write fails', async () => {
    mockConstructEvent.mockReturnValue({
      id: 'evt_api',
      type: 'customer.subscription.updated',
      data: { object: { id: 'sub_api', metadata: { product: 'bmr_api' } } }
    });
    mockApplyApiBillingEvent.mockRejectedValue(new Error('firestore down'));

    await expect(handler({} as H3Event)).rejects.toThrow('firestore down');
    expect(mockReportEndedMonth).not.toHaveBeenCalled();
  });

  describe("an ended subscription's final overage", () => {
    const subscriptionEvent = (type: string, metadata: Record<string, string>): unknown => ({
      id: 'evt_api',
      type,
      data: { object: { id: 'sub_api', metadata: { product: 'bmr_api', ...metadata } } }
    });

    beforeEach(() => {
      mockApplyApiBillingEvent.mockResolvedValue('applied');
    });

    it.each(['customer.subscription.deleted', 'customer.subscription.updated'])(
      'is reported after a %s event is applied',
      async (type) => {
        mockConstructEvent.mockReturnValue(subscriptionEvent(type, { uid: 'u1' }));
        mockReportEndedMonth.mockResolvedValue(1);
        await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
        expect(mockReportEndedMonth).toHaveBeenCalledWith(
          {
            db: expect.anything(),
            redis: null,
            stripe: expect.anything(),
            now: expect.any(Number)
          },
          'u1'
        );
      }
    );

    it('is not looked for after a checkout, or without a uid', async () => {
      mockConstructEvent.mockReturnValue({
        id: 'evt_api',
        type: 'checkout.session.completed',
        data: { object: { id: 'cs_api', metadata: { product: 'bmr_api', uid: 'u1' } } }
      });
      await handler({} as H3Event);
      mockConstructEvent.mockReturnValue(subscriptionEvent('customer.subscription.deleted', {}));
      await handler({} as H3Event);
      expect(mockReportEndedMonth).not.toHaveBeenCalled();
    });

    it('still acknowledges the event when the report fails (the hourly run retries)', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      mockConstructEvent.mockReturnValue(
        subscriptionEvent('customer.subscription.deleted', { uid: 'u1' })
      );
      mockReportEndedMonth.mockRejectedValueOnce(new Error('stripe down'));
      await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
      mockReportEndedMonth.mockRejectedValueOnce('a string');
      await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('hourly run will retry'),
        'stripe down'
      );
      expect(error).toHaveBeenCalledWith(expect.any(String), 'a string');
      error.mockRestore();
    });
  });

  describe('billing emails', () => {
    const apiInvoice = {
      id: 'in_1',
      parent: { subscription_details: { metadata: { product: 'bmr_api', uid: 'u1' } } }
    };

    it.each(['invoice.paid', 'invoice.payment_failed'])(
      'sends the email for an API %s event, without touching the account',
      async (type) => {
        mockConstructEvent.mockReturnValue({ id: 'evt_in', type, data: { object: apiInvoice } });
        config.resendApiKey = 're_123';
        await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
        expect(mockSendInvoiceEmail).toHaveBeenCalledWith(
          { db: expect.anything(), send: null, userEmail: expect.any(Function), now: Date.now },
          type,
          apiInvoice
        );
        expect(mockResendSender).toHaveBeenCalledWith('re_123');
        expect(mockApplyApiBillingEvent).not.toHaveBeenCalled();
      }
    );

    it('sends the plan change email after a subscription update is applied', async () => {
      const order: string[] = [];
      mockApplyApiBillingEvent.mockImplementation(async () => void order.push('apply'));
      mockSendPlanChangeEmail.mockImplementation(async () => void order.push('email'));
      const stripeEvent = {
        id: 'evt_up',
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_api', metadata: { product: 'bmr_api' } } }
      };
      mockConstructEvent.mockReturnValue(stripeEvent);
      await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
      expect(order).toEqual(['apply', 'email']);
      expect(mockSendPlanChangeEmail).toHaveBeenCalledWith(
        expect.objectContaining({ db: expect.anything() }),
        stripeEvent,
        expect.objectContaining({ retrieve: expect.any(Function) })
      );
    });

    it.each([
      ['ignored', 0],
      ['duplicate', 1]
    ])('after an %s subscription update, sends %i plan change emails', async (outcome, sends) => {
      mockApplyApiBillingEvent.mockResolvedValue(outcome);
      mockConstructEvent.mockReturnValue({
        id: 'evt_up',
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_old', metadata: { product: 'bmr_api', uid: 'u1' } } }
      });
      await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
      expect(mockSendPlanChangeEmail).toHaveBeenCalledTimes(sends);
    });

    it.each([
      ['customer.subscription.updated', { status: 'unpaid' }],
      [
        'customer.subscription.deleted',
        { status: 'canceled', cancellation_details: { reason: 'payment_failed' } }
      ]
    ])('ends a %s subscription whose payments failed and emails the user', async (type, state) => {
      const object = { id: 'sub_api', metadata: { product: 'bmr_api', uid: 'u1' }, ...state };
      mockApplyApiBillingEvent.mockResolvedValue('applied');
      mockEndFailedSubscription.mockResolvedValue({ ended: true, latest: object });
      mockConstructEvent.mockReturnValue({ id: 'evt_end', type, data: { object } });
      await expect(handler({} as H3Event)).resolves.toEqual({ received: true });
      expect(mockEndFailedSubscription).toHaveBeenCalledWith(expect.anything(), 'sub_api');
      expect(mockSendPlanEndedEmail).toHaveBeenCalledWith(
        expect.objectContaining({ db: expect.anything() }),
        object,
        expect.anything()
      );
    });

    it("ends a stray subscription's failed payment without telling the user they're on Free", async () => {
      const object = {
        id: 'sub_stray',
        status: 'unpaid',
        metadata: { product: 'bmr_api', uid: 'u1' }
      };
      mockApplyApiBillingEvent.mockResolvedValue('ignored');
      mockEndFailedSubscription.mockResolvedValue({ ended: true, latest: object });
      mockConstructEvent.mockReturnValue({
        id: 'evt_stray',
        type: 'customer.subscription.updated',
        data: { object }
      });
      await handler({} as H3Event);
      expect(mockEndFailedSubscription).toHaveBeenCalledWith(expect.anything(), 'sub_stray');
      expect(mockSendPlanEndedEmail).not.toHaveBeenCalled();
    });

    it('sends no ended email when the subscription was paid since', async () => {
      mockApplyApiBillingEvent.mockResolvedValue('ignored');
      mockEndFailedSubscription.mockResolvedValue({ ended: false, latest: { status: 'active' } });
      mockConstructEvent.mockReturnValue({
        id: 'evt_old',
        type: 'customer.subscription.updated',
        data: { object: { id: 'sub_api', status: 'unpaid', metadata: { product: 'bmr_api' } } }
      });
      await handler({} as H3Event);
      expect(mockEndFailedSubscription).toHaveBeenCalled();
      expect(mockSendPlanEndedEmail).not.toHaveBeenCalled();
    });

    it.each([
      ['an active update', 'customer.subscription.updated', { status: 'active' }],
      [
        'a requested cancellation',
        'customer.subscription.deleted',
        { status: 'canceled', cancellation_details: { reason: 'cancellation_requested' } }
      ]
    ])('leaves %s alone', async (_label, type, state) => {
      mockApplyApiBillingEvent.mockResolvedValue('applied');
      mockConstructEvent.mockReturnValue({
        id: 'evt_x',
        type,
        data: { object: { id: 'sub_api', metadata: { product: 'bmr_api' }, ...state } }
      });
      await handler({} as H3Event);
      expect(mockEndFailedSubscription).not.toHaveBeenCalled();
    });

    it.each(['customer.subscription.deleted', 'checkout.session.completed'])(
      'sends no plan change email for %s',
      async (type) => {
        mockApplyApiBillingEvent.mockResolvedValue('applied');
        mockConstructEvent.mockReturnValue({
          id: 'evt_api',
          type,
          data: { object: { id: 'x', metadata: { product: 'bmr_api' } } }
        });
        await handler({} as H3Event);
        expect(mockSendPlanChangeEmail).not.toHaveBeenCalled();
      }
    );

    it.each([
      ['an invoice email', 'invoice.paid', mockSendInvoiceEmail, apiInvoice],
      [
        'a plan change email',
        'customer.subscription.updated',
        mockSendPlanChangeEmail,
        { id: 'sub_api', metadata: { product: 'bmr_api' } }
      ]
    ])(
      'answers an opaque 503 when %s fails, so Stripe redelivers it',
      async (_label, type, send, object) => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mockApplyApiBillingEvent.mockResolvedValue('applied');
        mockConstructEvent.mockReturnValue({ id: 'evt_x', type, data: { object } });
        send.mockRejectedValueOnce(new Error('resend down'));
        await expect(handler({} as H3Event)).rejects.toMatchObject({
          statusCode: 503,
          message: 'Temporarily unavailable.'
        });
        send.mockRejectedValueOnce('a string');
        await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 503 });
        expect(error).toHaveBeenCalledWith(expect.stringContaining('redeliver'), 'resend down');
        error.mockRestore();
      }
    );
  });
});
