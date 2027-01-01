import { AI_DEPTHS, type AiDepth, isAiDepth } from './cvRead';
import { type Currency, formatCurrency, isCurrency } from './exchangeRate';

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

/** A bundle's price in one currency. */
export type CreditBundlePrice = {
  /**
   * Before any tax, in pence or cents. Pounds are the whole price (not VAT-registered, 5a);
   * dollars are tax-exclusive, with US sales tax added at checkout once it's switched on.
   */
  amountMinor: number;
  stripeLookupKey: string;
};

export type CreditBundle = {
  id: CreditBundleId;
  credits: number;
  /** One price per currency (openspec us-credits): the currency follows where the user lives. */
  prices: Record<Currency, CreditBundlePrice>;
  bestValue: boolean;
};

export const CREDIT_BUNDLES: readonly CreditBundle[] = [
  {
    id: 'bundle_30',
    credits: 30,
    prices: {
      GBP: { amountMinor: 500, stripeLookupKey: 'ami_credits_30' },
      USD: { amountMinor: 699, stripeLookupKey: 'ami_credits_30_usd' }
    },
    bestValue: false
  },
  {
    id: 'bundle_100',
    credits: 100,
    prices: {
      GBP: { amountMinor: 1000, stripeLookupKey: 'ami_credits_100' },
      USD: { amountMinor: 1299, stripeLookupKey: 'ami_credits_100_usd' }
    },
    bestValue: true
  }
];

/** The bundle's price in a currency. */
export const bundlePriceFor = (bundle: CreditBundle, currency: Currency): CreditBundlePrice =>
  bundle.prices[currency];

/** Stripe writes currencies in lower case. */
export const stripeCurrencyOf = (currency: Currency): 'gbp' | 'usd' =>
  currency === 'USD' ? 'usd' : 'gbp';

/** A Stripe currency as ours, or null for one we don't sell in. */
export const consumerCurrencyOfStripe = (value: unknown): Currency | null => {
  const upper = typeof value === 'string' ? value.toUpperCase() : null;
  return isCurrency(upper) ? upper : null;
};

/**
 * A price in pence or cents, in whole units when it's whole (`£5`, `£10`) and to the penny
 * otherwise (`$6.99`), for the credits page, its history and the admin page.
 */
export const formatCreditPrice = (amountMinor: number, currency: Currency): string =>
  formatCurrency(amountMinor / 100, currency, amountMinor % 100 === 0 ? 0 : 2);

/** The bundle with this id, or null: never trust a price or credit count from a request. */
export const creditBundleById = (id: unknown): CreditBundle | null =>
  CREDIT_BUNDLES.find((bundle) => bundle.id === id) ?? null;

/** How much less each credit costs in `larger` than in `smaller`, as a whole percentage. */
export const bundleSavingPercent = (
  smaller: CreditBundle,
  larger: CreditBundle,
  currency: Currency = 'GBP'
): number => {
  const perCredit = (bundle: CreditBundle): number =>
    bundle.prices[currency].amountMinor / bundle.credits;
  return Math.round((1 - perCredit(larger) / perCredit(smaller)) * 100);
};

export const CREDIT_TOOL_IDS = [
  'cv_reread',
  'cv_score',
  'define_your_path',
  'define_your_path_dive',
  'define_your_path_compare',
  'climb_job_title',
  'climb_job_advert',
  'climb_interview_prep',
  'make_your_case'
] as const;
export type CreditToolId = (typeof CREDIT_TOOL_IDS)[number];

/**
 * A price by length (openspec paths-dive-length): `base` credits up to `baseMoves` moves, then
 * `step` more for every `stepMoves` moves after that, a part step counting whole. Only `base` and
 * `step` can be changed on the admin page: the moves they cover are fixed here.
 */
export type LengthCreditCosts = {
  base: number;
  baseMoves: number;
  stepMoves: number;
  step: number;
};

/** A flat price, one per AI depth, or one by length; 0 for a free action (the CV score's read). */
export type CreditCosts = number | Record<AiDepth, number> | LengthCreditCosts;

const isWhole = (n: unknown): boolean => typeof n === 'number' && Number.isInteger(n) && n >= 1;

/** A price by length: a depth price has `base` too, so it's told apart by `baseMoves`. */
export const isLengthCreditCosts = (value: unknown): value is LengthCreditCosts =>
  typeof value === 'object' &&
  value !== null &&
  (['base', 'baseMoves', 'stepMoves', 'step'] as const).every((key) =>
    isWhole((value as Record<string, unknown>)[key])
  );

/** A price per depth, or null for a flat price or one by length. */
export const depthCostsOf = (costs: CreditCosts): Record<AiDepth, number> | null =>
  typeof costs === 'number' || isLengthCreditCosts(costs) ? null : costs;

/** What `moves` moves cost at a price by length. */
export const lengthCostFor = (price: LengthCreditCosts, moves: number): number => {
  if (!isWhole(moves)) {
    throw new Error('A length is a whole number of moves.');
  }
  return moves <= price.baseMoves
    ? price.base
    : price.base + Math.ceil((moves - price.baseMoves) / price.stepMoves) * price.step;
};

/** The cheapest and dearest price by length, for a route of up to `maxMoves` moves. */
export const lengthCostBounds = (
  price: LengthCreditCosts,
  maxMoves: number
): { min: number; max: number } => ({ min: price.base, max: lengthCostFor(price, maxMoves) });

export type CreditTool = {
  id: CreditToolId;
  /** It calls the AI, so its uses carry a token cost (openspec ai-usage-tracking). */
  usesAi: boolean;
  /** Its name on the admin page only (English is fine under /admin, CODE_STANDARDS §6). */
  label: string;
  /** What it's for, on the admin page only. */
  purpose: string;
  /** Where on the site it's used, on the admin page only. */
  where: string;
  /** The default price, used until a price is saved on the admin page. */
  costs: CreditCosts;
  /** The tool isn't built yet. */
  comingSoon: boolean;
};

/**
 * Every action that charges credits or calls the AI, in the order the credits page lists the
 * priced ones (prices agreed 16 and 22 Dec 2026). One list drives the credits page, the admin
 * page's rows and the editable prices (openspec ai-usage-tracking): a new tool goes here.
 * Define Your Path's unlock is one flat credit, with no depth (6d decisions); its path plan is
 * priced by how many moves it covers, each new version at full price (openspec paths-dive-length,
 * Josh 31 Dec 2026 and 1 Jan 2027).
 */
export const TOOL_CREDIT_COSTS: readonly CreditTool[] = [
  {
    id: 'cv_reread',
    usesAi: true,
    label: 'CV read',
    purpose:
      'Reads an uploaded or updated CV with AI into their career profile, at the depth they choose.',
    where: '/account/cv (upload a CV) and /account/cvs (Read with AI on a saved CV)',
    costs: { base: 1, deeper: 2, deepest: 3 },
    comingSoon: false
  },
  {
    id: 'cv_score',
    usesAi: true,
    label: 'CV score read',
    purpose:
      "The free AI read behind the CV score: matches their confirmed skills to the job's and checks the wording. Our rules do the scoring.",
    where: '/account/score, each time a confirmed CV version is scored',
    costs: 0,
    comingSoon: false
  },
  {
    id: 'define_your_path',
    usesAi: false,
    label: 'Define Your Path unlock',
    purpose:
      'Unlocks the whole tree for one job group: every path, the filters, skill gaps, Keep going and the report. No AI.',
    where: '/account/paths (Unlock on the locked tree)',
    costs: 1,
    comingSoon: false
  },
  {
    id: 'define_your_path_dive',
    usesAi: true,
    label: 'Define Your Path: path plan',
    purpose:
      'Writes a "How do I get here?" plan for one path, priced by the moves it covers. A rewrite costs the full price again, an extension the gap.',
    where:
      '/account/paths (How do I get here? on a path) and /account/paths/plan/[id] (Write it again, Extend)',
    costs: { base: 2, baseMoves: 5, stepMoves: 5, step: 1 },
    comingSoon: false
  },
  {
    id: 'define_your_path_compare',
    usesAi: true,
    label: 'Define Your Path: detailed comparison',
    purpose:
      'Writes a detailed comparison of two paths from their career profile: which suits them better and why, what they give up on each, and the risks to check. 1 credit each time, rewrites included.',
    where:
      '/account/paths (Compare in detail on the comparison panel); listed on the Define Your Path report',
    costs: 1,
    comingSoon: false
  },
  {
    id: 'climb_job_title',
    usesAi: true,
    label: 'Climb the Ladder: job title',
    purpose: 'Not built yet (Phase 8): rates how well they fit a job title they type.',
    where: 'Not on the site yet (Climb the Ladder)',
    costs: { base: 1, deeper: 2, deepest: 3 },
    comingSoon: true
  },
  {
    id: 'climb_job_advert',
    usesAi: true,
    label: 'Climb the Ladder: job advert',
    purpose:
      'Not built yet (Phase 8): reads a job advert they paste and rates how well they fit it.',
    where: 'Not on the site yet (Climb the Ladder)',
    costs: { base: 3, deeper: 4, deepest: 5 },
    comingSoon: true
  },
  {
    id: 'climb_interview_prep',
    usesAi: true,
    label: 'Climb the Ladder: interview prep',
    purpose: "Not built yet (Phase 8): interview questions for the role they're aiming at.",
    where: 'Not on the site yet (Climb the Ladder)',
    costs: { base: 3, deeper: 4, deepest: 5 },
    comingSoon: true
  },
  {
    id: 'make_your_case',
    usesAi: true,
    label: 'Make Your Case',
    purpose: 'Not built yet (Phase 7): a pay-rise case and script built from their figures.',
    where: 'Not on the site yet (Make Your Case)',
    costs: { base: 10, deeper: 12, deepest: 15 },
    comingSoon: true
  }
];

/** The tools the credits page prices: everything but a free action. */
export const PRICED_CREDIT_TOOLS: readonly CreditTool[] = TOOL_CREDIT_COSTS.filter(
  (tool) => tool.costs !== 0
);

/** Every tool's current price, from the admin page's saved prices or the defaults. */
export type ToolCreditCostMap = Record<CreditToolId, CreditCosts>;

/** The defaults, before any price is saved. */
export const DEFAULT_TOOL_COSTS: ToolCreditCostMap = Object.fromEntries(
  TOOL_CREDIT_COSTS.map((tool) => [tool.id, tool.costs])
) as ToolCreditCostMap;

/**
 * Same shape as the default: flat for a flat tool, a whole number of at least 1 per depth, or a
 * price by length covering the default's moves (only `base` and `step` are the admin's).
 */
const fitsShape = (value: unknown, fallback: CreditCosts): value is CreditCosts => {
  if (typeof fallback === 'number') {
    return fallback === 0 ? value === 0 : isWhole(value);
  }
  if (isLengthCreditCosts(fallback)) {
    return (
      isLengthCreditCosts(value) &&
      value.baseMoves === fallback.baseMoves &&
      value.stepMoves === fallback.stepMoves
    );
  }
  return (
    typeof value === 'object' &&
    value !== null &&
    !isLengthCreditCosts(value) &&
    AI_DEPTHS.every((depth) => isWhole((value as Record<string, unknown>)[depth]))
  );
};

/**
 * Every tool's price: a saved one when it has the default's shape, else the default. A free
 * action stays free: the admin page can't put a price on it.
 */
export const resolveToolCosts = (
  overrides?: Partial<Record<string, unknown>> | null
): ToolCreditCostMap =>
  Object.fromEntries(
    TOOL_CREDIT_COSTS.map((tool) => {
      const saved = overrides?.[tool.id];
      return [tool.id, fitsShape(saved, tool.costs) ? saved : tool.costs];
    })
  ) as ToolCreditCostMap;

/** What a credit sells for, in pence or cents: in the biggest bundle and in the smallest. */
export const creditUnitPrices = (
  currency: Currency
): { cheapestMinor: number; dearestMinor: number } => {
  const perCredit = CREDIT_BUNDLES.map(
    (bundle) => bundle.prices[currency].amountMinor / bundle.credits
  );
  return { cheapestMinor: Math.min(...perCredit), dearestMinor: Math.max(...perCredit) };
};

/**
 * What a tool costs (openspec spend-credits): its flat price, whatever the option; its price at a
 * depth, which a depth-priced tool must be given; or its price for a number of moves, which a
 * length-priced tool must be given (openspec paths-dive-length). `costs` is the current prices
 * (the server's from `getToolCreditPrices`, the page's from `/api/account/credits`), the defaults
 * without them. The server never takes a price from a request.
 */
export const creditCostFor = (
  toolId: CreditToolId,
  option?: AiDepth | number | null,
  costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS
): number => {
  if (!TOOL_CREDIT_COSTS.some((entry) => entry.id === toolId)) {
    throw new Error('Unknown credit tool.');
  }
  const price = costs[toolId] ?? DEFAULT_TOOL_COSTS[toolId];
  if (typeof price === 'number') {
    return price;
  }
  if (isLengthCreditCosts(price)) {
    if (!isWhole(option)) {
      throw new Error('This tool is priced by length.');
    }
    return lengthCostFor(price, option as number);
  }
  if (!isAiDepth(option)) {
    throw new Error('This tool is priced by depth.');
  }
  return price[option];
};

/** The price of a length-priced tool: the one in `costs`, or its default. */
const lengthPriceOf = (toolId: CreditToolId, costs: ToolCreditCostMap): LengthCreditCosts => {
  const price = costs[toolId] ?? DEFAULT_TOOL_COSTS[toolId];
  if (!isLengthCreditCosts(price)) {
    throw new Error('This tool is not priced by length.');
  }
  return price;
};

/**
 * The lengths a plan can cover on a route of `totalMoves` moves (openspec paths-dive-length): one
 * per price step, the longest moves each price buys, and the whole route last. So no two choices
 * cost the same, and every extension is a paid step up.
 */
export const diveLengthOptions = (
  totalMoves: number,
  costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS
): { moves: number; credits: number }[] => {
  const price = lengthPriceOf('define_your_path_dive', costs);
  const stops: number[] = [];
  for (let moves = price.baseMoves; moves < totalMoves; moves += price.stepMoves) {
    stops.push(moves);
  }
  return [...stops, totalMoves].map((moves) => ({ moves, credits: lengthCostFor(price, moves) }));
};

/**
 * Whether a plan may cover `moves` moves of a route of `totalMoves`: only the lengths the buttons
 * offer. The moves a price step covers are fixed (`fitsShape`), so the defaults are enough. A
 * length between two stops would cost the same as the next one and extend to it for nothing.
 */
export const isOfferedDiveLength = (totalMoves: number, moves: number): boolean =>
  diveLengthOptions(totalMoves).some((option) => option.moves === moves);

/**
 * What extending a plan from `currentMoves` to `targetMoves` costs (openspec paths-dive-length):
 * the gap between the two prices today, never below nothing.
 */
export const extendDiveCostFor = (
  currentMoves: number,
  targetMoves: number,
  costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS
): number =>
  Math.max(
    0,
    creditCostFor('define_your_path_dive', targetMoves, costs) -
      creditCostFor('define_your_path_dive', currentMoves, costs)
  );

/**
 * A tool's price at a depth on the credits page: its flat price on every depth tab, or from its
 * cheapest to its dearest length when it's priced by length (`maxMoves`, the longest route).
 */
export const toolCostAtDepth = (
  tool: CreditTool,
  depth: AiDepth,
  costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS,
  maxMoves = 1
): { min: number; max: number } => {
  const price = costs[tool.id] ?? tool.costs;
  if (typeof price === 'number') {
    return { min: price, max: price };
  }
  if (isLengthCreditCosts(price)) {
    return lengthCostBounds(price, maxMoves);
  }
  return { min: price[depth], max: price[depth] };
};

/**
 * What regenerating a paid report costs (5b decisions, for Phases 6–8): nothing at the depth
 * already paid for or a weaker one, and only the difference at a stronger one.
 */
export const regenerationCostFor = (
  toolId: CreditToolId,
  paidDepth: AiDepth,
  requestedDepth: AiDepth,
  costs: ToolCreditCostMap = DEFAULT_TOOL_COSTS
): number =>
  Math.max(
    0,
    creditCostFor(toolId, requestedDepth, costs) - creditCostFor(toolId, paidDepth, costs)
  );

/** The kinds written today. Readers accept any other kind (a later referral) as it is. */
export const KNOWN_CREDIT_KINDS = ['welcome', 'purchase', 'goodwill', 'refund', 'spend'] as const;
export type KnownCreditKind = (typeof KNOWN_CREDIT_KINDS)[number];

/** 'user': the signed-in user spent the credits themselves. */
export type CreditActorType = 'system' | 'stripe' | 'admin' | 'user';

/** Where a spend's credits came from: the free pool (welcome, goodwill) or one bought bundle. */
export type CreditSpendAllocation = {
  /** 'free', or the purchase entry's id. */
  sourceId: string;
  kind: 'free' | 'purchase';
  amount: number;
};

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
  /** Purchases and refunds only (openspec us-credits): the currency paid in. */
  currency: Currency | null;
  /** Purchases and refunds only: the bundle's price before tax, in pence or cents. */
  priceMinor: number | null;
  /** Purchases and refunds only: the sales tax charged, in cents, or null when none was. */
  taxMinor: number | null;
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
  /** Spends only: what was paid for. */
  toolId: CreditToolId | null;
  depth: AiDepth | null;
  /** Spends only: the saved CV (or, later, report) it was spent on, and its name then. */
  targetId: string | null;
  targetName: string | null;
  allocations: CreditSpendAllocation[] | null;
};

const isInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value);
const stringOrNull = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;
const intOrNull = (value: unknown): number | null => (isInt(value) ? value : null);
const toolIdOrNull = (value: unknown): CreditToolId | null =>
  CREDIT_TOOL_IDS.find((id) => id === value) ?? null;

const parseAllocations = (value: unknown): CreditSpendAllocation[] | null => {
  if (!Array.isArray(value)) {
    return null;
  }
  return value.flatMap((item): CreditSpendAllocation[] => {
    const raw = item as Record<string, unknown> | null;
    if (
      !raw ||
      typeof raw.sourceId !== 'string' ||
      (raw.kind !== 'free' && raw.kind !== 'purchase') ||
      !isInt(raw.amount)
    ) {
      return [];
    }
    return [{ sourceId: raw.sourceId, kind: raw.kind, amount: raw.amount }];
  });
};

const ACTOR_TYPES: readonly CreditActorType[] = ['system', 'stripe', 'admin', 'user'];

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
  const actorType: CreditActorType = ACTOR_TYPES.find((type) => type === raw.actorType) ?? 'system';
  const bundle = creditBundleById(raw.bundleId);
  // an emulator entry written before us-credits holds `pricePence`: pounds, with no tax
  const legacyPence = intOrNull(raw.pricePence);
  const taxMinor = intOrNull(raw.taxMinor);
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
    currency: isCurrency(raw.currency) ? raw.currency : legacyPence !== null ? 'GBP' : null,
    priceMinor: intOrNull(raw.priceMinor) ?? legacyPence,
    taxMinor: taxMinor !== null && taxMinor > 0 ? taxMinor : null,
    stripeCheckoutSessionId: stringOrNull(raw.stripeCheckoutSessionId),
    stripePaymentIntentId: stringOrNull(raw.stripePaymentIntentId),
    stripeRefundId: stringOrNull(raw.stripeRefundId),
    refundableUntil: stringOrNull(raw.refundableUntil),
    remainingCredits: intOrNull(raw.remainingCredits),
    refundedAt: stringOrNull(raw.refundedAt),
    refundedPurchaseId: stringOrNull(raw.refundedPurchaseId),
    toolId: toolIdOrNull(raw.toolId),
    depth: isAiDepth(raw.depth) ? raw.depth : null,
    targetId: stringOrNull(raw.targetId),
    targetName: stringOrNull(raw.targetName),
    allocations: parseAllocations(raw.allocations)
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

export type CreditSpendPlan = {
  balanceAfter: number;
  allocations: CreditSpendAllocation[];
  /** The bought bundles the spend draws from, with what each has left after it. */
  bundleUpdates: { id: string; remainingCredits: number }[];
};

/**
 * How a spend is paid for (5b decisions): free credits first (welcome, goodwill, any later
 * grant), then the oldest bought bundle, so a bundle stays refundable until a spend reaches it.
 * The free pool is whatever the balance holds beyond the unspent bundles. Null when the balance
 * is too low or the cost isn't a positive whole number.
 */
export const planCreditSpend = (
  balance: number,
  entries: readonly CreditLedgerEntry[],
  cost: number
): CreditSpendPlan | null => {
  if (!Number.isInteger(cost) || cost <= 0 || balance < cost) {
    return null;
  }
  const bundles = entries
    .filter(
      (entry) =>
        entry.kind === 'purchase' && entry.refundedAt === null && (entry.remainingCredits ?? 0) > 0
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const bundleTotal = bundles.reduce((sum, entry) => sum + (entry.remainingCredits ?? 0), 0);
  const fromFree = Math.min(cost, Math.max(0, balance - bundleTotal));
  const allocations: CreditSpendAllocation[] =
    fromFree > 0 ? [{ sourceId: 'free', kind: 'free', amount: fromFree }] : [];
  const bundleUpdates: CreditSpendPlan['bundleUpdates'] = [];
  let left = cost - fromFree;
  for (const bundle of bundles) {
    if (left === 0) {
      break;
    }
    const remaining = bundle.remainingCredits ?? 0;
    const take = Math.min(left, remaining);
    allocations.push({ sourceId: bundle.id, kind: 'purchase', amount: take });
    bundleUpdates.push({ id: bundle.id, remainingCredits: remaining - take });
    left -= take;
  }
  return { balanceAfter: balance - cost, allocations, bundleUpdates };
};

/** What a spend drew from free credits and from bought ones, and what the bought ones earned. */
export type CreditSpendIncome = {
  creditsFromFree: number;
  creditsBought: number;
  /** Before tax, in pence and cents: each bought credit at its own bundle's price. */
  incomeMinor: Record<Currency, number>;
};

/**
 * A spend's income (openspec ai-usage-tracking, design §4), from its allocations and the ledger's
 * purchase entries: a free credit (welcome, goodwill) earns nothing, a bought one its bundle's
 * price before tax over the bundle's credits. A purchase it can't price counts as bought, earning 0.
 */
export const spendIncomeOf = (
  allocations: readonly CreditSpendAllocation[],
  entries: readonly CreditLedgerEntry[]
): CreditSpendIncome => {
  const income: CreditSpendIncome = {
    creditsFromFree: 0,
    creditsBought: 0,
    incomeMinor: { GBP: 0, USD: 0 }
  };
  for (const allocation of allocations) {
    if (allocation.kind === 'free') {
      income.creditsFromFree += allocation.amount;
      continue;
    }
    income.creditsBought += allocation.amount;
    const purchase = entries.find((entry) => entry.id === allocation.sourceId);
    const bundle = creditBundleById(purchase?.bundleId);
    if (purchase?.currency && purchase.priceMinor !== null && bundle) {
      income.incomeMinor[purchase.currency] +=
        (purchase.priceMinor / bundle.credits) * allocation.amount;
    }
  }
  income.incomeMinor = {
    GBP: Math.round(income.incomeMinor.GBP * 100) / 100,
    USD: Math.round(income.incomeMinor.USD * 100) / 100
  };
  return income;
};

const RETURN_PATH_MAX_LENGTH = 200;
const RETURN_PATH_REFUSED = ['/account/login', '/account/signup', '/account/credits'];

/**
 * Where checkout sends the user back to (5b decisions): only one of our own `/account/…` pages,
 * never a full URL or another site, and never the credits page itself or a sign-in page.
 */
export const safeConsumerReturnPath = (value: unknown): string | null => {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > RETURN_PATH_MAX_LENGTH ||
    // a '#' would swallow the toppedUp the credits page adds on the way back
    // eslint-disable-next-line no-control-regex
    /[\u0000-\u001f\u007f\\#]/.test(value) ||
    !/^\/account(?:\/|\?|$)/.test(value) ||
    value.includes('//')
  ) {
    return null;
  }
  const path = value.split('?')[0]!.replace(/\/+$/, '');
  if (RETURN_PATH_REFUSED.includes(path) || path.includes('..')) {
    return null;
  }
  return value;
};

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
  currency: Currency | null;
  priceMinor: number | null;
  taxMinor: number | null;
  /** Set only while the purchase can still be refunded. */
  refundableUntil: string | null;
  refundedAt: string | null;
  /** Spends only: what was paid for, at what depth, and the CV's name at the time. */
  toolId: CreditToolId | null;
  depth: AiDepth | null;
  targetName: string | null;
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
  currency: entry.currency,
  priceMinor: entry.priceMinor,
  taxMinor: entry.taxMinor,
  refundableUntil: isPurchaseRefundable(entry, balance, nowMs) ? entry.refundableUntil : null,
  refundedAt: entry.refundedAt,
  toolId: entry.toolId,
  depth: entry.depth,
  targetName: entry.targetName
});

/** `GET /api/account/credits`. */
export type ConsumerCreditsResponse = {
  balance: number;
  gauge: CreditGauge;
  entries: CreditHistoryEntry[];
  /** With `?sessionId=`: the purchase that session added, once the webhook has written it. */
  checkoutFulfilled: { credits: number } | null;
  /** What new purchases are paid in: where the user lives (openspec us-credits). */
  currency: Currency;
  /** Every tool's current price (openspec ai-usage-tracking), so the pages show what's charged. */
  toolCosts: ToolCreditCostMap;
};

/** What a purchase or refund came to, tax included, in pence or cents. */
export const creditTotalMinor = (entry: {
  priceMinor: number | null;
  taxMinor: number | null;
}): number => (entry.priceMinor ?? 0) + (entry.taxMinor ?? 0);
