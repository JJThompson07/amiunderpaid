import type { AiDepth } from './cvRead';

/**
 * Am I Underpaid credits (openspec credits, Phase 5a). Pure: shared by the server (which keeps
 * the ledger) and the credits page (which shows it).
 */

/** Granted once per email, when it's verified. */
export const WELCOME_CREDITS = 10;
/** At or under this, the balance is running low. */
export const LOW_CREDITS_THRESHOLD = 10;
/** An unspent purchase can be refunded for this many days. */
export const REFUND_WINDOW_DAYS = 14;
/** `metadata.product` on the Stripe objects 5a creates, so the webhook knows its own. */
export const CONSUMER_CREDITS_PRODUCT = 'ami_credits';

export const CREDIT_BUNDLE_IDS = ['bundle_30', 'bundle_100'] as const;
export type CreditBundleId = (typeof CREDIT_BUNDLE_IDS)[number];

export type CreditBundle = {
  id: CreditBundleId;
  credits: number;
  /** The whole price in pence (no VAT is added). */
  pricePence: number;
  stripeLookupKey: string;
  bestValue: boolean;
};

export const CREDIT_BUNDLES: readonly CreditBundle[] = [
  {
    id: 'bundle_30',
    credits: 30,
    pricePence: 500,
    stripeLookupKey: 'ami_credits_30',
    bestValue: false
  },
  {
    id: 'bundle_100',
    credits: 100,
    pricePence: 1000,
    stripeLookupKey: 'ami_credits_100',
    bestValue: true
  }
];

/** The bundle with this id, or null: never trust a price or credit count from a request. */
export const creditBundleById = (id: unknown): CreditBundle | null =>
  CREDIT_BUNDLES.find((bundle) => bundle.id === id) ?? null;

/** How much less each credit costs in `larger` than in `smaller`, as a whole percentage. */
export const bundleSavingPercent = (smaller: CreditBundle, larger: CreditBundle): number => {
  const perCredit = (bundle: CreditBundle): number => bundle.pricePence / bundle.credits;
  return Math.round((1 - perCredit(larger) / perCredit(smaller)) * 100);
};

export const CREDIT_TOOL_IDS = [
  'cv_reread',
  'define_your_path',
  'climb_job_title',
  'climb_job_advert',
  'climb_interview_prep',
  'make_your_case'
] as const;
export type CreditToolId = (typeof CREDIT_TOOL_IDS)[number];

export type CreditTool = {
  id: CreditToolId;
  costs: Record<AiDepth, number>;
  /** The tool isn't built yet. */
  comingSoon: boolean;
};

/** "What credits are for", in the order the page lists them (prices agreed 16 and 22 Dec 2026). */
export const TOOL_CREDIT_COSTS: readonly CreditTool[] = [
  { id: 'cv_reread', costs: { base: 1, deeper: 2, deepest: 3 }, comingSoon: false },
  { id: 'define_your_path', costs: { base: 1, deeper: 2, deepest: 3 }, comingSoon: true },
  { id: 'climb_job_title', costs: { base: 1, deeper: 2, deepest: 3 }, comingSoon: true },
  { id: 'climb_job_advert', costs: { base: 3, deeper: 4, deepest: 5 }, comingSoon: true },
  { id: 'climb_interview_prep', costs: { base: 3, deeper: 4, deepest: 5 }, comingSoon: true },
  { id: 'make_your_case', costs: { base: 10, deeper: 12, deepest: 15 }, comingSoon: true }
];

/** The kinds 5a writes. Readers accept any other kind (a later referral or spend) as it is. */
export const KNOWN_CREDIT_KINDS = ['welcome', 'purchase', 'goodwill', 'refund'] as const;
export type KnownCreditKind = (typeof KNOWN_CREDIT_KINDS)[number];

export type CreditActorType = 'system' | 'stripe' | 'admin';

/** One stored ledger entry, as the server reads it. */
export type CreditLedgerEntry = {
  id: string;
  /** A `KnownCreditKind` in 5a; kept as a string so a later kind needs no migration. */
  kind: string;
  /** Signed whole credits. */
  amount: number;
  balanceAfter: number;
  /** ISO-8601 UTC. */
  createdAt: string;
  actorType: CreditActorType;
  /** The admin's uid when `actorType` is 'admin'. */
  actorUid: string | null;
  reason: string | null;
  bundleId: CreditBundleId | null;
  pricePence: number | null;
  stripeCheckoutSessionId: string | null;
  stripePaymentIntentId: string | null;
  stripeRefundId: string | null;
  /** Purchases only: `createdAt` plus the refund window. */
  refundableUntil: string | null;
  /** Purchases only: credits from this bundle not yet spent (5b decrements it). */
  remainingCredits: number | null;
  refundedAt: string | null;
  /** Refunds only: the purchase entry this refund removed. */
  refundedPurchaseId: string | null;
};

const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);
const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;
const intOrNull = (value: unknown): number | null => (isInt(value) ? value : null);

/** A stored entry, or null when it's damaged (it's then left out rather than guessed at). */
export const parseLedgerEntry = (id: string, data: unknown): CreditLedgerEntry | null => {
  if (!data || typeof data !== 'object') {
    return null;
  }
  const raw = data as Record<string, unknown>;
  if (
    typeof raw.kind !== 'string' ||
    raw.kind.length === 0 ||
    !isInt(raw.amount) ||
    !isInt(raw.balanceAfter) ||
    typeof raw.createdAt !== 'string' ||
    Number.isNaN(Date.parse(raw.createdAt))
  ) {
    return null;
  }
  const actorType: CreditActorType =
    raw.actorType === 'admin' || raw.actorType === 'stripe' ? raw.actorType : 'system';
  const bundle = creditBundleById(raw.bundleId);
  return {
    id,
    kind: raw.kind,
    amount: raw.amount,
    balanceAfter: raw.balanceAfter,
    createdAt: raw.createdAt,
    actorType,
    actorUid: stringOrNull(raw.actorUid),
    reason: stringOrNull(raw.reason),
    bundleId: bundle?.id ?? null,
    pricePence: intOrNull(raw.pricePence),
    stripeCheckoutSessionId: stringOrNull(raw.stripeCheckoutSessionId),
    stripePaymentIntentId: stringOrNull(raw.stripePaymentIntentId),
    stripeRefundId: stringOrNull(raw.stripeRefundId),
    refundableUntil: stringOrNull(raw.refundableUntil),
    remainingCredits: intOrNull(raw.remainingCredits),
    refundedAt: stringOrNull(raw.refundedAt),
    refundedPurchaseId: stringOrNull(raw.refundedPurchaseId)
  };
};

/** Newest first; entries made in the same instant keep a stable order by id. */
export const sortLedgerEntries = <T extends { createdAt: string; id: string }>(
  entries: readonly T[]
): T[] =>
  [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));

/** `createdAt` plus the refund window, for a new purchase. */
export const refundableUntilOf = (createdAt: string): string =>
  new Date(Date.parse(createdAt) + REFUND_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();

/**
 * Whether support can refund this purchase now: within the window, never refunded, and none of
 * its credits spent (the balance must still hold all of them).
 */
export const isPurchaseRefundable = (
  entry: CreditLedgerEntry,
  balance: number,
  nowMs: number
): boolean =>
  entry.kind === 'purchase' &&
  entry.refundedAt === null &&
  entry.remainingCredits === entry.amount &&
  balance >= entry.amount &&
  entry.refundableUntil !== null &&
  nowMs <= Date.parse(entry.refundableUntil);

export type CreditGaugeNote = 'welcome' | 'full' | 'remaining' | 'empty';

export type CreditGauge = {
  balance: number;
  /** The balance right after the last top-up or grant: the gauge's full mark. */
  full: number;
  /** How full the arc is, 0–100 (at least 2 while any credits are left, so it shows). */
  percent: number;
  /** How much of the arc the amber low zone covers, 0–100. */
  lowZonePercent: number;
  isLow: boolean;
  note: CreditGaugeNote;
  /** When the full mark was set. */
  lastTopUpAt: string | null;
};

/**
 * The balance gauge (5a decisions, Josh 22 Dec 2026). Full is the balance right after the
 * newest top-up or grant that still stands (a refunded purchase no longer counts). Running low
 * is 10 or fewer, except an untouched welcome grant: a new user isn't greeted with "Running low".
 */
export const computeCreditGauge = (
  balance: number,
  entries: readonly CreditLedgerEntry[]
): CreditGauge => {
  const topUp = sortLedgerEntries(entries).find(
    (entry) => entry.amount > 0 && entry.refundedAt === null
  );
  const full = Math.max(balance, topUp?.balanceAfter ?? 0);
  const percent =
    full > 0 ? Math.min(100, Math.max(balance > 0 ? 2 : 0, Math.round((balance / full) * 100))) : 0;
  const lowZonePercent =
    full > 0 ? Math.min(100, Math.round((LOW_CREDITS_THRESHOLD / full) * 1000) / 10) : 100;
  const untouchedWelcome =
    topUp?.kind === 'welcome' && balance === WELCOME_CREDITS && full === WELCOME_CREDITS;
  let note: CreditGaugeNote = 'remaining';
  if (full === 0) {
    note = 'empty';
  } else if (balance === full) {
    note = topUp?.kind === 'welcome' ? 'welcome' : 'full';
  }
  return {
    balance,
    full,
    percent,
    lowZonePercent,
    isLow: balance <= LOW_CREDITS_THRESHOLD && !untouchedWelcome,
    note,
    lastTopUpAt: topUp?.createdAt ?? null
  };
};

/** One history line as the signed-in user sees it: no Stripe ids, no admin uid. */
export type CreditHistoryEntry = {
  id: string;
  kind: string;
  amount: number;
  createdAt: string;
  bundleId: CreditBundleId | null;
  pricePence: number | null;
  /** Set only while the purchase can still be refunded. */
  refundableUntil: string | null;
  refundedAt: string | null;
};

export const toCreditHistoryEntry = (
  entry: CreditLedgerEntry,
  balance: number,
  nowMs: number
): CreditHistoryEntry => ({
  id: entry.id,
  kind: entry.kind,
  amount: entry.amount,
  createdAt: entry.createdAt,
  bundleId: entry.bundleId,
  pricePence: entry.pricePence,
  refundableUntil: isPurchaseRefundable(entry, balance, nowMs) ? entry.refundableUntil : null,
  refundedAt: entry.refundedAt
});

/** `GET /api/account/credits`. */
export type ConsumerCreditsResponse = {
  balance: number;
  gauge: CreditGauge;
  entries: CreditHistoryEntry[];
  /** With `?sessionId=`: the purchase that session added, once the webhook has written it. */
  checkoutFulfilled: { credits: number } | null;
};
