/**
 * Am I Underpaid credits on the server (openspec credits, design §1, §4, §5): the balance on
 * `consumer_accounts/{uid}` and its append-only `credit_ledger`. Every balance change is written in
 * the same transaction as its ledger entry, with every read first, so the two can't drift. Ids are
 * deterministic where a retry could repeat a write: `welcome`, `purchase_{sessionId}`,
 * `refund_{refundId}`, and handled Stripe events in `consumer_stripe_events/{eventId}`. A spend's
 * id is made once per request, before its transaction, so a retried transaction can't spend twice.
 */
import type Stripe from 'stripe';
import type { Auth } from 'firebase-admin/auth';
import type {
  CollectionReference,
  DocumentReference,
  DocumentSnapshot,
  Firestore,
  QuerySnapshot,
  Transaction
} from 'firebase-admin/firestore';
import { useAdminFirestore } from '../firebase';
import type { AlertSender } from '../supportAlert';
import { CONSUMER_ACCOUNTS_COLLECTION, creditsCurrencyOf, toProfile } from './account';
import type { Currency } from '../../../shared/utils/exchangeRate';
import { getToolCreditPrices } from './creditPrices';
import { claimOf, emailClaimRef } from './emailClaim';
import {
  computeCreditGauge,
  CONSUMER_CREDITS_PRODUCT,
  isPurchaseRefundable,
  parseLedgerEntry,
  planCreditSpend,
  refundableUntilOf,
  sortLedgerEntries,
  spendIncomeOf,
  toCreditHistoryEntry,
  WELCOME_CREDITS
} from '../../../shared/utils/credits';
import type {
  ConsumerCreditsResponse,
  CreditBundle,
  CreditGauge,
  CreditLedgerEntry,
  CreditSpendIncome,
  CreditToolId
} from '../../../shared/utils/credits';
import type { AiDepth } from '../../../shared/utils/cvRead';
import { redactCredentials } from '../../../shared/utils/sanitize';

export const CREDIT_LEDGER_COLLECTION = 'credit_ledger';
export const CONSUMER_STRIPE_EVENTS_COLLECTION = 'consumer_stripe_events';
export const GOODWILL_MAX_CREDITS = 10_000;
export const GOODWILL_REASON_MAX_LENGTH = 200;

type Store = { db?: Firestore; now?: number };
type StoredAccount = Record<string, unknown>;

const accountRef = (db: Firestore, uid: string): DocumentReference =>
  db.collection(CONSUMER_ACCOUNTS_COLLECTION).doc(uid);
const ledgerOf = (account: DocumentReference): CollectionReference =>
  account.collection(CREDIT_LEDGER_COLLECTION);
const stripeEventRef = (db: Firestore, eventId: string): DocumentReference =>
  db.collection(CONSUMER_STRIPE_EVENTS_COLLECTION).doc(eventId);

/** A pre-5a account has no balance: it reads as 0, as does a damaged one. */
export const balanceOf = (account: StoredAccount | undefined): number => {
  const value = account?.creditsBalance;
  return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : 0;
};

const textOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

const entriesOf = (snapshot: QuerySnapshot): CreditLedgerEntry[] =>
  sortLedgerEntries(
    snapshot.docs
      .map((doc) => parseLedgerEntry(doc.id, doc.data()))
      .filter((entry): entry is CreditLedgerEntry => entry !== null)
  );

type NewEntry = Pick<
  CreditLedgerEntry,
  'kind' | 'amount' | 'balanceAfter' | 'createdAt' | 'actorType'
> &
  Partial<Omit<CreditLedgerEntry, 'id'>>;

/** A ledger entry with every field present, so readers never meet a missing one. */
const entryData = (fields: NewEntry): Omit<CreditLedgerEntry, 'id'> => ({
  actorUid: null,
  reason: null,
  bundleId: null,
  currency: null,
  priceMinor: null,
  taxMinor: null,
  stripeCheckoutSessionId: null,
  stripePaymentIntentId: null,
  stripeRefundId: null,
  refundableUntil: null,
  remainingCredits: null,
  refundedAt: null,
  refundedPurchaseId: null,
  toolId: null,
  depth: null,
  targetId: null,
  targetName: null,
  allocations: null,
  ...fields
});

const notFound = (): Error => createError({ statusCode: 404, statusMessage: 'Account not found.' });

// --- welcome credits --------------------------------------------------------------------------

/**
 * Grant the 10 welcome credits once per verified email (design §5). An account from before 5a
 * gets them on its next visit; an email that had them on a deleted account doesn't get them again.
 * Either way the account is marked checked, so later visits skip the transaction.
 */
export const ensureWelcomeCredits = async (
  uid: string,
  email: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<boolean> => {
  const account = accountRef(db, uid);
  const welcome = ledgerOf(account).doc('welcome');
  const claim = emailClaimRef(db, email);
  const at = new Date(now).toISOString();
  return db.runTransaction(async (transaction) => {
    const [accountSnap, welcomeSnap, claimSnap] = await Promise.all([
      transaction.get(account),
      transaction.get(welcome),
      transaction.get(claim)
    ]);
    if (!accountSnap.exists) {
      return false;
    }
    const data = accountSnap.data() as StoredAccount;
    if (
      textOrNull(data.welcomeCreditsGrantedAt) ||
      welcomeSnap.exists ||
      claimOf(claimSnap.data()).welcomeCreditsGranted
    ) {
      if (!textOrNull(data.welcomeCreditsCheckedAt)) {
        transaction.update(account, { welcomeCreditsCheckedAt: at });
      }
      return false;
    }
    const balanceAfter = balanceOf(data) + WELCOME_CREDITS;
    transaction.create(
      welcome,
      entryData({
        kind: 'welcome',
        amount: WELCOME_CREDITS,
        balanceAfter,
        createdAt: at,
        actorType: 'system'
      })
    );
    transaction.set(
      claim,
      { welcomeCreditsGranted: true, welcomeCreditsGrantedAt: at },
      { merge: true }
    );
    transaction.update(account, {
      creditsBalance: balanceAfter,
      creditsGaugeFull: balanceAfter,
      creditsLastTopUpAt: at,
      welcomeCreditsGrantedAt: at,
      welcomeCreditsCheckedAt: at
    });
    return true;
  });
};

// --- the signed-in user's view ------------------------------------------------------------------

const CHECKOUT_SESSION_ID = /^cs_[A-Za-z0-9_]{1,200}$/;

/**
 * `GET /api/account/credits`: the balance, gauge, history and every tool's current price, granting
 * the welcome credits first when they're due. With a Checkout Session id, whether the webhook has added that purchase yet.
 */
export const getConsumerCredits = async (
  uid: string,
  {
    email,
    emailVerified,
    checkoutSessionId = null,
    db = useAdminFirestore(),
    now = Date.now()
  }: Store & { email: string | null; emailVerified: boolean; checkoutSessionId?: unknown }
): Promise<ConsumerCreditsResponse> => {
  const account = accountRef(db, uid);
  const before = await account.get();
  if (!before.exists) {
    throw notFound();
  }
  const data = before.data() as StoredAccount;
  // the fast path: once checked, a visit never opens a transaction again
  const due =
    emailVerified &&
    email !== null &&
    !textOrNull(data.welcomeCreditsGrantedAt) &&
    !textOrNull(data.welcomeCreditsCheckedAt);
  if (due) {
    await ensureWelcomeCredits(uid, email, { db, now });
  }
  // The balance and history are read together, in one read-only transaction, so both come from
  // the same moment: a purchase the webhook commits between two plain reads would otherwise give
  // the old balance beside the new entry, and the page's return from checkout would stop there.
  // It also covers a visit that lost the welcome race: its first read predates the other's grant.
  const [after, ledger] = await db.runTransaction(
    (transaction) => Promise.all([transaction.get(account), transaction.get(ledgerOf(account))]),
    { readOnly: true }
  );
  const balance = balanceOf(after.data() as StoredAccount);
  const entries = entriesOf(ledger);
  const purchase =
    typeof checkoutSessionId === 'string' && CHECKOUT_SESSION_ID.test(checkoutSessionId)
      ? entries.find((entry) => entry.id === `purchase_${checkoutSessionId}`)
      : undefined;
  return {
    balance,
    gauge: computeCreditGauge(balance, entries),
    entries: entries.map((entry) => toCreditHistoryEntry(entry, balance, now)),
    checkoutFulfilled: purchase ? { credits: purchase.amount } : null,
    // from the account just read: no extra read
    currency: creditsCurrencyOf(toProfile(uid, after.data() as Parameters<typeof toProfile>[1])),
    // the prices in force, so the pages show what a step will charge (openspec ai-usage-tracking)
    toolCosts: await getToolCreditPrices({ db, now: new Date(now) })
  };
};

/**
 * The balance a paid AI step is checked against before the AI is called (spend-credits design
 * §2). Like the credits page, it grants the welcome credits first when they're due, so a verified
 * user whose 10 haven't been added yet isn't told they have too few.
 */
export const getCurrentCreditsBalance = async (
  uid: string,
  {
    email,
    emailVerified,
    db = useAdminFirestore(),
    now = Date.now()
  }: Store & { email: string | null; emailVerified: boolean }
): Promise<number> => {
  const account = accountRef(db, uid);
  const before = await account.get();
  if (!before.exists) {
    throw notFound();
  }
  const data = before.data() as StoredAccount;
  const due =
    emailVerified &&
    email !== null &&
    !textOrNull(data.welcomeCreditsGrantedAt) &&
    !textOrNull(data.welcomeCreditsCheckedAt);
  if (!due) {
    return balanceOf(data);
  }
  // read again whether this call granted them or a visit at the same moment did: either way the
  // first read is out of date
  await ensureWelcomeCredits(uid, email, { db, now });
  return balanceOf((await account.get()).data() as StoredAccount);
};

// --- spending -----------------------------------------------------------------------------------

/** The documents a spend reads, so its caller can read them in its own transaction, first. */
export const creditSpendRefs = (
  db: Firestore,
  uid: string,
  spendId: string
): { account: DocumentReference; ledger: CollectionReference; spend: DocumentReference } => {
  const account = accountRef(db, uid);
  const ledger = ledgerOf(account);
  return { account, ledger, spend: ledger.doc(spendId) };
};

/** A new spend's id, made once before its transaction. */
export const newCreditSpendId = (db: Firestore, uid: string): string =>
  ledgerOf(accountRef(db, uid)).doc().id;

export type CreditSpend = {
  toolId: CreditToolId;
  /** `null` for a flat-priced tool (the Define Your Path unlock). */
  depth: AiDepth | null;
  cost: number;
  /** What it was spent on (a saved CV's id) and its name then. */
  targetId: string;
  targetName: string;
  at: string;
};

/** A spend's balance after it, and what it drew from free and bought credits (ai-usage-tracking). */
export type CreditSpendResult = { balanceAfter: number; income: CreditSpendIncome };

/**
 * Write a spend inside the caller's transaction, after all its reads (spend-credits design §2):
 * the `spend` entry, each bundle it draws from (free credits first, then the oldest bundle), and
 * the balance, with any other account `changes` in the same update. Returns the balance after it,
 * or null when the balance can't cover it, having written nothing.
 */
export const writeCreditSpend = (
  transaction: Transaction,
  refs: { account: DocumentReference; ledger: CollectionReference; spend: DocumentReference },
  snapshots: { account: DocumentSnapshot; ledger: QuerySnapshot },
  spend: CreditSpend,
  changes: Record<string, unknown> = {}
): CreditSpendResult | null => {
  const entries = entriesOf(snapshots.ledger);
  const plan = planCreditSpend(
    balanceOf(snapshots.account.data() as StoredAccount | undefined),
    entries,
    spend.cost
  );
  if (!plan) {
    return null;
  }
  transaction.create(
    refs.spend,
    entryData({
      kind: 'spend',
      amount: -spend.cost,
      balanceAfter: plan.balanceAfter,
      createdAt: spend.at,
      actorType: 'user',
      toolId: spend.toolId,
      depth: spend.depth,
      targetId: spend.targetId,
      targetName: spend.targetName,
      allocations: plan.allocations
    })
  );
  for (const bundle of plan.bundleUpdates) {
    transaction.update(refs.ledger.doc(bundle.id), { remainingCredits: bundle.remainingCredits });
  }
  transaction.update(refs.account, {
    ...changes,
    creditsBalance: plan.balanceAfter,
    updatedAt: spend.at
  });
  return { balanceAfter: plan.balanceAfter, income: spendIncomeOf(plan.allocations, entries) };
};

/**
 * What a spend already written earned (a retried request that finds its own spend), from its
 * stored allocations; nothing when it has none.
 */
export const storedSpendIncome = (
  spend: DocumentSnapshot,
  ledger: QuerySnapshot
): CreditSpendIncome => {
  const entry = parseLedgerEntry(spend.id, spend.data());
  return spendIncomeOf(entry?.allocations ?? [], entriesOf(ledger));
};

// --- purchases ----------------------------------------------------------------------------------

export type PurchaseInput = {
  eventId: string;
  eventType: string;
  uid: string;
  sessionId: string;
  paymentIntentId: string | null;
  bundle: CreditBundle;
  /** What Stripe charged (openspec us-credits): its currency, the price before tax, and the tax. */
  currency: Currency;
  priceMinor: number;
  /** Sales tax in cents, or null when none was charged. */
  taxMinor: number | null;
};

export type PurchaseResult = {
  outcome: 'applied' | 'duplicate' | 'no-account';
  /** The purchase as stored, for the receipt; null when there's none. */
  purchase: { balanceAfter: number; createdAt: string } | null;
  /** The account's display name, for the receipt's greeting. */
  displayName: string | null;
};

const purchaseOf = (snapshot: DocumentSnapshot): PurchaseResult['purchase'] => {
  const entry = snapshot.exists ? parseLedgerEntry(snapshot.id, snapshot.data()) : null;
  return entry ? { balanceAfter: entry.balanceAfter, createdAt: entry.createdAt } : null;
};

/**
 * Add a paid bundle (design §4). Idempotent on the Stripe event and on the Checkout Session, so a
 * redelivered event, or the second of `completed` and `async_payment_succeeded`, adds nothing.
 */
export const applyCreditPurchase = async (
  input: PurchaseInput,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<PurchaseResult> => {
  const account = accountRef(db, input.uid);
  const purchaseRef = ledgerOf(account).doc(`purchase_${input.sessionId}`);
  const seenRef = stripeEventRef(db, input.eventId);
  const at = new Date(now).toISOString();
  const seen = (fields: Record<string, unknown>): Record<string, unknown> => ({
    type: input.eventType,
    sessionId: input.sessionId,
    processedAt: at,
    ...fields
  });
  return db.runTransaction(async (transaction) => {
    const [seenSnap, accountSnap, purchaseSnap] = await Promise.all([
      transaction.get(seenRef),
      transaction.get(account),
      transaction.get(purchaseRef)
    ]);
    const displayName = textOrNull((accountSnap.data() as StoredAccount | undefined)?.displayName);
    if (seenSnap.exists) {
      return { outcome: 'duplicate', purchase: purchaseOf(purchaseSnap), displayName };
    }
    if (!accountSnap.exists) {
      // paid, then deleted the account before the webhook arrived: support refunds it
      transaction.create(seenRef, seen({ ignored: true, reason: 'no-account' }));
      return { outcome: 'no-account', purchase: null, displayName: null };
    }
    if (purchaseSnap.exists) {
      transaction.create(seenRef, seen({ ignored: true, reason: 'session-already-applied' }));
      return { outcome: 'duplicate', purchase: purchaseOf(purchaseSnap), displayName };
    }
    const balanceAfter = balanceOf(accountSnap.data() as StoredAccount) + input.bundle.credits;
    transaction.create(
      purchaseRef,
      entryData({
        kind: 'purchase',
        amount: input.bundle.credits,
        balanceAfter,
        createdAt: at,
        actorType: 'stripe',
        bundleId: input.bundle.id,
        currency: input.currency,
        priceMinor: input.priceMinor,
        taxMinor: input.taxMinor,
        stripeCheckoutSessionId: input.sessionId,
        stripePaymentIntentId: input.paymentIntentId,
        refundableUntil: refundableUntilOf(at),
        remainingCredits: input.bundle.credits
      })
    );
    transaction.update(account, {
      creditsBalance: balanceAfter,
      creditsGaugeFull: balanceAfter,
      creditsLastTopUpAt: at,
      updatedAt: at
    });
    transaction.create(seenRef, seen({ uid: input.uid }));
    return { outcome: 'applied', purchase: { balanceAfter, createdAt: at }, displayName };
  });
};

/**
 * Whether a Stripe event was already handled (applied or ignored), so a redelivery can stop before
 * any Stripe call. The transactions still check it themselves; this only saves the work.
 */
export const isStripeEventProcessed = async (
  eventId: string,
  { db = useAdminFirestore() }: Pick<Store, 'db'> = {}
): Promise<boolean> => (await stripeEventRef(db, eventId).get()).exists;

/**
 * Record a Stripe event the webhook won't act on (wrong amount, a partial refund), so it's
 * acknowledged and there's a trace of it. Support is alerted separately.
 */
export const recordIgnoredStripeEvent = async (
  eventId: string,
  fields: { type: string; reason: string },
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<void> => {
  await stripeEventRef(db, eventId).set(
    { ...fields, ignored: true, processedAt: new Date(now).toISOString() },
    { merge: true }
  );
};

// --- refunds ------------------------------------------------------------------------------------

export type RefundInput = {
  /** The `charge.refunded` event, or null for a refund support made here. */
  eventId: string | null;
  uid: string;
  paymentIntentId: string;
  refundId: string;
  /** The admin who refunded it, or null when it came from Stripe's side. */
  adminUid: string | null;
};

export type RefundResult = {
  outcome: 'applied' | 'duplicate' | 'already-refunded' | 'no-purchase';
  balance: number | null;
  /** More credits were refunded than were left: the balance stopped at 0. */
  depleted: boolean;
};

/**
 * Take a fully refunded bundle's credits back (design §4). Shared by the webhook and the admin
 * refund, and idempotent across both: whichever runs second finds the purchase refunded.
 */
export const applyCreditRefund = async (
  input: RefundInput,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<RefundResult> => {
  const account = accountRef(db, input.uid);
  const ledger = ledgerOf(account);
  const refundRef = ledger.doc(`refund_${input.refundId}`);
  const seenRef = input.eventId ? stripeEventRef(db, input.eventId) : null;
  const at = new Date(now).toISOString();
  const markSeen = (transaction: Transaction, fields: Record<string, unknown>): void => {
    if (seenRef) {
      transaction.create(seenRef, {
        type: 'charge.refunded',
        refundId: input.refundId,
        processedAt: at,
        ...fields
      });
    }
  };
  return db.runTransaction(async (transaction): Promise<RefundResult> => {
    const [seenSnap, accountSnap, ledgerSnap, refundSnap] = await Promise.all([
      seenRef ? transaction.get(seenRef) : Promise.resolve(null),
      transaction.get(account),
      transaction.get(ledger),
      transaction.get(refundRef)
    ]);
    if (seenSnap?.exists) {
      return { outcome: 'duplicate', balance: null, depleted: false };
    }
    const entries = accountSnap.exists ? entriesOf(ledgerSnap) : [];
    const purchase = entries.find(
      (entry) => entry.kind === 'purchase' && entry.stripePaymentIntentId === input.paymentIntentId
    );
    if (!purchase) {
      markSeen(transaction, { ignored: true, reason: 'no-purchase' });
      return { outcome: 'no-purchase', balance: null, depleted: false };
    }
    const balanceBefore = balanceOf(accountSnap.data() as StoredAccount);
    if (purchase.refundedAt !== null || refundSnap.exists) {
      markSeen(transaction, { alreadyRefunded: true });
      return { outcome: 'already-refunded', balance: balanceBefore, depleted: false };
    }
    const balanceAfter = Math.max(0, balanceBefore - purchase.amount);
    const refundedPurchase = { ...purchase, refundedAt: at, remainingCredits: 0 };
    const refund = entryData({
      kind: 'refund',
      amount: -purchase.amount,
      balanceAfter,
      createdAt: at,
      actorType: input.adminUid ? 'admin' : 'stripe',
      actorUid: input.adminUid,
      bundleId: purchase.bundleId,
      // the whole charge goes back, tax included, in the currency it was paid in
      currency: purchase.currency,
      priceMinor: purchase.priceMinor,
      taxMinor: purchase.taxMinor,
      stripePaymentIntentId: input.paymentIntentId,
      stripeRefundId: input.refundId,
      refundedPurchaseId: purchase.id
    });
    // the full mark moves back to the newest top-up that still stands
    const gauge = computeCreditGauge(balanceAfter, [
      ...entries.map((entry) => (entry.id === purchase.id ? refundedPurchase : entry)),
      { id: refundRef.id, ...refund }
    ]);
    transaction.update(ledger.doc(purchase.id), {
      refundedAt: at,
      remainingCredits: 0,
      stripeRefundId: input.refundId,
      refundEntryId: refundRef.id
    });
    transaction.create(refundRef, refund);
    transaction.update(account, {
      creditsBalance: balanceAfter,
      creditsGaugeFull: gauge.full,
      updatedAt: at
    });
    markSeen(transaction, { uid: input.uid });
    return {
      outcome: 'applied',
      balance: balanceAfter,
      depleted: balanceBefore < purchase.amount
    };
  });
};

// --- support tools ------------------------------------------------------------------------------

const badRequest = (statusMessage: string, reason: string): Error =>
  createError({ statusCode: 400, statusMessage, data: { reason } });

/** Add goodwill credits for support, with who gave them and why. */
export const grantGoodwillCredits = async (
  uid: string,
  body: unknown,
  adminUid: string,
  { db = useAdminFirestore(), now = Date.now() }: Store = {}
): Promise<{ balance: number; entryId: string }> => {
  const { amount, reason } = (body && typeof body === 'object' ? body : {}) as Record<
    string,
    unknown
  >;
  if (
    typeof amount !== 'number' ||
    !Number.isInteger(amount) ||
    amount < 1 ||
    amount > GOODWILL_MAX_CREDITS
  ) {
    throw badRequest('Enter a whole number of credits.', 'invalid-amount');
  }
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (!trimmed || trimmed.length > GOODWILL_REASON_MAX_LENGTH) {
    throw badRequest('Enter a reason.', 'invalid-reason');
  }
  const account = accountRef(db, uid);
  const entry = ledgerOf(account).doc();
  const at = new Date(now).toISOString();
  return db.runTransaction(async (transaction) => {
    const snapshot = (await transaction.get(account)) as DocumentSnapshot;
    if (!snapshot.exists) {
      throw notFound();
    }
    const balance = balanceOf(snapshot.data() as StoredAccount) + amount;
    transaction.create(
      entry,
      entryData({
        kind: 'goodwill',
        amount,
        balanceAfter: balance,
        createdAt: at,
        actorType: 'admin',
        actorUid: adminUid,
        reason: trimmed
      })
    );
    transaction.update(account, {
      creditsBalance: balance,
      creditsGaugeFull: balance,
      creditsLastTopUpAt: at,
      updatedAt: at
    });
    return { balance, entryId: entry.id };
  });
};

export type AdminCreditEntry = CreditLedgerEntry & {
  refundable: boolean;
  /** The admin's email for a support entry, when it can be found. */
  actorLabel: string | null;
};

export type AdminConsumerCredits = {
  uid: string;
  email: string | null;
  displayName: string | null;
  balance: number;
  gauge: CreditGauge;
  entries: AdminCreditEntry[];
};

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isUserNotFound = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 'auth/user-not-found';

/** Find a consumer by sign-in email, with their balance and every ledger entry. */
export const lookupAdminConsumerCreditsByEmail = async (
  email: unknown,
  { db = useAdminFirestore(), auth, now = Date.now() }: Store & { auth: Auth }
): Promise<AdminConsumerCredits> => {
  const address = typeof email === 'string' ? email.trim() : '';
  if (address.length > 254 || !EMAIL_SHAPE.test(address)) {
    throw badRequest('Enter an email address.', 'invalid-email');
  }
  const user = await auth.getUserByEmail(address).catch((error: unknown) => {
    if (isUserNotFound(error)) {
      return null;
    }
    throw error;
  });
  if (!user) {
    throw createError({ statusCode: 404, statusMessage: 'No account found.' });
  }
  const account = accountRef(db, user.uid);
  const [snapshot, ledger] = await Promise.all([account.get(), ledgerOf(account).get()]);
  if (!snapshot.exists) {
    throw createError({ statusCode: 404, statusMessage: 'No account found.' });
  }
  const balance = balanceOf(snapshot.data() as StoredAccount);
  const entries = entriesOf(ledger);
  const adminUids = [
    ...new Set(entries.map((entry) => entry.actorUid).filter((uid): uid is string => !!uid))
  ];
  const labels = new Map<string, string>();
  if (adminUids.length > 0) {
    const { users } = await auth.getUsers(adminUids.map((uid) => ({ uid })));
    for (const admin of users) {
      if (admin.email) {
        labels.set(admin.uid, admin.email);
      }
    }
  }
  return {
    uid: user.uid,
    email: user.email ?? null,
    displayName: textOrNull((snapshot.data() as StoredAccount).displayName),
    balance,
    gauge: computeCreditGauge(balance, entries),
    entries: entries.map((entry) => ({
      ...entry,
      refundable: isPurchaseRefundable(entry, balance, now),
      actorLabel: entry.actorUid ? (labels.get(entry.actorUid) ?? null) : null
    }))
  };
};

const PURCHASE_ENTRY_ID = /^purchase_cs_[A-Za-z0-9_]{1,200}$/;

const conflict = (statusMessage: string, reason: string): Error =>
  createError({ statusCode: 409, statusMessage, data: { reason } });

/**
 * Refund an unspent bundle bought in the last 14 days, for support (design §6). Stripe first, with
 * an idempotency key, then the ledger. If the ledger write fails after Stripe refunded, support is
 * alerted and the `charge.refunded` webhook applies the same refund, once.
 */
export const refundConsumerPurchase = async (
  uid: string,
  entryId: unknown,
  {
    adminUid,
    stripe,
    alert,
    db = useAdminFirestore(),
    now = Date.now()
  }: Store & { adminUid: string; stripe: Pick<Stripe, 'refunds'>; alert: AlertSender }
): Promise<{ balance: number }> => {
  if (typeof entryId !== 'string' || !PURCHASE_ENTRY_ID.test(entryId)) {
    throw badRequest('Choose a purchase to refund.', 'invalid-entry');
  }
  const account = accountRef(db, uid);
  const [snapshot, entrySnap] = await Promise.all([
    account.get(),
    ledgerOf(account).doc(entryId).get()
  ]);
  if (!snapshot.exists) {
    throw notFound();
  }
  const entry = entrySnap.exists ? parseLedgerEntry(entryId, entrySnap.data()) : null;
  if (!entry || entry.kind !== 'purchase') {
    throw createError({ statusCode: 404, statusMessage: 'Purchase not found.' });
  }
  if (entry.refundedAt !== null) {
    throw conflict('This purchase has already been refunded.', 'already-refunded');
  }
  const balance = balanceOf(snapshot.data() as StoredAccount);
  if (!isPurchaseRefundable(entry, balance, now) || !entry.stripePaymentIntentId) {
    throw conflict('This purchase can no longer be refunded.', 'not-refundable');
  }
  let refundId: string;
  try {
    const refund = await stripe.refunds.create(
      {
        payment_intent: entry.stripePaymentIntentId,
        metadata: { product: CONSUMER_CREDITS_PRODUCT, uid, entryId, adminUid }
      },
      { idempotencyKey: `consumer-refund-${uid}-${entryId}` }
    );
    refundId = refund.id;
  } catch (error) {
    // eslint-disable-next-line no-console -- a failed refund must show in the logs
    console.error(
      'Consumer refund failed:',
      redactCredentials(error instanceof Error ? error.message : String(error))
    );
    throw createError({ statusCode: 503, statusMessage: 'Refund failed. Please retry shortly.' });
  }
  try {
    const result = await applyCreditRefund(
      { eventId: null, uid, paymentIntentId: entry.stripePaymentIntentId, refundId, adminUid },
      { db, now }
    );
    return { balance: result.balance ?? balance };
  } catch (error) {
    const reason = redactCredentials(error instanceof Error ? error.message : String(error));
    await alert(
      'Consumer refund made but credits not removed',
      `Refund ${refundId} for ${uid} (${entryId}) went through, but removing the credits failed: ${reason}. The charge.refunded webhook should finish it; check the account.`
    );
    throw createError({
      statusCode: 503,
      statusMessage: 'Refund made, but the balance has not updated yet. Check again shortly.'
    });
  }
};
