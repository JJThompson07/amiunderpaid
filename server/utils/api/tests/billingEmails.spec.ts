import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import type { Firestore } from 'firebase-admin/firestore';
import type { BillingEmailDeps as Deps } from '../billingEmails';
import type { LevelChange } from '../billing';

const { mockGetUser, mockEmailsSend, resendKeys } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockEmailsSend: vi.fn(),
  resendKeys: [] as string[]
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: (): { getUser: typeof mockGetUser } => ({ getUser: mockGetUser })
}));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: mockEmailsSend };
    constructor(key: string) {
      resendKeys.push(key);
    }
  }
}));

const {
  BILLING_FROM,
  firebaseUserEmail,
  formatPence,
  invoiceEmailFor,
  levelName,
  renderPaymentFailed,
  renderPlanChange,
  renderPlanEnded,
  renderReceipt,
  resendSender,
  sendBillingEmail,
  sendInvoiceEmail,
  sendPlanChangeEmail,
  sendPlanEndedEmail
} = await import('../billingEmails');

const DEC_16 = Date.UTC(2026, 11, 16);
const DEC_30 = Date.UTC(2026, 11, 30);

// --- a Firestore fake: documents by path ---------------------------------------------------------
type Snapshot = { exists: boolean; data: () => Record<string, unknown> | undefined };
type FakeDoc = {
  get: () => Promise<Snapshot>;
  set: (data: Record<string, unknown>) => Promise<void>;
};
const docs = new Map<string, Record<string, unknown>>();
const doc = (path: string): FakeDoc => ({
  get: async () => ({ exists: docs.has(path), data: () => docs.get(path) }),
  set: async (data) => void docs.set(path, data)
});
const db = {
  collection: (name: string): { doc: (id: string) => FakeDoc } => ({
    doc: (id: string): FakeDoc => doc(`${name}/${id}`)
  })
} as unknown as Firestore;

const send = vi.fn<Deps['send'] & object>();
const userEmail = vi.fn<Deps['userEmail']>();
const deps = (overrides: Partial<Deps> = {}): Deps => ({
  db,
  send,
  userEmail,
  now: () => 1_000,
  ...overrides
});

const invoice = (overrides: Record<string, unknown> = {}): Stripe.Invoice =>
  ({
    id: 'in_1',
    number: 'BMR-0001',
    billing_reason: 'subscription_cycle',
    amount_paid: 720,
    amount_due: 720,
    attempt_count: 1,
    next_payment_attempt: null,
    created: Date.UTC(2027, 0, 1) / 1000,
    status_transitions: { paid_at: Date.UTC(2027, 0, 1, 2) / 1000 },
    hosted_invoice_url: 'https://invoice.stripe.com/i/abc',
    customer_email: 'billing@example.com',
    parent: { subscription_details: { metadata: { product: 'bmr_api', uid: 'u1' } } },
    lines: {
      data: [
        { description: '1 × BenchmarkMyRole API Hobby (at £5.00 / month)', amount: 500 },
        { description: 'BenchmarkMyRole API minimum charge', amount: 100 },
        { description: '1200 × BenchmarkMyRole API overage (at £0.001 / month)', amount: 120 },
        { description: '0 × BenchmarkMyRole API overage (at £0.001 / month)', amount: 0 }
      ]
    },
    ...overrides
  }) as unknown as Stripe.Invoice;

const change = (overrides: Partial<LevelChange> = {}): LevelChange => ({
  fromPlan: 'hobby_5k',
  plan: 'hobby_15k',
  at: DEC_16,
  charged: 258,
  deferred: false,
  ...overrides
});

beforeEach(() => {
  vi.clearAllMocks();
  docs.clear();
  resendKeys.length = 0;
  send.mockResolvedValue(undefined);
  userEmail.mockResolvedValue('dev@example.com');
});

describe('formatting', () => {
  it('formats pence as pounds, credits with a minus', () => {
    expect(formatPence(720)).toBe('£7.20');
    expect(formatPence(-258)).toBe('-£2.58');
    expect(formatPence(0)).toBe('£0.00');
  });

  it.each([
    ['hobby_15k', 'Hobby, 15,000 requests a month'],
    ['team_250k', 'Team, 250,000 requests a month'],
    ['free', 'Free, 500 requests a month'],
    ['enterprise', 'Enterprise']
  ] as const)('names %s as the dashboard does', (level, name) => {
    expect(levelName(level)).toBe(name);
  });
});

describe('invoiceEmailFor', () => {
  it.each([
    ['invoice.paid', 'subscription_create', 258, 'receipt'],
    ['invoice.paid', 'subscription_cycle', 720, 'receipt'],
    ['invoice.paid', 'subscription_cycle', 0, null],
    // a level change's invoice: the plan change email covers it
    ['invoice.paid', 'subscription_update', 258, null],
    ['invoice.payment_failed', 'subscription_cycle', 0, 'failed'],
    // a declined upgrade is refused on the dashboard
    ['invoice.payment_failed', 'subscription_update', 0, null]
  ] as const)('%s with %s and %ip paid → %s', (type, reason, paid, kind) => {
    expect(invoiceEmailFor(type, invoice({ billing_reason: reason, amount_paid: paid }))).toBe(
      kind
    );
  });
});

describe('renderReceipt', () => {
  it('lists each charged line and the total, and links to the invoice', () => {
    const { subject, html, text } = renderReceipt(invoice());
    expect(subject).toBe('Your BenchmarkMyRole receipt: £7.20');
    for (const part of [
      '1 × BenchmarkMyRole API Hobby (at £5.00 / month): £5.00',
      'BenchmarkMyRole API minimum charge: £1.00',
      '1200 × BenchmarkMyRole API overage (at £0.001 / month): £1.20',
      'Total paid: £7.20',
      'Date paid: 1 January 2027',
      'Invoice number: BMR-0001',
      'View invoice: https://invoice.stripe.com/i/abc'
    ]) {
      expect(text).toContain(part);
    }
    // the unused overage line is left out
    expect(text).not.toMatch(/^0 × BenchmarkMyRole API overage/m);
    expect(html).toContain('benchmarkmyrole-logo.png');
    expect(html).toContain('https://invoice.stripe.com/i/abc');
    expect(html).toContain('£7.20');
  });

  it('falls back to the creation date, and drops what Stripe left out', () => {
    const { text, html } = renderReceipt(
      invoice({
        status_transitions: { paid_at: null },
        number: null,
        hosted_invoice_url: null,
        lines: { data: [{ description: null, amount: 258 }] }
      })
    );
    expect(text).toContain('Date paid: 1 January 2027');
    expect(text).toContain('Charge: £2.58');
    expect(text).not.toContain('Invoice number');
    expect(html).not.toContain('View invoice');
  });

  it('escapes HTML in a line description', () => {
    const { html } = renderReceipt(
      invoice({ lines: { data: [{ description: '<b>x</b>', amount: 100 }] } })
    );
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
  });
});

describe('renderPaymentFailed', () => {
  it('says when Stripe will try again, with a link to pay', () => {
    const { subject, text } = renderPaymentFailed(
      invoice({ amount_due: 500, next_payment_attempt: Date.UTC(2027, 1, 2, 19) / 1000 })
    );
    expect(subject).toContain('payment');
    expect(text).toContain('Your payment of £5.00');
    expect(text).toContain('try again on 2 February 2027');
    expect(text).toContain('Pay invoice: https://invoice.stripe.com/i/abc');
  });

  it("says it was the last attempt, without promising what happens next, when there's no retry", () => {
    const { text } = renderPaymentFailed(invoice({ next_payment_attempt: null }));
    expect(text).toContain('last automatic attempt');
    // still payable: a cancelled plan's final invoice is never voided, so this is the only way
    expect(text).toContain('You can still pay the invoice');
    expect(text).toContain('Pay invoice: https://invoice.stripe.com/i/abc');
    expect(text).not.toContain('will end');
    // the plan isn't kept by paying now: it may already have moved to Free
    expect(text).not.toContain('keep your plan');
  });
});

describe('renderPlanChange', () => {
  it('quotes an upgrade charged at once, with its invoice', () => {
    const { subject, text } = renderPlanChange(change(), 10_160, {
      amountPaid: 258,
      url: 'https://invoice.stripe.com/i/up'
    });
    expect(subject).toBe('Your BenchmarkMyRole plan is now Hobby, 15,000 requests a month');
    expect(text).toContain(
      'You’ve moved from Hobby, 5,000 requests a month to Hobby, 15,000 requests a month.'
    );
    expect(text).toContain('We’ve charged £2.58 for the rest of December.');
    expect(text).toContain('December now includes 10,160 requests.');
    expect(text).toContain('From 1 January 2027 your plan is £10 a month.');
    expect(text).toContain('View invoice: https://invoice.stripe.com/i/up');
  });

  it('says an earlier credit covered all or part of an upgrade', () => {
    const url = 'https://invoice.stripe.com/i/up';
    const whole = renderPlanChange(change(), 10_160, { amountPaid: 0, url }).text;
    expect(whole).toContain(
      'Nothing was charged now: your credit from earlier this month covered the difference for the rest of December.'
    );
    expect(whole).toContain('Charged now: £0.00');
    expect(whole).not.toContain('We’ve charged');

    const part = renderPlanChange(change(), 10_160, { amountPaid: 100, url }).text;
    expect(part).toContain(
      'We’ve charged £1.00 for the rest of December; your credit from earlier this month covered £1.58.'
    );
  });

  it("uses the computed charge and the dashboard when the invoice couldn't be read", () => {
    const { text } = renderPlanChange(change(), 10_160, null);
    expect(text).toContain('We’ve charged £2.58');
    expect(text).toContain('Go to your dashboard: https://www.benchmarkmyrole.com/dashboard');
  });

  it('says £1 is added on the 1st for an upgrade under the minimum', () => {
    const { text } = renderPlanChange(
      change({
        fromPlan: 'hobby_15k',
        plan: 'hobby_30k',
        at: DEC_30,
        charged: 100,
        deferred: true
      }),
      18_000,
      null
    );
    expect(text).toContain('nothing was charged now');
    expect(text).toContain('£1 will be added to your invoice on 1 January 2027');
    expect(text).toContain('Added on 1 January 2027: £1.00');
  });

  it('says nothing is charged or credited for a downgrade in the last minutes of a month', () => {
    // 23:45 on 31 December: both pro-rata prices round to 0p, so the credit is 0
    const { text } = renderPlanChange(
      change({
        fromPlan: 'hobby_15k',
        plan: 'hobby_5k',
        at: Date.UTC(2026, 11, 31, 23, 45),
        charged: 0
      }),
      9_999,
      null
    );
    expect(text).toContain('There’s nothing to charge or credit for the rest of December.');
    expect(text).not.toContain('We’ve charged');
    expect(text).toContain('Go to your dashboard');
  });

  it('says a downgrade is credited on the next invoice', () => {
    const { text } = renderPlanChange(
      change({ fromPlan: 'hobby_15k', plan: 'hobby_5k', charged: -258 }),
      9_840,
      null
    );
    expect(text).toContain('£2.58 for the rest of December will be taken off your next invoice.');
    expect(text).toContain('Credit: £2.58');
    expect(text).toContain('December now includes 9,840 requests.');
  });
});

describe('sendBillingEmail', () => {
  const message = { subject: 'S', html: '<p>H</p>', text: 'T' };

  it('sends once to the Firebase address, with the identity as the idempotency key', async () => {
    await expect(sendBillingEmail(deps(), 'receipt-in_1', 'u1', null, message)).resolves.toBe(
      'sent'
    );
    expect(send).toHaveBeenCalledWith(
      { ...message, from: BILLING_FROM, to: 'dev@example.com' },
      'receipt-in_1'
    );
    expect(docs.get('api_billing_emails/receipt-in_1')).toEqual({
      uid: 'u1',
      sentAt: 1_000,
      kind: 'receipt'
    });
    // a redelivered event
    await expect(sendBillingEmail(deps(), 'receipt-in_1', 'u1', null, message)).resolves.toBe(
      'already-sent'
    );
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("falls back to Stripe's address, and skips with no address at all", async () => {
    userEmail.mockResolvedValue(null);
    await sendBillingEmail(deps(), 'receipt-in_1', 'u1', 'billing@example.com', message);
    expect(send.mock.calls[0]![0].to).toBe('billing@example.com');

    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(sendBillingEmail(deps(), 'receipt-in_2', 'u1', null, message)).resolves.toBe(
      'no-recipient'
    );
    expect(docs.has('api_billing_emails/receipt-in_2')).toBe(false);
    error.mockRestore();
  });

  it('skips, without a marker, when no Resend key is configured', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(
      sendBillingEmail(deps({ send: null }), 'receipt-in_1', 'u1', null, message)
    ).resolves.toBe('no-sender');
    expect(docs.size).toBe(0);
    error.mockRestore();
  });

  it('throws a redacted error and writes no marker when the send fails', async () => {
    send.mockRejectedValueOnce(new Error('failed for https://x.test/?api_key=secret123'));
    await expect(sendBillingEmail(deps(), 'receipt-in_1', 'u1', null, message)).rejects.toThrow(
      /^(?!.*secret123)/
    );
    send.mockRejectedValueOnce('a string');
    await expect(sendBillingEmail(deps(), 'receipt-in_1', 'u1', null, message)).rejects.toThrow(
      'a string'
    );
    expect(docs.size).toBe(0);
  });
});

describe('resendSender', () => {
  it('is null without a key', () => {
    expect(resendSender(undefined)).toBeNull();
    expect(resendSender('')).toBeNull();
  });

  it('sends through Resend with the idempotency key, and throws on an error result', async () => {
    const sender = resendSender('re_123')!;
    expect(resendKeys).toEqual(['re_123']);
    const message = { subject: 'S', html: 'H', text: 'T', from: BILLING_FROM, to: 'a@b.test' };
    mockEmailsSend.mockResolvedValueOnce({ data: { id: 'e1' }, error: null });
    await sender(message, 'receipt-in_1');
    expect(mockEmailsSend).toHaveBeenCalledWith(message, { idempotencyKey: 'receipt-in_1' });

    mockEmailsSend.mockResolvedValueOnce({
      data: null,
      error: { name: 'validation_error', message: 'domain not verified' }
    });
    await expect(sender(message, 'receipt-in_2')).rejects.toThrow('domain not verified');
  });
});

describe('firebaseUserEmail', () => {
  it("returns the user's address, or null when there's none or no user", async () => {
    mockGetUser.mockResolvedValueOnce({ email: 'dev@example.com' });
    await expect(firebaseUserEmail('u1')).resolves.toBe('dev@example.com');
    mockGetUser.mockResolvedValueOnce({});
    await expect(firebaseUserEmail('u1')).resolves.toBeNull();
    mockGetUser.mockRejectedValueOnce(
      Object.assign(new Error('no user'), { code: 'auth/user-not-found' })
    );
    await expect(firebaseUserEmail('u1')).resolves.toBeNull();
  });

  it('throws any other error, so the webhook retries instead of dropping the email', async () => {
    mockGetUser.mockRejectedValueOnce(
      Object.assign(new Error('deadline exceeded'), { code: 'auth/internal-error' })
    );
    await expect(firebaseUserEmail('u1')).rejects.toThrow('deadline exceeded');
    mockGetUser.mockRejectedValueOnce(null);
    await expect(firebaseUserEmail('u1')).rejects.toBeNull();
  });
});

describe('sendInvoiceEmail', () => {
  it('sends a receipt once per invoice', async () => {
    await expect(sendInvoiceEmail(deps(), 'invoice.paid', invoice())).resolves.toBe('sent');
    expect(send.mock.calls[0]![1]).toBe('receipt-in_1');
    expect(send.mock.calls[0]![0].subject).toContain('receipt');
  });

  it('sends a payment-failed email per attempt', async () => {
    await sendInvoiceEmail(deps(), 'invoice.payment_failed', invoice({ attempt_count: 1 }));
    await sendInvoiceEmail(deps(), 'invoice.payment_failed', invoice({ attempt_count: 2 }));
    expect(send.mock.calls.map((call) => call[1])).toEqual(['failed-in_1-1', 'failed-in_1-2']);
  });

  it("falls back to the invoice's address", async () => {
    userEmail.mockResolvedValue(null);
    await sendInvoiceEmail(deps(), 'invoice.paid', invoice());
    expect(send.mock.calls[0]![0].to).toBe('billing@example.com');
    send.mockClear();
    await sendInvoiceEmail(deps(), 'invoice.paid', invoice({ id: 'in_2', customer_email: null }));
    expect(send).not.toHaveBeenCalled();
  });

  it('sends nothing for an invoice with no email, or with no uid', async () => {
    await expect(
      sendInvoiceEmail(deps(), 'invoice.paid', invoice({ amount_paid: 0 }))
    ).resolves.toBeNull();
    await expect(
      sendInvoiceEmail(
        deps(),
        'invoice.paid',
        invoice({ parent: { subscription_details: { metadata: { product: 'bmr_api' } } } })
      )
    ).resolves.toBeNull();
    await expect(
      sendInvoiceEmail(deps(), 'invoice.paid', invoice({ parent: null }))
    ).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('sendPlanChangeEmail', () => {
  const levelEvent = (
    from: string,
    to: string,
    at: number,
    extra: Record<string, unknown> = {}
  ): Stripe.Event =>
    ({
      id: 'evt_up',
      type: 'customer.subscription.updated',
      data: {
        object: {
          id: 'sub_1',
          latest_invoice: 'in_up',
          metadata: {
            product: 'bmr_api',
            uid: 'u1',
            fromPlan: from,
            plan: to,
            proratedAt: String(at / 1000)
          },
          items: {
            data: [
              { price: { lookup_key: `bmr_api_${to}` } },
              { price: { lookup_key: 'bmr_api_overage' } }
            ]
          },
          ...extra
        },
        previous_attributes: { items: { data: [{ price: { lookup_key: `bmr_api_${from}` } }] } }
      }
    }) as unknown as Stripe.Event;
  const retrieve = vi.fn(async () =>
    invoice({ id: 'in_up', amount_paid: 258, hosted_invoice_url: 'https://invoice.stripe.com/up' })
  );

  it("quotes an upgrade's invoice and the month's recorded allowance", async () => {
    docs.set('api_accounts/u1', { monthlyAllowance: { '2026-12': 10_160 } });
    await expect(
      sendPlanChangeEmail(deps(), levelEvent('hobby_5k', 'hobby_15k', DEC_16), { retrieve })
    ).resolves.toBe('sent');
    expect(retrieve).toHaveBeenCalledWith('in_up');
    const [message, identity] = send.mock.calls[0]!;
    expect(identity).toBe('plan-evt_up');
    expect(message.text).toContain('We’ve charged £2.58');
    expect(message.text).toContain('View invoice: https://invoice.stripe.com/up');
    expect(message.text).toContain('December now includes 10,160 requests.');
  });

  it("doesn't read the account or Stripe again for an email already sent", async () => {
    docs.set('api_billing_emails/plan-evt_up', { kind: 'plan' });
    await expect(
      sendPlanChangeEmail(deps(), levelEvent('hobby_5k', 'hobby_15k', DEC_16), { retrieve })
    ).resolves.toBe('already-sent');
    expect(retrieve).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("falls back to the upgrade invoice's address", async () => {
    userEmail.mockResolvedValue(null);
    await sendPlanChangeEmail(deps(), levelEvent('hobby_5k', 'hobby_15k', DEC_16), { retrieve });
    expect(send.mock.calls[0]![0].to).toBe('billing@example.com');
  });

  it('reads an expanded latest invoice by its id', async () => {
    await sendPlanChangeEmail(
      deps(),
      levelEvent('hobby_5k', 'hobby_15k', DEC_16, { latest_invoice: { id: 'in_up' } }),
      { retrieve }
    );
    expect(retrieve).toHaveBeenCalledWith('in_up');
  });

  it("doesn't read an invoice for a deferred upgrade or a downgrade, or when there's none", async () => {
    // one event id throughout, so each send's marker is cleared before the next
    await sendPlanChangeEmail(deps(), levelEvent('hobby_15k', 'hobby_30k', DEC_30), { retrieve });
    docs.clear();
    await sendPlanChangeEmail(deps(), levelEvent('hobby_15k', 'hobby_5k', DEC_16), { retrieve });
    docs.clear();
    await sendPlanChangeEmail(
      deps(),
      levelEvent('hobby_5k', 'hobby_15k', DEC_16, { latest_invoice: null }),
      { retrieve }
    );
    expect(retrieve).not.toHaveBeenCalled();
    expect(send.mock.calls[0]![0].text).toContain('£1 will be added');
    expect(send.mock.calls[1]![0].text).toContain('taken off your next invoice');
  });

  it("quotes the new level's full allowance when the month has none recorded", async () => {
    docs.set('api_accounts/u1', { monthlyAllowance: { '2026-12': 'oops' } });
    await sendPlanChangeEmail(deps(), levelEvent('hobby_15k', 'hobby_5k', DEC_16), { retrieve });
    expect(send.mock.calls[0]![0].text).toContain('December now includes 5,000 requests.');
  });

  it('clamps a below-zero allowance to none', async () => {
    docs.set('api_accounts/u1', { monthlyAllowance: { '2026-12': -40 } });
    await sendPlanChangeEmail(deps(), levelEvent('hobby_15k', 'hobby_5k', DEC_16), { retrieve });
    expect(send.mock.calls[0]![0].text).toContain('December now includes 0 requests.');
  });

  it('sends nothing for a renewal or without a uid', async () => {
    const renewal = levelEvent('hobby_5k', 'hobby_5k', DEC_16);
    await expect(sendPlanChangeEmail(deps(), renewal, { retrieve })).resolves.toBeNull();
    const noUid = levelEvent('hobby_5k', 'hobby_15k', DEC_16);
    delete (noUid.data.object as { metadata: Record<string, string> }).metadata.uid;
    await expect(sendPlanChangeEmail(deps(), noUid, { retrieve })).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('renderPlanEnded', () => {
  it('says the plan moved to Free, the unpaid invoice is cancelled, and links the dashboard', () => {
    const { subject, text } = renderPlanEnded('hobby_15k', true);
    expect(subject).toBe('Your BenchmarkMyRole plan has moved to Free');
    expect(text).toContain('your Hobby, 15,000 requests a month plan');
    expect(text).toContain('won’t be charged');
    expect(text).toContain('requests start again on the 1st');
    expect(text).toContain('Go to your dashboard: https://www.benchmarkmyrole.com/dashboard');
  });

  it('names no level when the subscription had none', () => {
    expect(renderPlanEnded(null, true).text).toContain('your paid plan');
  });

  it('claims no cancelled invoice when none was voided', () => {
    const { text } = renderPlanEnded('hobby_15k', false);
    expect(text).not.toContain('cancelled');
    expect(text).toContain('Your API keys keep working');
  });
});

describe('sendPlanEndedEmail', () => {
  const ended = (metadata: Record<string, string>): Stripe.Subscription =>
    ({ id: 'sub_1', status: 'canceled', metadata }) as unknown as Stripe.Subscription;
  const retrieveInvoice = vi.fn(
    async () => ({ customer_email: 'billing@example.com', status: 'void' }) as Stripe.Invoice
  );
  const invoices = { retrieve: retrieveInvoice };
  // the account records the subscription that took it off a paid plan
  beforeEach(() => {
    docs.set('api_accounts/u1', { plan: 'free', lapsedSubscription: 'sub_1' });
  });

  it.each([
    ['a stray subscription', { lapsedSubscription: 'sub_other' }],
    ['an account that was already on Free', {}]
  ])('sends nothing for %s', async (_label, account) => {
    docs.set('api_accounts/u1', { plan: 'free', ...account });
    await expect(
      sendPlanEndedEmail(
        deps(),
        ended({ product: 'bmr_api', uid: 'u1', plan: 'team_50k' }),
        invoices
      )
    ).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends once per subscription, naming the level it had', async () => {
    const subscription = ended({ product: 'bmr_api', uid: 'u1', plan: 'team_50k' });
    await expect(sendPlanEndedEmail(deps(), subscription, invoices)).resolves.toBe('sent');
    await expect(sendPlanEndedEmail(deps(), subscription, invoices)).resolves.toBe('already-sent');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![1]).toBe('ended-sub_1');
    expect(send.mock.calls[0]![0].text).toContain('Team');
  });

  it("falls back to the latest invoice's address when the account has none", async () => {
    userEmail.mockResolvedValue(null);
    const subscription = {
      ...ended({ product: 'bmr_api', uid: 'u1', plan: 'team_50k' }),
      latest_invoice: 'in_1'
    } as Stripe.Subscription;
    await expect(sendPlanEndedEmail(deps(), subscription, invoices)).resolves.toBe('sent');
    expect(retrieveInvoice).toHaveBeenCalledWith('in_1');
    expect(send.mock.calls[0]![0].to).toBe('billing@example.com');
    expect(send.mock.calls[0]![0].text).toContain('cancelled the unpaid invoice');
  });

  it('asks Stripe nothing once the email is sent', async () => {
    const subscription = {
      ...ended({ product: 'bmr_api', uid: 'u1', plan: 'team_50k' }),
      latest_invoice: 'in_1'
    } as Stripe.Subscription;
    await sendPlanEndedEmail(deps(), subscription, invoices);
    retrieveInvoice.mockClear();
    await expect(sendPlanEndedEmail(deps(), subscription, invoices)).resolves.toBe('already-sent');
    expect(retrieveInvoice).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([
    { plan: 'free' },
    { plan: 'not-a-level' },
    { plan: 'constructor' },
    {}
  ])('names no level for metadata %o', async (metadata) => {
    await sendPlanEndedEmail(
      deps(),
      ended({ product: 'bmr_api', uid: 'u1', ...metadata }),
      invoices
    );
    expect(send.mock.calls[0]![0].text).toContain('your paid plan');
  });

  it('sends nothing without a uid', async () => {
    await expect(
      sendPlanEndedEmail(deps(), ended({ product: 'bmr_api' }), invoices)
    ).resolves.toBeNull();
    expect(send).not.toHaveBeenCalled();
  });
});
