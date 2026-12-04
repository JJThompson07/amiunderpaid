import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { endedByFailedPayment, endFailedSubscription } from '../failedPayment';

const sub = (status: string, reason: string | null = null): Stripe.Subscription =>
  ({ id: 'sub_1', status, cancellation_details: { reason } }) as unknown as Stripe.Subscription;

const retrieve = vi.fn();
const cancel = vi.fn();
const list = vi.fn();
const voidInvoice = vi.fn();
const stripe = {
  subscriptions: { retrieve, cancel },
  invoices: { list, voidInvoice }
} as unknown as Stripe;

beforeEach(() => {
  vi.clearAllMocks();
  list.mockResolvedValue({ data: [{ id: 'in_open' }] });
  cancel.mockResolvedValue(sub('canceled'));
  voidInvoice.mockResolvedValue({ id: 'in_open', status: 'void' });
});

describe('endedByFailedPayment', () => {
  it.each([
    [sub('unpaid'), true],
    [sub('canceled', 'payment_failed'), true],
    [sub('canceled', 'cancellation_requested'), false],
    [sub('canceled'), false],
    [sub('past_due'), false],
    [sub('active'), false]
  ])('%o → %s', (subscription, ended) => {
    expect(endedByFailedPayment(subscription)).toBe(ended);
  });
});

describe('endFailedSubscription', () => {
  it('cancels an unpaid subscription and voids its open invoices', async () => {
    retrieve.mockResolvedValue(sub('unpaid'));
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({ id: 'sub_1' });
    expect(cancel).toHaveBeenCalledWith('sub_1');
    expect(list).toHaveBeenCalledWith({ subscription: 'sub_1', status: 'open', limit: 100 });
    expect(voidInvoice).toHaveBeenCalledWith('in_open');
  });

  it('only voids the invoice of a subscription Stripe already cancelled', async () => {
    retrieve.mockResolvedValue(sub('canceled', 'payment_failed'));
    await endFailedSubscription(stripe, 'sub_1');
    expect(cancel).not.toHaveBeenCalled();
    expect(voidInvoice).toHaveBeenCalledWith('in_open');
  });

  it('leaves a subscription that has been paid since alone', async () => {
    retrieve.mockResolvedValue(sub('active'));
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toBeNull();
    expect(cancel).not.toHaveBeenCalled();
    expect(voidInvoice).not.toHaveBeenCalled();
  });

  it('carries on when another delivery cancelled it first', async () => {
    retrieve.mockResolvedValueOnce(sub('unpaid')).mockResolvedValueOnce(sub('canceled'));
    cancel.mockRejectedValue(new Error('resource_missing'));
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.not.toBeNull();
    expect(voidInvoice).toHaveBeenCalled();
  });

  it('throws when the cancel failed, so Stripe redelivers the event', async () => {
    retrieve.mockResolvedValue(sub('unpaid'));
    cancel.mockRejectedValue(new Error('stripe down'));
    await expect(endFailedSubscription(stripe, 'sub_1')).rejects.toThrow('stripe down');
    expect(voidInvoice).not.toHaveBeenCalled();
  });
});
