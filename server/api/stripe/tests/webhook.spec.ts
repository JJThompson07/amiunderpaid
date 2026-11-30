import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type WebhookHandler = (event: H3Event) => Promise<{ received: boolean }>;

// 1. Stub Globals
vi.stubGlobal('defineEventHandler', (fn: WebhookHandler) => fn);
const mockUseRuntimeConfig = vi.fn<
  () => { stripeSecretKey: string; stripeWebhookSecret: string; resendApiKey: string | undefined }
>(() => ({
  stripeSecretKey: 'sk_test_123',
  // cspell:disable-next-line
  stripeWebhookSecret: 'whsec_123',
  resendApiKey: 're_test_123'
}));
vi.stubGlobal('useRuntimeConfig', mockUseRuntimeConfig);
vi.stubGlobal('readRawBody', async () => 'raw_body_string');
vi.stubGlobal('getHeader', () => 'signature_123');
vi.stubGlobal(
  'createError',
  (err: { message: string; statusCode?: number }) => new Error(err.message)
);

// 2. Mock external dependencies
const {
  mockConstructEvent,
  mockTransaction,
  mockRunTransaction,
  mockSeenGet,
  mockCollection,
  mockDoc,
  mockUsersWhere,
  mockGetFirestore,
  mockRefundsCreate,
  mockSubscriptionsCancel,
  mockSubscriptionsRetrieve,
  mockInvoicePaymentsList,
  mockResendSend
} = vi.hoisted(() => {
  const mockCollection = vi.fn();
  const mockTransaction = {
    get: vi.fn(),
    getAll: vi.fn(),
    set: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn()
  };

  // Mirrors the real @google-cloud/firestore Transaction: get/getAll throw
  // once any write has been staged, since Firestore requires all reads
  // before all writes. This wraps mockTransaction (which tests configure
  // directly via mockResolvedValue/toHaveBeenCalledWith) rather than
  // replacing it, so an accidental write staged ahead of a read fails the
  // same way it would in production instead of passing silently.
  const READ_AFTER_WRITE_ERROR_MSG =
    'Firestore transactions require all reads to be executed before all writes.';
  const mockRunTransaction = vi.fn((callback) => {
    let hasStagedWrite = false;
    const t = {
      get: (
        ...args: Parameters<typeof mockTransaction.get>
      ): ReturnType<typeof mockTransaction.get> => {
        if (hasStagedWrite) {
          throw new Error(READ_AFTER_WRITE_ERROR_MSG);
        }
        return mockTransaction.get(...args);
      },
      getAll: (
        ...args: Parameters<typeof mockTransaction.getAll>
      ): ReturnType<typeof mockTransaction.getAll> => {
        if (hasStagedWrite) {
          throw new Error(READ_AFTER_WRITE_ERROR_MSG);
        }
        return mockTransaction.getAll(...args);
      },
      set: (
        ...args: Parameters<typeof mockTransaction.set>
      ): ReturnType<typeof mockTransaction.set> => {
        hasStagedWrite = true;
        return mockTransaction.set(...args);
      },
      create: (
        ...args: Parameters<typeof mockTransaction.create>
      ): ReturnType<typeof mockTransaction.create> => {
        hasStagedWrite = true;
        return mockTransaction.create(...args);
      },
      update: (
        ...args: Parameters<typeof mockTransaction.update>
      ): ReturnType<typeof mockTransaction.update> => {
        hasStagedWrite = true;
        return mockTransaction.update(...args);
      },
      delete: (
        ...args: Parameters<typeof mockTransaction.delete>
      ): ReturnType<typeof mockTransaction.delete> => {
        hasStagedWrite = true;
        return mockTransaction.delete(...args);
      }
    };
    return callback(t);
  });
  return {
    mockConstructEvent: vi.fn(),
    mockTransaction,
    mockRunTransaction,
    mockSeenGet: vi.fn(),
    mockCollection,
    mockDoc: vi.fn(),
    mockUsersWhere: vi.fn(() => 'USERS_QUERY'),
    mockGetFirestore: vi.fn(() => ({
      collection: mockCollection,
      runTransaction: mockRunTransaction
    })),
    mockRefundsCreate: vi.fn(),
    mockSubscriptionsCancel: vi.fn(),
    mockSubscriptionsRetrieve: vi.fn(),
    mockInvoicePaymentsList: vi.fn(),
    mockResendSend: vi.fn()
  };
});

vi.mock('stripe', () => {
  return {
    default: class Stripe {
      webhooks = { constructEvent: mockConstructEvent };
      refunds = { create: mockRefundsCreate };
      subscriptions = { cancel: mockSubscriptionsCancel, retrieve: mockSubscriptionsRetrieve };
      invoicePayments = { list: mockInvoicePaymentsList };
    }
  };
});

vi.mock('resend', () => {
  return {
    Resend: class Resend {
      emails = { send: mockResendSend };
    }
  };
});

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: mockGetFirestore,
  FieldValue: {
    serverTimestamp: vi.fn(() => 'TIMESTAMP'),
    arrayUnion: vi.fn((val) => `ARRAY_UNION(${val})`),
    arrayRemove: vi.fn((val) => `ARRAY_REMOVE(${val})`)
  }
}));

// The API branch (openspec api-keys-metering-billing): the real event filter, a spy for the
// account write (tested in server/utils/api/tests/billing.spec.ts)
const { mockApplyApiBillingEvent } = vi.hoisted(() => ({
  mockApplyApiBillingEvent: vi.fn()
}));
vi.mock('~~/server/utils/api/billing', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  applyApiBillingEvent: mockApplyApiBillingEvent
}));

function alreadyExistsError(): Error {
  const err = new Error('6 ALREADY_EXISTS: document already exists') as Error & {
    code: number;
  };
  err.code = 6;
  return err;
}

describe('Stripe Webhook', () => {
  let handler: WebhookHandler;

  beforeEach(async (): Promise<void> => {
    vi.clearAllMocks();
    mockUseRuntimeConfig.mockReturnValue({
      stripeSecretKey: 'sk_test_123',
      // cspell:disable-next-line
      stripeWebhookSecret: 'whsec_123',
      resendApiKey: 're_test_123'
    });
    const mod = await import('../webhook.post');
    handler = mod.default;

    // Default mocks
    mockConstructEvent.mockReturnValue({
      id: 'evt_123',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_123',
          mode: 'payment',
          payment_intent: 'pi_123',
          metadata: {
            userId: 'user_123',
            cart: '1:dev:1:2024-01~2024-02'
          }
        }
      }
    });

    mockCollection.mockImplementation((path) => {
      if (path === 'stripe_events') {
        return {
          doc: (): { get: typeof mockSeenGet } => ({ get: mockSeenGet })
        };
      }
      if (path === 'users') {
        return { doc: mockDoc, where: mockUsersWhere };
      }
      return { doc: mockDoc };
    });

    // Default to event not seen
    mockSeenGet.mockResolvedValue({ exists: false });

    // Default transaction mocks
    mockTransaction.get.mockResolvedValue({ data: () => ({ activeTerritories: [] }) });
    mockTransaction.getAll.mockResolvedValue([]);

    // Default to a successful refund
    mockRefundsCreate.mockResolvedValue({ id: 're_123' });
    mockSubscriptionsCancel.mockResolvedValue({ id: 'sub_123' });
    mockSubscriptionsRetrieve.mockResolvedValue({ latest_invoice: null });
    mockInvoicePaymentsList.mockResolvedValue({ data: [] });
  });

  it('throws error on invalid signature', async () => {
    mockConstructEvent.mockImplementationOnce(() => {
      throw new Error('Invalid sig');
    });
    const event = {} as unknown as H3Event;

    await expect(handler(event)).rejects.toThrow('Invalid signature');
  });

  it('skips processing if event was already fully processed', async () => {
    mockSeenGet.mockResolvedValueOnce({ exists: true });
    const event = {} as unknown as H3Event;

    const res = await handler(event);
    expect(res).toEqual({ received: true });
    expect(mockRunTransaction).not.toHaveBeenCalled();
  });

  it('returns 200 without erroring when a concurrent delivery wins the dedup race', async () => {
    // Simulates a second concurrent delivery whose transaction commit fails
    // because the first delivery's t.create() already claimed the marker.
    mockRunTransaction.mockRejectedValueOnce(alreadyExistsError());
    const event = {} as unknown as H3Event;

    const res = await handler(event);
    expect(res).toEqual({ received: true });
  });

  it('processes checkout session and updates user territories', async () => {
    const event = {} as unknown as H3Event;

    const res = await handler(event);

    expect(res).toEqual({ received: true });

    // It should have run the transaction
    expect(mockRunTransaction).toHaveBeenCalled();

    // It should create the dedup marker as part of the transaction
    expect(mockTransaction.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'checkout.session.completed',
        status: 'processing',
        processedAt: 'TIMESTAMP'
      })
    );

    // It should finalize the seen marker on success
    expect(mockTransaction.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        type: 'checkout.session.completed',
        processedAt: 'TIMESTAMP'
      }),
      { merge: true }
    );

    // No refund/alert should fire on a clean success
    expect(mockRefundsCreate).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('handles a one-off payment conflict by refunding and recording the outcome', async () => {
    // Setup a conflict: month already taken by someone else
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);

    const event = {} as unknown as H3Event;

    const res = await handler(event);

    // Stripe retries shouldn't be triggered
    expect(res).toEqual({ received: true });

    // The one-off payment should be refunded
    expect(mockRefundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_123' });
    expect(mockSubscriptionsCancel).not.toHaveBeenCalled();

    // Event should be marked as conflict
    expect(mockTransaction.set).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'conflict' }),
      { merge: true }
    );

    // Refund succeeded, so no alert email is needed
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('handles a subscription conflict by refunding the paid invoice and cancelling the subscription', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_sub_123',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_sub_123',
          mode: 'subscription',
          subscription: 'sub_123',
          metadata: {
            userId: 'user_123',
            cart: '1:dev:1:2024-01~2024-02'
          }
        }
      }
    });
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);
    mockSubscriptionsRetrieve.mockResolvedValueOnce({
      latest_invoice: { id: 'in_123', amount_paid: 10000 }
    });
    mockInvoicePaymentsList.mockResolvedValueOnce({
      data: [{ payment: { payment_intent: 'pi_sub_123' } }]
    });

    const event = {} as unknown as H3Event;

    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockSubscriptionsRetrieve).toHaveBeenCalledWith('sub_123', {
      expand: ['latest_invoice']
    });
    expect(mockInvoicePaymentsList).toHaveBeenCalledWith({ invoice: 'in_123' });
    expect(mockRefundsCreate).toHaveBeenCalledWith({ payment_intent: 'pi_sub_123' });
    expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_123');
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('cancels without refunding on a trialling subscription with nothing collected', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_sub_trial_123',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_sub_trial_123',
          mode: 'subscription',
          subscription: 'sub_trial_123',
          metadata: {
            userId: 'user_123',
            cart: '1:dev:1:2024-01~2024-02'
          }
        }
      }
    });
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);
    mockSubscriptionsRetrieve.mockResolvedValueOnce({
      latest_invoice: { id: 'in_trial_123', amount_paid: 0 }
    });

    const event = {} as unknown as H3Event;

    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockInvoicePaymentsList).not.toHaveBeenCalled();
    expect(mockRefundsCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionsCancel).toHaveBeenCalledWith('sub_trial_123');
    // Cancelling a trial that never charged anything is the correct outcome,
    // not a degraded one — no alert should fire.
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('sends an alert email when the automated refund itself fails', async () => {
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);
    mockRefundsCreate.mockRejectedValueOnce(new Error('charge already refunded'));

    const event = {} as unknown as H3Event;

    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'support@amiunderpaid.com',
        subject: expect.stringContaining('cs_123')
      })
    );
  });

  it('throws a 500 error on generic transaction failure', async () => {
    mockRunTransaction.mockRejectedValueOnce(new Error('Firebase is down'));

    const event = {} as unknown as H3Event;

    await expect(handler(event)).rejects.toThrow('Database fulfillment failed');
  });

  it('does not refund a purchase that succeeded on a retried transaction attempt', async () => {
    // Simulates Firestore internally re-invoking the transaction callback: the
    // first attempt hits a conflict, the second (retried) attempt succeeds
    // cleanly. Only the final attempt's outcome should drive refund behaviour.
    mockTransaction.getAll
      .mockResolvedValueOnce([
        {
          id: '1_dev',
          exists: true,
          data: (): { takenExclusiveMonths: Record<string, string> } => ({
            takenExclusiveMonths: { '2024-01': 'other_user' }
          })
        }
      ])
      .mockResolvedValueOnce([]);

    mockRunTransaction.mockImplementationOnce(async (callback) => {
      const makeAttempt = (): {
        get: (
          ...args: Parameters<typeof mockTransaction.get>
        ) => ReturnType<typeof mockTransaction.get>;
        getAll: (
          ...args: Parameters<typeof mockTransaction.getAll>
        ) => ReturnType<typeof mockTransaction.getAll>;
        set: (
          ...args: Parameters<typeof mockTransaction.set>
        ) => ReturnType<typeof mockTransaction.set>;
        create: (
          ...args: Parameters<typeof mockTransaction.create>
        ) => ReturnType<typeof mockTransaction.create>;
      } => {
        let hasStagedWrite = false;
        return {
          get: (
            ...args: Parameters<typeof mockTransaction.get>
          ): ReturnType<typeof mockTransaction.get> => {
            if (hasStagedWrite) {
              throw new Error('read after write');
            }
            return mockTransaction.get(...args);
          },
          getAll: (
            ...args: Parameters<typeof mockTransaction.getAll>
          ): ReturnType<typeof mockTransaction.getAll> => {
            if (hasStagedWrite) {
              throw new Error('read after write');
            }
            return mockTransaction.getAll(...args);
          },
          set: (
            ...args: Parameters<typeof mockTransaction.set>
          ): ReturnType<typeof mockTransaction.set> => {
            hasStagedWrite = true;
            return mockTransaction.set(...args);
          },
          create: (
            ...args: Parameters<typeof mockTransaction.create>
          ): ReturnType<typeof mockTransaction.create> => {
            hasStagedWrite = true;
            return mockTransaction.create(...args);
          }
        };
      };

      await callback(makeAttempt());
      return callback(makeAttempt());
    });

    const event = {} as unknown as H3Event;

    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockRefundsCreate).not.toHaveBeenCalled();
    expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
    expect(mockResendSend).not.toHaveBeenCalled();
  });

  it('returns received:true without running a transaction for event types it does not handle', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_other',
      type: 'payment_intent.succeeded',
      data: { object: {} }
    });

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockRunTransaction).not.toHaveBeenCalled();
  });

  it('returns a 500 when the session is missing required metadata', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_no_meta',
      type: 'checkout.session.completed',
      data: {
        object: { id: 'cs_no_meta', mode: 'payment', payment_intent: 'pi_no_meta', metadata: {} }
      }
    });

    const event = {} as unknown as H3Event;

    await expect(handler(event)).rejects.toThrow('Database fulfillment failed');
  });

  it('confirms a pending national grant from a national-only checkout with no cart metadata', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_national',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_national',
          mode: 'subscription',
          subscription: 'sub_national_123',
          metadata: { userId: 'user_123', cart: '', nationalCountry: 'UK' }
        }
      }
    });

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockTransaction.set).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        ukNationalStatus: 'active',
        stripeSubscriptionId: 'sub_national_123'
      }),
      { merge: true }
    );
  });

  it('strips any local target-country territories when confirming a national grant', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_national_wipe',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_national_wipe',
          mode: 'subscription',
          subscription: 'sub_national_wipe',
          metadata: { userId: 'user_123', cart: '', nationalCountry: 'UK' }
        }
      }
    });
    mockTransaction.get.mockResolvedValueOnce({
      data: () => ({
        activeTerritories: [
          { territoryId: 5, categoryValue: 'IT', isBasic: true, exclusiveMonths: [] }, // UK -- stripped
          { territoryId: 210, categoryValue: 'IT', isBasic: true, exclusiveMonths: [] } // USA -- kept
        ]
      })
    });

    const event = {} as unknown as H3Event;
    await handler(event);

    expect(mockTransaction.set).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        activeTerritories: [
          { territoryId: 210, categoryValue: 'IT', isBasic: true, exclusiveMonths: [] }
        ],
        ukNationalStatus: 'active'
      }),
      { merge: true }
    );
  });

  it('skips claim writes for a cart item with no basic flag and no exclusive months, defaulting an empty category code', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_sparse',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_sparse',
          mode: 'payment',
          payment_intent: 'pi_sparse',
          metadata: { userId: 'user_123', cart: '1:dev:1:2024-01,2::0:none' }
        }
      }
    });

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockRefundsCreate).not.toHaveBeenCalled();
  });

  it('merges an upgrade into an existing user territory instead of pushing a duplicate', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_upgrade',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_upgrade',
          mode: 'payment',
          payment_intent: 'pi_upgrade',
          metadata: { userId: 'user_123', cart: '1:dev:1:2024-01' }
        }
      }
    });
    mockTransaction.get.mockResolvedValueOnce({
      data: () => ({
        activeTerritories: [
          { territoryId: 1, categoryValue: 'dev', isBasic: false, exclusiveMonths: ['2024-03'] }
        ]
      })
    });

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockTransaction.set).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({
        activeTerritories: [
          {
            territoryId: 1,
            categoryValue: 'dev',
            isBasic: true,
            exclusiveMonths: ['2024-03', '2024-01']
          }
        ]
      }),
      { merge: true }
    );
  });

  it('alerts instead of refunding when a conflicting payment-mode session has no payment_intent to refund', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_no_pi',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_no_pi',
          mode: 'payment',
          metadata: { userId: 'user_123', cart: '1:dev:1:2024-01' }
        }
      }
    });
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockRefundsCreate).not.toHaveBeenCalled();
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('no payment_intent to refund') })
    );
  });

  it('alerts when a conflicting session is in neither payment nor subscription mode', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_setup',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_setup',
          mode: 'setup',
          metadata: { userId: 'user_123', cart: '1:dev:1:2024-01' }
        }
      }
    });
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('no payment_intent or subscription to refund/cancel')
      })
    );
  });

  it('alerts when a paid invoice has no resolvable invoice payment to refund', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_unresolvable',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_unresolvable',
          mode: 'subscription',
          subscription: 'sub_unresolvable',
          metadata: { userId: 'user_123', cart: '1:dev:1:2024-01' }
        }
      }
    });
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);
    mockSubscriptionsRetrieve.mockResolvedValueOnce({
      latest_invoice: { id: 'in_unresolvable', amount_paid: 5000 }
    });
    mockInvoicePaymentsList.mockResolvedValueOnce({ data: [] });

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockSubscriptionsCancel).not.toHaveBeenCalled();
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('no resolvable invoice payment')
      })
    );
  });

  it('does not send an alert email when RESEND_API_KEY is not configured, only logs', async () => {
    mockUseRuntimeConfig.mockReturnValue({
      stripeSecretKey: 'sk_test_123',
      // cspell:disable-next-line
      stripeWebhookSecret: 'whsec_123',
      resendApiKey: undefined
    });
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);
    mockRefundsCreate.mockRejectedValueOnce(new Error('refund also failed'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockResendSend).not.toHaveBeenCalled();
    expect(consoleSpy).toHaveBeenCalledWith(
      expect.stringContaining('No RESEND_API_KEY configured')
    );
    consoleSpy.mockRestore();
  });

  it('stringifies a non-Error refund rejection in the alert email body', async () => {
    mockTransaction.getAll.mockResolvedValueOnce([
      {
        id: '1_dev',
        exists: true,
        data: (): { takenExclusiveMonths: Record<string, string> } => ({
          takenExclusiveMonths: { '2024-01': 'other_user' }
        })
      }
    ]);
    mockRefundsCreate.mockRejectedValueOnce('rate limited by Stripe');

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockResendSend).toHaveBeenCalledWith(
      expect.objectContaining({ text: expect.stringContaining('rate limited by Stripe') })
    );
  });

  it('treats a non-Error thrown value as not an already-exists error and returns a 500', async () => {
    mockRunTransaction.mockRejectedValueOnce('boom');

    const event = {} as unknown as H3Event;

    await expect(handler(event)).rejects.toThrow('Database fulfillment failed');
  });

  it('records stripeSubscriptionId on the user profile after a clean subscription checkout', async () => {
    mockConstructEvent.mockReturnValueOnce({
      id: 'evt_clean_sub',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_clean_sub',
          mode: 'subscription',
          subscription: 'sub_clean_123',
          metadata: { userId: 'user_123', cart: '1:dev:1:2024-01' }
        }
      }
    });

    const event = {} as unknown as H3Event;
    const res = await handler(event);

    expect(res).toEqual({ received: true });
    expect(mockTransaction.set).toHaveBeenCalledWith(
      undefined,
      expect.objectContaining({ stripeSubscriptionId: 'sub_clean_123' }),
      { merge: true }
    );
  });

  describe('customer.subscription.deleted', () => {
    const deletedSubEvent = {
      id: 'evt_sub_deleted',
      type: 'customer.subscription.deleted',
      data: { object: { id: 'sub_dead_123' } }
    };

    it('clears stripeSubscriptionId, national flags, and activeTerritories for the matching user', async () => {
      mockConstructEvent.mockReturnValueOnce(deletedSubEvent);
      const userRef = { id: 'user_123' };
      mockTransaction.get.mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'user_123',
            ref: userRef,
            data: (): { activeTerritories: unknown[] } => ({ activeTerritories: [] })
          }
        ]
      });
      // No basic territories, so basicClaimRefs is empty and getAll() is
      // never called -- deliberately not stubbed here.

      const event = {} as unknown as H3Event;
      const res = await handler(event);

      expect(res).toEqual({ received: true });
      expect(mockTransaction.getAll).not.toHaveBeenCalled();
      expect(mockUsersWhere).toHaveBeenCalledWith('stripeSubscriptionId', '==', 'sub_dead_123');
      expect(mockTransaction.set).toHaveBeenCalledWith(
        userRef,
        expect.objectContaining({
          stripeSubscriptionId: null,
          ukNationalStatus: null,
          usaNationalStatus: null,
          activeTerritories: []
        }),
        { merge: true }
      );
    });

    it('is a no-op that still records the dedup marker when no user matches the subscription id', async () => {
      mockConstructEvent.mockReturnValueOnce(deletedSubEvent);
      mockTransaction.get.mockResolvedValueOnce({ empty: true, docs: [] });

      const event = {} as unknown as H3Event;
      const res = await handler(event);

      expect(res).toEqual({ received: true });
      expect(mockTransaction.getAll).not.toHaveBeenCalled();
      expect(mockTransaction.create).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ outcome: 'no-matching-user' })
      );
      expect(mockTransaction.set).not.toHaveBeenCalled();
    });

    it("surgically removes only this user's basic ownership when other owners remain on the claim doc", async () => {
      mockConstructEvent.mockReturnValueOnce(deletedSubEvent);
      const userRef = { id: 'user_123' };
      mockTransaction.get.mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'user_123',
            ref: userRef,
            data: (): {
              activeTerritories: {
                territoryId: number;
                categoryValue: string;
                isBasic: boolean;
                exclusiveMonths: string[];
              }[];
            } => ({
              activeTerritories: [
                { territoryId: 5, categoryValue: 'IT', isBasic: true, exclusiveMonths: [] }
              ]
            })
          }
        ]
      });
      mockTransaction.getAll.mockResolvedValueOnce([
        {
          exists: true,
          data: (): { basicOwners: string[] } => ({ basicOwners: ['user_123', 'other_user'] })
        }
      ]);

      const event = {} as unknown as H3Event;
      await handler(event);

      expect(mockTransaction.update).toHaveBeenCalledWith(undefined, {
        basicOwners: 'ARRAY_REMOVE(user_123)'
      });
      expect(mockTransaction.delete).not.toHaveBeenCalled();
    });

    it('deletes the claim doc when this user was its only basic owner and no exclusive months remain', async () => {
      mockConstructEvent.mockReturnValueOnce(deletedSubEvent);
      const userRef = { id: 'user_123' };
      mockTransaction.get.mockResolvedValueOnce({
        empty: false,
        docs: [
          {
            id: 'user_123',
            ref: userRef,
            data: (): {
              activeTerritories: {
                territoryId: number;
                categoryValue: string;
                isBasic: boolean;
                exclusiveMonths: string[];
              }[];
            } => ({
              activeTerritories: [
                { territoryId: 5, categoryValue: 'IT', isBasic: true, exclusiveMonths: [] }
              ]
            })
          }
        ]
      });
      mockTransaction.getAll.mockResolvedValueOnce([
        { exists: true, data: (): { basicOwners: string[] } => ({ basicOwners: ['user_123'] }) }
      ]);

      const event = {} as unknown as H3Event;
      await handler(event);

      expect(mockTransaction.delete).toHaveBeenCalled();
      expect(mockTransaction.update).not.toHaveBeenCalled();
    });

    it('returns 200 without erroring when a concurrent delivery wins the dedup race', async () => {
      mockConstructEvent.mockReturnValueOnce(deletedSubEvent);
      mockRunTransaction.mockRejectedValueOnce(alreadyExistsError());

      const event = {} as unknown as H3Event;
      const res = await handler(event);

      expect(res).toEqual({ received: true });
    });

    it('throws a 500 on a generic transaction failure', async () => {
      mockConstructEvent.mockReturnValueOnce(deletedSubEvent);
      mockRunTransaction.mockRejectedValueOnce(new Error('Firebase is down'));

      const event = {} as unknown as H3Event;

      await expect(handler(event)).rejects.toThrow('Database fulfillment failed');
    });

    it('skips processing if the event was already fully processed', async () => {
      mockConstructEvent.mockReturnValueOnce(deletedSubEvent);
      mockSeenGet.mockResolvedValueOnce({ exists: true });

      const event = {} as unknown as H3Event;
      const res = await handler(event);

      expect(res).toEqual({ received: true });
      expect(mockRunTransaction).not.toHaveBeenCalled();
    });
  });

  describe('BenchmarkMyRole API events', () => {
    it.each([
      ['checkout.session.completed', { id: 'cs_api', metadata: { product: 'bmr_api', uid: 'u1' } }],
      ['customer.subscription.updated', { id: 'sub_api', metadata: { product: 'bmr_api' } }],
      ['customer.subscription.deleted', { id: 'sub_api', metadata: { product: 'bmr_api' } }]
    ])('hands %s to the API branch and touches no territory collection', async (type, object) => {
      const stripeEvent = { id: 'evt_api', type, data: { object } };
      mockConstructEvent.mockReturnValue(stripeEvent);
      mockApplyApiBillingEvent.mockResolvedValue('applied');

      await expect(handler({} as H3Event)).resolves.toEqual({ received: true });

      expect(mockApplyApiBillingEvent).toHaveBeenCalledWith(stripeEvent, {
        db: expect.anything()
      });
      expect(mockCollection).not.toHaveBeenCalledWith('users');
      expect(mockCollection).not.toHaveBeenCalledWith('territory_category_owners');
      expect(mockRunTransaction).not.toHaveBeenCalled();
    });

    it('leaves territory events to the territory branches', async () => {
      mockSeenGet.mockResolvedValue({ exists: true });
      await handler({} as H3Event);
      expect(mockApplyApiBillingEvent).not.toHaveBeenCalled();
    });

    it('leaves a subscription deletion without the API product to the territory branch', async () => {
      mockConstructEvent.mockReturnValue({
        id: 'evt_t',
        type: 'customer.subscription.deleted',
        data: { object: { id: 'sub_t', metadata: {} } }
      });
      mockSeenGet.mockResolvedValue({ exists: true });
      await handler({} as H3Event);
      expect(mockApplyApiBillingEvent).not.toHaveBeenCalled();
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
});
