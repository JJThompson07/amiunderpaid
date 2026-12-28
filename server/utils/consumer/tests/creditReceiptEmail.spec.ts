import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';

vi.mock('firebase-admin/auth', () => ({ getAuth: (): object => ({}) }));

const {
  CONSUMER_CREDIT_RECEIPTS_COLLECTION,
  CREDIT_RECEIPT_REPLY_TO,
  renderCreditReceipt,
  sendCreditReceiptEmail
} = await import('../creditReceiptEmail');

const PAID_AT = Date.UTC(2026, 11, 23, 9, 30);
const RECEIPT = {
  sessionId: 'cs_test_1',
  uid: 'u1',
  credits: 100,
  currency: 'GBP' as const,
  priceMinor: 1000,
  taxMinor: null,
  paidAt: PAID_AT,
  balanceAfter: 110,
  displayName: 'Sam'
};

const fakeDb = (
  markers: Record<string, Record<string, unknown>> = {}
): { db: Firestore; markers: typeof markers; paths: string[] } => {
  const paths: string[] = [];
  const db = {
    collection: (name: string) => ({
      doc: (id: string): object => {
        paths.push(`${name}/${id}`);
        return {
          get: async (): Promise<object> => ({ exists: id in markers }),
          set: async (data: Record<string, unknown>): Promise<void> => {
            markers[id] = data;
          }
        };
      }
    })
  } as unknown as Firestore;
  return { db, markers, paths };
};

describe('renderCreditReceipt', () => {
  it('lists the bundle, price, date and balance, with no VAT line, and the refund date', () => {
    const message = renderCreditReceipt(RECEIPT);
    expect(message.subject).toBe('Your receipt: 100 credits');
    expect(message.text).toMatch(
      /^Hi Sam,\n\nThanks for your purchase\. Your credits are ready to use\./
    );
    expect(message.replyTo).toBe(CREDIT_RECEIPT_REPLY_TO);
    expect(message.text).toContain('Bought: 100 credits');
    expect(message.text).toContain('Paid: £10.00');
    expect(message.text).toContain('Date: 23 Dec 2026');
    expect(message.text).toContain('Your balance: 110 credits');
    // 14 days after the purchase
    expect(message.text).toContain(
      "Credits never expire. If you don't use any of these credits, you can ask for a refund until 6 Jan 2027 by replying to this email."
    );
    expect(message.text).toContain(
      'See your credits: https://www.amiunderpaid.co.uk/account/credits'
    );
    expect(message.text).not.toMatch(/VAT/i);
    expect(message.html).toContain('amiunderpaid-logo.png');
    expect(message.html).toContain('£10.00');
    expect(message.html).not.toMatch(/VAT/i);
  });

  it('greets without a name when the account has none, and escapes one in the HTML', () => {
    expect(renderCreditReceipt({ ...RECEIPT, displayName: null }).text).toMatch(/^Hi,\n/);
    expect(renderCreditReceipt({ ...RECEIPT, displayName: '<b>Sam</b>' }).html).toContain(
      'Hi &lt;b&gt;Sam&lt;/b&gt;,'
    );
  });

  it('prices the smaller bundle in pounds and pence', () => {
    expect(renderCreditReceipt({ ...RECEIPT, credits: 30, priceMinor: 500 }).text).toContain(
      'Paid: £5.00'
    );
  });

  it('prices a dollar purchase in dollars, with US dates and the US site (openspec us-credits)', () => {
    const message = renderCreditReceipt({
      ...RECEIPT,
      credits: 30,
      currency: 'USD',
      priceMinor: 699,
      taxMinor: null
    });
    expect(message.text).toContain('Paid: $6.99');
    expect(message.text).toContain('Date: Dec 23, 2026');
    expect(message.text).toContain('until Jan 6, 2027');
    expect(message.text).toContain(
      'See your credits: https://www.amiunderpaid.com/account/credits'
    );
    expect(message.text).not.toMatch(/Subtotal|Sales tax|VAT/);
  });

  it('shows the subtotal and sales tax only when tax was charged', () => {
    const message = renderCreditReceipt({
      ...RECEIPT,
      credits: 30,
      currency: 'USD',
      priceMinor: 699,
      taxMinor: 58
    });
    expect(message.text).toContain(
      'Bought: 30 credits\nSubtotal: $6.99\nSales tax: $0.58\nPaid: $7.57'
    );
    expect(message.html).toContain('$0.58');
    expect(renderCreditReceipt({ ...RECEIPT, taxMinor: 0 }).text).not.toMatch(/Subtotal|Sales tax/);
  });
});

describe('sendCreditReceiptEmail', () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  afterEach(() => errors.mockClear());
  const now = (): number => PAID_AT + 1000;

  it('sends once from the account address, keyed on the session, and records it', async () => {
    const { db, markers, paths } = fakeDb();
    const send = vi.fn(async () => undefined);
    await expect(
      sendCreditReceiptEmail({ db, send, now }, RECEIPT, 'sam@example.com')
    ).resolves.toBe('sent');
    expect(paths).toEqual([`${CONSUMER_CREDIT_RECEIPTS_COLLECTION}/cs_test_1`]);
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'Am I Underpaid <account@amiunderpaid.com>',
        to: 'sam@example.com',
        replyTo: 'support@amiunderpaid.com'
      }),
      'consumer-credit-receipt-cs_test_1'
    );
    // the marker never holds the address
    expect(markers.cs_test_1).toEqual({
      uid: 'u1',
      sentAt: new Date(PAID_AT + 1000).toISOString()
    });
  });

  it('sends nothing again for a session already sent', async () => {
    const { db } = fakeDb({ cs_test_1: { uid: 'u1' } });
    const send = vi.fn();
    await expect(
      sendCreditReceiptEmail({ db, send, now }, RECEIPT, 'sam@example.com')
    ).resolves.toBe('already-sent');
    expect(send).not.toHaveBeenCalled();
  });

  it('logs and skips with no Resend key or no address, recording nothing', async () => {
    const noKey = fakeDb();
    await expect(
      sendCreditReceiptEmail({ db: noKey.db, send: null, now }, RECEIPT, 'sam@example.com')
    ).resolves.toBe('no-sender');
    const noAddress = fakeDb();
    const send = vi.fn();
    await expect(
      sendCreditReceiptEmail({ db: noAddress.db, send, now }, RECEIPT, null)
    ).resolves.toBe('no-recipient');
    expect(send).not.toHaveBeenCalled();
    expect(noKey.markers).toEqual({});
    expect(noAddress.markers).toEqual({});
    expect(errors).toHaveBeenCalledTimes(2);
    expect(String(errors.mock.calls)).not.toContain('sam@example.com');
  });

  it('throws a redacted error when sending fails, recording nothing so a retry sends it', async () => {
    const { db, markers } = fakeDb();
    const send = vi.fn(async () => {
      throw new Error('Email failed: https://api.example.test/?api_key=re_secret123');
    });
    const failure = await sendCreditReceiptEmail(
      { db, send, now },
      RECEIPT,
      'sam@example.com'
    ).catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).not.toContain('re_secret123');
    expect(markers).toEqual({});
    const nonError = fakeDb();
    await expect(
      sendCreditReceiptEmail(
        {
          db: nonError.db,
          send: vi.fn(async () => {
            throw 'plain failure';
          }),
          now
        },
        RECEIPT,
        'sam@example.com'
      )
    ).rejects.toThrow('plain failure');
  });
});
