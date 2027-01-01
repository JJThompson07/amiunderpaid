/**
 * The credit prices the admin page edits (openspec ai-usage-tracking, design §7, §9), in
 * `consumer_tool_settings/credit_prices`. A saved price starts at the next midnight UK time (Josh,
 * 31 Dec 2026), so nobody sees a price change while they use a page. Until then it waits in the
 * tool's `pending`; every reader resolves it against the time, so a cached doc still switches on the
 * stroke of midnight, and the next save folds a started one into `costs`. Defaults come from
 * `TOOL_CREDIT_COSTS` for any tool never saved. Every change is kept in the `history` subcollection.
 *
 * Read on every charge, so the doc is cached for 60 s per instance; a failed read is never cached
 * and fails the charge (503) rather than charge a guess.
 */
import type { Firestore } from 'firebase-admin/firestore';
import {
  effectiveToolCosts,
  nextUkMidnight,
  upcomingToolCosts
} from '../../../shared/utils/aiUsage';
import type {
  CreditPriceChange,
  CreditPriceHistoryEntry,
  CreditPriceUpdate,
  PendingCreditPrice,
  StoredCreditPricesDoc,
  StoredToolCreditPrice
} from '../../../shared/utils/aiUsage';
import {
  creditCostFor,
  isLengthCreditCosts,
  TOOL_CREDIT_COSTS
} from '../../../shared/utils/credits';
import type { CreditCosts, CreditToolId, ToolCreditCostMap } from '../../../shared/utils/credits';
import { AI_DEPTHS } from '../../../shared/utils/cvRead';
import type { AiDepth } from '../../../shared/utils/cvRead';
import { useAdminFirestore } from '../firebase';
import { singleFlight } from '../singleFlight';

export const CONSUMER_TOOL_SETTINGS_COLLECTION = 'consumer_tool_settings';
export const CREDIT_PRICES_DOC_ID = 'credit_prices';
export const CREDIT_PRICES_HISTORY_SUBCOLLECTION = 'history';
export const CREDIT_PRICES_CACHE_TTL_MS = 60_000;
const HISTORY_LIMIT = 50;

type Deps = { db?: Firestore; now?: Date };

let cached: { doc: StoredCreditPricesDoc | null; at: number } | null = null;
// a read that started before a clear must not cache the doc it read from before the save
let cacheVersion = 0;

export const clearToolCreditPricesCache = (): void => {
  cached = null;
  cacheVersion += 1;
};

const pricesRef = (db: Firestore): FirebaseFirestore.DocumentReference =>
  db.collection(CONSUMER_TOOL_SETTINGS_COLLECTION).doc(CREDIT_PRICES_DOC_ID);

const readDoc = async (db: Firestore): Promise<StoredCreditPricesDoc | null> => {
  try {
    const snapshot = await pricesRef(db).get();
    return snapshot.exists ? (snapshot.data() as StoredCreditPricesDoc) : null;
  } catch (error) {
    throw createError({
      statusCode: 503,
      statusMessage: 'Credits are temporarily unavailable.',
      cause: error
    });
  }
};

/** The saved prices doc, from the 60 s cache when it's fresh. */
export const getCreditPricesDoc = async ({
  db,
  now = new Date()
}: Deps = {}): Promise<StoredCreditPricesDoc | null> => {
  if (cached && now.getTime() - cached.at < CREDIT_PRICES_CACHE_TTL_MS) {
    return cached.doc;
  }
  const version = cacheVersion;
  const doc = await singleFlight('consumer-credit-prices', () =>
    readDoc(db ?? useAdminFirestore())
  );
  if (version === cacheVersion) {
    cached = { doc, at: now.getTime() };
  }
  return doc;
};

/** Every tool's price in force now. */
export const getToolCreditPrices = async (deps: Deps = {}): Promise<ToolCreditCostMap> =>
  effectiveToolCosts(await getCreditPricesDoc(deps), deps.now ?? new Date());

/**
 * One tool's price in force now: at a depth for a depth-priced tool, for a number of moves for a
 * length-priced one (openspec paths-dive-length).
 */
export const getToolCreditCost = async (
  toolId: CreditToolId,
  option?: AiDepth | number | null,
  deps: Deps = {}
): Promise<number> => creditCostFor(toolId, option, await getToolCreditPrices(deps));

/**
 * The price changes from one price to another: one per depth that differs, one per part of a
 * price by length (`base`, `step`) that differs, or one flat.
 */
const changesBetween = (
  toolId: CreditToolId,
  from: CreditCosts,
  to: CreditCosts
): CreditPriceChange[] => {
  if (isLengthCreditCosts(from) && isLengthCreditCosts(to)) {
    return (['base', 'step'] as const)
      .filter((part) => from[part] !== to[part])
      .map((part) => ({ toolId, depth: null, part, previousCost: from[part], newCost: to[part] }));
  }
  if (
    typeof from === 'number' ||
    typeof to === 'number' ||
    isLengthCreditCosts(from) ||
    isLengthCreditCosts(to)
  ) {
    const previousCost = typeof from === 'number' ? from : from.base;
    const newCost = typeof to === 'number' ? to : to.base;
    return previousCost === newCost ? [] : [{ toolId, depth: null, previousCost, newCost }];
  }
  return AI_DEPTHS.filter((depth) => from[depth] !== to[depth]).map((depth) => ({
    toolId,
    depth,
    previousCost: from[depth],
    newCost: to[depth]
  }));
};

/** A tool's stored entry with a started `pending` folded into `costs`. */
const settled = (stored: StoredToolCreditPrice | undefined, now: Date): StoredToolCreditPrice => {
  const entry = { ...stored };
  if (entry.pending && Date.parse(entry.pending.from) <= now.getTime()) {
    entry.costs = entry.pending.costs;
    entry.pending = null;
  }
  return entry;
};

export type CreditPriceAdmin = { uid: string; email: string | null };

/**
 * Saves new prices from the next UK midnight and cancels pending ones, in one transaction with
 * its history entry. A price the same as the one in force cancels any pending change instead;
 * `promo` is kept as it is. Returns when the new prices start, or null when only cancelling.
 */
export const updateToolCreditPrices = async (
  update: CreditPriceUpdate,
  admin: CreditPriceAdmin,
  { db = useAdminFirestore(), now = new Date() }: Deps = {}
): Promise<{ effectiveFrom: string | null }> => {
  const from = nextUkMidnight(now).toISOString();
  const ref = pricesRef(db);
  const effectiveFrom = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const doc = (snapshot.exists ? snapshot.data() : null) as StoredCreditPricesDoc | null;
    const inForce = effectiveToolCosts(doc, now);
    const prices: Partial<Record<CreditToolId, StoredToolCreditPrice>> = {};
    for (const tool of TOOL_CREDIT_COSTS) {
      const entry = doc?.prices?.[tool.id];
      if (entry) {
        prices[tool.id] = settled(entry, now);
      }
    }
    const changes: CreditPriceChange[] = [];
    const cancelled: CreditPriceChange[] = [];
    let scheduled = false;
    for (const [toolId, costs] of Object.entries(update.prices) as [CreditToolId, CreditCosts][]) {
      const found = changesBetween(toolId, inForce[toolId], costs);
      const entry = prices[toolId] ?? {};
      // set back to the price in force: a cancel of the pending one, and recorded as one
      if (!found.length && entry.pending) {
        cancelled.push(...changesBetween(toolId, inForce[toolId], entry.pending.costs));
      }
      entry.pending = found.length ? ({ costs, from } satisfies PendingCreditPrice) : null;
      prices[toolId] = entry;
      changes.push(...found);
      scheduled ||= found.length > 0;
    }
    for (const toolId of update.cancel) {
      const entry = prices[toolId];
      if (entry?.pending) {
        cancelled.push(...changesBetween(toolId, inForce[toolId], entry.pending.costs));
        entry.pending = null;
      }
    }
    transaction.set(ref, { prices, updatedAt: now.toISOString(), updatedByUid: admin.uid });
    for (const [kind, list, starts] of [
      ['scheduled', changes, from],
      ['cancelled', cancelled, null]
    ] as const) {
      if (list.length) {
        transaction.set(ref.collection(CREDIT_PRICES_HISTORY_SUBCOLLECTION).doc(), {
          changedAt: now.toISOString(),
          adminUid: admin.uid,
          adminEmail: admin.email,
          effectiveFrom: starts,
          kind,
          changes: list
        });
      }
    }
    return scheduled ? from : null;
  });
  clearToolCreditPricesCache();
  return { effectiveFrom };
};

/**
 * The price check every charging request makes (design §8): the page sends the price it showed,
 * and a price above it (a page left open over midnight) is refused with a 409 before the AI is
 * called or anything is charged. A lower price is charged as it is; a free action needs no check.
 */
export const isPriceAboveExpected = (cost: number, expectedCost: unknown): boolean =>
  cost > 0 &&
  !(typeof expectedCost === 'number' && Number.isFinite(expectedCost) && cost <= expectedCost);

/** The prices waiting to start, for the admin page. */
export const getUpcomingToolCreditPrices = async (
  deps: Deps = {}
): Promise<Partial<Record<CreditToolId, PendingCreditPrice>>> =>
  upcomingToolCosts(await getCreditPricesDoc(deps), deps.now ?? new Date());

/** The latest price changes, newest first, without the admin's uid. */
export const listCreditPriceHistory = async ({ db = useAdminFirestore() }: Deps = {}): Promise<
  CreditPriceHistoryEntry[]
> => {
  const snapshot = await pricesRef(db)
    .collection(CREDIT_PRICES_HISTORY_SUBCOLLECTION)
    .orderBy('changedAt', 'desc')
    .limit(HISTORY_LIMIT)
    .get();
  return snapshot.docs.map((entry) => {
    const data = entry.data();
    return {
      id: entry.id,
      changedAt: String(data.changedAt ?? ''),
      adminEmail: typeof data.adminEmail === 'string' ? data.adminEmail : null,
      effectiveFrom: typeof data.effectiveFrom === 'string' ? data.effectiveFrom : null,
      kind: data.kind === 'cancelled' ? 'cancelled' : 'scheduled',
      changes: Array.isArray(data.changes) ? (data.changes as CreditPriceChange[]) : []
    };
  });
};
