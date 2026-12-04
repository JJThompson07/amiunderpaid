import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const send = vi.fn();
vi.mock('resend', () => ({
  Resend: vi.fn(function () {
    return { emails: { send } };
  })
}));

const { containDuplicateSubscription, resendAlert } = await import('../duplicateSubscription');

const cancel = vi.fn();
const invoicesList = vi.fn();
const refundsCreate = vi.fn();
const itemsList = vi.fn();
const itemsDel = vi.fn();
const stripe = {
  subscriptions: { cancel },
  invoices: { list: invoicesList },
  invoiceItems: { list: itemsList, del: itemsDel },
  refunds: { create: refundsCreate }
} as unknown as Stripe;
const pendingItem = (id: string, subscription: string): unknown => ({
  id,
  parent: { type: 'subscription_details', subscription_details: { subscription } }
});

const found = { uid: 'u1', kept: 'sub_first', duplicate: 'sub_dup' };

const paid = (paymentIntent: string): unknown => ({
  status: 'paid',
  payment: { type: 'payment_intent', payment_intent: paymentIntent }
});
const firstInvoice = (payments: unknown[]): unknown => ({
  data: [
    { billing_reason: 'subscription_cycle', payments: { data: [paid('pi_later')] } },
    { billing_reason: 'subscription_create', payments: { data: payments } }
  ]
});

const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  cancel.mockResolvedValue({ id: 'sub_dup', status: 'canceled', customer: 'cus_1' });
  itemsList.mockResolvedValue({ data: [] });
  invoicesList.mockResolvedValue(firstInvoice([paid('pi_1')]));
  refundsCreate.mockResolvedValue({ id: 're_1' });
});

describe('containDuplicateSubscription', () => {
  it('cancels the duplicate and refunds its first payment, each once', async () => {
    const alert = vi.fn();
    const result = await containDuplicateSubscription(stripe, found, alert);
    expect(result).toEqual({ cancelled: true, refunds: ['re_1'], removedItems: [], failures: [] });
    expect(cancel).toHaveBeenCalledWith(
      'sub_dup',
      {},
      { idempotencyKey: 'bmr-duplicate-cancel-sub_dup' }
    );
    expect(invoicesList).toHaveBeenCalledWith({
      subscription: 'sub_dup',
      limit: 100,
      expand: ['data.payments']
    });
    // only the first invoice's payment, never a later one
    expect(refundsCreate).toHaveBeenCalledTimes(1);
    expect(refundsCreate).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_1',
        metadata: { reason: 'duplicate-subscription', subscription: 'sub_dup' }
      },
      { idempotencyKey: 'bmr-duplicate-refund-pi_1' }
    );
    expect(alert).toHaveBeenCalledWith(
      'Duplicate API subscription cancelled and refunded',
      expect.stringContaining('Refunded in full: re_1')
    );
    expect(alert.mock.calls[0]![1]).toContain('Kept: sub_first');
  });

  it('refunds an expanded payment intent too, and skips unpaid entries', async () => {
    invoicesList.mockResolvedValue(
      firstInvoice([
        { status: 'open', payment: { type: 'payment_intent', payment_intent: 'pi_open' } },
        { status: 'paid', payment: { type: 'charge', charge: 'ch_1' } },
        { status: 'paid', payment: { type: 'payment_intent', payment_intent: { id: 'pi_2' } } }
      ])
    );
    const result = await containDuplicateSubscription(stripe, found, vi.fn());
    expect(result.refunds).toEqual(['re_1']);
    expect(refundsCreate.mock.calls[0]![0]).toMatchObject({ payment_intent: 'pi_2' });
  });

  it('only cancels when the first invoice charged nothing (a deferred £1 minimum)', async () => {
    invoicesList.mockResolvedValue(firstInvoice([]));
    const alert = vi.fn();
    const result = await containDuplicateSubscription(stripe, found, alert);
    expect(result).toEqual({ cancelled: true, refunds: [], removedItems: [], failures: [] });
    expect(refundsCreate).not.toHaveBeenCalled();
    expect(alert.mock.calls[0]![0]).toBe('Duplicate API subscription cancelled');
    expect(alert.mock.calls[0]![1]).toContain('Refunds: none made');
  });

  it('still refunds and alerts when the cancel fails, with the key redacted', async () => {
    cancel.mockRejectedValue(
      new Error('Request failed: https://api.stripe.com/x?api_key=sk_live_secret')
    );
    const alert = vi.fn();
    const result = await containDuplicateSubscription(stripe, found, alert);
    expect(result.cancelled).toBe(false);
    expect(result.refunds).toEqual(['re_1']);
    expect(alert).toHaveBeenCalledWith(
      'Duplicate API subscription needs action',
      expect.any(String)
    );
    const text = alert.mock.calls[0]![1] as string;
    expect(text).toContain('NOT cancelled');
    expect(text).toContain('cancel:');
    expect(text).not.toContain('sk_live_secret');
  });

  it('alerts without throwing when the refund fails', async () => {
    refundsCreate.mockRejectedValue(new Error('card_declined'));
    const alert = vi.fn();
    const result = await containDuplicateSubscription(stripe, found, alert);
    expect(result).toMatchObject({ cancelled: true, refunds: [] });
    expect(result.failures).toEqual(['refund: card_declined']);
    expect(alert.mock.calls[0]![0]).toBe('Duplicate API subscription needs action');
  });

  it("removes the duplicate's own pending invoice items, and no others", async () => {
    itemsList.mockResolvedValue({
      data: [
        pendingItem('ii_min', 'sub_dup'),
        pendingItem('ii_other', 'sub_first'),
        { id: 'ii_loose', parent: null }
      ]
    });
    const alert = vi.fn();
    const result = await containDuplicateSubscription(stripe, found, alert);
    expect(itemsList).toHaveBeenCalledWith({ customer: 'cus_1', pending: true, limit: 100 });
    expect(itemsDel.mock.calls).toEqual([['ii_min']]);
    expect(result.removedItems).toEqual(['ii_min']);
    expect(alert.mock.calls[0]![1]).toContain('Pending invoice items removed: ii_min');
  });

  it('reports a failed cleanup and still refunds', async () => {
    itemsList.mockRejectedValue(new Error('rate limited'));
    const alert = vi.fn();
    const result = await containDuplicateSubscription(stripe, found, alert);
    expect(result).toMatchObject({ cancelled: true, refunds: ['re_1'] });
    expect(result.failures).toEqual(['remove pending items: rate limited']);
    expect(alert.mock.calls[0]![0]).toBe('Duplicate API subscription needs action');
  });

  it('skips the cleanup when the cancelled subscription has no customer', async () => {
    cancel.mockResolvedValue({ id: 'sub_dup', status: 'canceled', customer: null });
    await containDuplicateSubscription(stripe, found, vi.fn());
    expect(itemsList).not.toHaveBeenCalled();
  });

  it('says the kept subscription is unknown when the account has none recorded', async () => {
    const alert = vi.fn();
    await containDuplicateSubscription(stripe, { ...found, kept: null }, alert);
    expect(alert.mock.calls[0]![1]).toContain('Kept: unknown');
  });
});

describe('resendAlert', () => {
  it('emails support', async () => {
    send.mockResolvedValue({ data: { id: 'e1' }, error: null });
    await resendAlert('re_key')('Subject', 'Body');
    expect(send).toHaveBeenCalledWith({
      from: 'alerts@amiunderpaid.com',
      to: 'support@amiunderpaid.com',
      subject: 'Subject',
      text: 'Body'
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('logs the alert when Resend answers with an error, instead of throwing', async () => {
    send.mockResolvedValue({ data: null, error: { message: 'domain not verified' } });
    await expect(resendAlert('re_key')('Subject', 'Body')).resolves.toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('domain not verified'));
  });

  it('logs the alert when sending throws', async () => {
    send.mockRejectedValue(new Error('network down'));
    await resendAlert('re_key')('Subject', 'Body');
    expect(error).toHaveBeenCalledWith(expect.stringContaining('network down'));
  });

  it('logs the alert when there is no key', async () => {
    await resendAlert(undefined)('Subject', 'Body');
    expect(send).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('no Resend key'));
  });
});
