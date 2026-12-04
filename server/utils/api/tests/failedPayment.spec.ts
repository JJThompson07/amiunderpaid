import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import {
  endedByFailedPayment,
  endFailedSubscription,
  FAILED_PAYMENT_COMMENT,
  REPLACED_AT_CHECKOUT_COMMENT
} from '../failedPayment';

const sub = (
  status: string,
  reason: string | null = null,
  comment: string | null = null
): Stripe.Subscription =>
  ({
    id: 'sub_1',
    status,
    cancellation_details: { reason, comment }
  }) as unknown as Stripe.Subscription;

const retrieve = vi.fn();
const cancel = vi.fn();
const list = vi.fn();
const voidInvoice = vi.fn();
const invoiceRetrieve = vi.fn();
const del = vi.fn();
const stripe = {
  subscriptions: { retrieve, cancel },
  invoices: { list, voidInvoice, retrieve: invoiceRetrieve, del }
} as unknown as Stripe;

beforeEach(() => {
  vi.clearAllMocks();
  list.mockImplementation(async ({ status }: { status: string }) => ({
    data: status === 'open' ? [{ id: 'in_open' }] : []
  }));
  cancel.mockResolvedValue(sub('canceled'));
  voidInvoice.mockResolvedValue({ id: 'in_open', status: 'void' });
  del.mockResolvedValue({ id: 'in_draft', deleted: true });
});

describe('endedByFailedPayment', () => {
  it.each([
    [sub('unpaid'), true],
    [sub('canceled', 'payment_failed'), true],
    [sub('canceled', 'cancellation_requested'), false],
    [sub('canceled', 'cancellation_requested', FAILED_PAYMENT_COMMENT), true],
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
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({
      ended: true,
      latest: { id: 'sub_1' }
    });
    expect(cancel).toHaveBeenCalledWith('sub_1', {
      cancellation_details: { comment: FAILED_PAYMENT_COMMENT }
    });
    expect(list).toHaveBeenCalledWith({ subscription: 'sub_1', status: 'open', limit: 100 });
    expect(list).toHaveBeenCalledWith({
      subscription: 'sub_1',
      status: 'uncollectible',
      limit: 100
    });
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
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({
      ended: false,
      latest: { status: 'active' }
    });
    expect(cancel).not.toHaveBeenCalled();
    expect(voidInvoice).not.toHaveBeenCalled();
  });

  it('voids an invoice Stripe marked uncollectible, which can still be paid', async () => {
    retrieve.mockResolvedValue(sub('canceled', 'payment_failed'));
    list.mockImplementation(async ({ status }: { status: string }) => ({
      data: status === 'uncollectible' ? [{ id: 'in_unc' }] : []
    }));
    await endFailedSubscription(stripe, 'sub_1');
    expect(voidInvoice).toHaveBeenCalledWith('in_unc');
  });

  it('finishes on a redelivery after its own cancel, when the void failed first time', async () => {
    retrieve.mockResolvedValue(sub('canceled', 'cancellation_requested', FAILED_PAYMENT_COMMENT));
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({ ended: true });
    expect(cancel).not.toHaveBeenCalled();
    expect(voidInvoice).toHaveBeenCalledWith('in_open');
  });

  it('carries on when another delivery cancelled it first', async () => {
    retrieve
      .mockResolvedValueOnce(sub('unpaid'))
      .mockResolvedValueOnce(sub('canceled', 'cancellation_requested', FAILED_PAYMENT_COMMENT));
    cancel.mockRejectedValue(new Error('resource_missing'));
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({ ended: true });
    expect(voidInvoice).toHaveBeenCalled();
  });

  it('cancels with the comment it is given', async () => {
    retrieve.mockResolvedValue(sub('unpaid'));
    await endFailedSubscription(stripe, 'sub_1', { comment: REPLACED_AT_CHECKOUT_COMMENT });
    expect(cancel).toHaveBeenCalledWith('sub_1', {
      cancellation_details: { comment: REPLACED_AT_CHECKOUT_COMMENT }
    });
  });

  it('carries on when a concurrent run voided the invoice first', async () => {
    retrieve.mockResolvedValue(sub('canceled', 'payment_failed'));
    voidInvoice.mockRejectedValue(new Error('already void'));
    invoiceRetrieve.mockResolvedValue({ id: 'in_open', status: 'void' });
    await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({ ended: true });
  });

  describe('a draft final invoice', () => {
    beforeEach(() => {
      retrieve.mockResolvedValue(sub('canceled', 'payment_failed'));
      list.mockImplementation(async ({ status }: { status: string }) => ({
        data: status === 'draft' ? [{ id: 'in_draft' }] : []
      }));
    });

    it('deletes it, so the written-off overage is never charged', async () => {
      await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({ ended: true });
      expect(list).toHaveBeenCalledWith({ subscription: 'sub_1', status: 'draft', limit: 100 });
      expect(del).toHaveBeenCalledWith('in_draft');
      expect(voidInvoice).not.toHaveBeenCalled();
    });

    it.each([
      [
        'a concurrent run deleted it',
        (): void => {
          invoiceRetrieve.mockRejectedValue({ code: 'resource_missing' });
        }
      ],
      [
        'a concurrent run voided it',
        (): void => {
          invoiceRetrieve.mockResolvedValue({ status: 'void' });
        }
      ]
    ])('carries on when %s', async (_label, arrange) => {
      del.mockRejectedValue(new Error('no such draft'));
      arrange();
      await expect(endFailedSubscription(stripe, 'sub_1')).resolves.toMatchObject({ ended: true });
    });

    it.each([
      [
        'it was finalized since',
        (): void => {
          invoiceRetrieve.mockResolvedValue({ status: 'open' });
        }
      ],
      [
        'the check fails too',
        (): void => {
          invoiceRetrieve.mockRejectedValue(new Error('rate limited'));
        }
      ]
    ])("throws the delete's error when %s, so Stripe redelivers", async (_label, arrange) => {
      del.mockRejectedValue(new Error('stripe down'));
      arrange();
      await expect(endFailedSubscription(stripe, 'sub_1')).rejects.toThrow('stripe down');
    });
  });

  it("throws the void's error when the invoice is still unpaid", async () => {
    retrieve.mockResolvedValue(sub('canceled', 'payment_failed'));
    voidInvoice.mockRejectedValue(new Error('stripe down'));
    invoiceRetrieve.mockRejectedValue(new Error('rate limited'));
    await expect(endFailedSubscription(stripe, 'sub_1')).rejects.toThrow('stripe down');
  });

  it("throws the cancel's own error when the check after it fails too", async () => {
    retrieve.mockResolvedValueOnce(sub('unpaid')).mockRejectedValueOnce(new Error('rate limited'));
    cancel.mockRejectedValue(new Error('stripe down'));
    await expect(endFailedSubscription(stripe, 'sub_1')).rejects.toThrow('stripe down');
  });

  it('throws when the cancel failed, so Stripe redelivers the event', async () => {
    retrieve.mockResolvedValue(sub('unpaid'));
    cancel.mockRejectedValue(new Error('stripe down'));
    await expect(endFailedSubscription(stripe, 'sub_1')).rejects.toThrow('stripe down');
    expect(voidInvoice).not.toHaveBeenCalled();
  });
});
