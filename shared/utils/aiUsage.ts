/**
 * AI and charged-action usage (openspec ai-usage-tracking, design §4, §5, §7, §9): the records and
 * running totals the server keeps, the cost spread kept as a small histogram, the saved credit
 * prices with their next-day start, and the admin page's rows. Pure, so the server and the admin
 * page share it.
 */
import type { AiDepth } from './cvRead';
import { AI_DEPTHS, isAiDepth } from './cvRead';
import type { ConsumerCountry } from './consumerAccount';
import type { CreditCosts, CreditToolId, LengthCreditCosts, ToolCreditCostMap } from './credits';
import {
  creditUnitPrices,
  isLengthCreditCosts,
  lengthCostFor,
  resolveToolCosts,
  TOOL_CREDIT_COSTS
} from './credits';
import type { Currency } from './exchangeRate';
import { PATH_DIVE_MAX_STEPS } from './pathDive';

export type AiUsageOutcome = 'worked' | 'failed' | 'timed_out';

/**
 * A path plan's length bands (openspec paths-dive-length): the moves each price step covers, up to
 * the longest route. They follow the plan's price by length, whose moves are fixed
 * (`diveLengthOptions`); a test keeps the two in step.
 */
export const PATH_DIVE_LENGTH_BANDS = ['1-5', '6-10', '11-15'] as const;
export type PathDiveLengthBand = (typeof PATH_DIVE_LENGTH_BANDS)[number];
/** The band of a plan's moves, or `extend` for a call that lengthens a plan. */
export type AiUsageLengthBand = PathDiveLengthBand | 'extend';

const bandRange = (band: PathDiveLengthBand): [number, number] =>
  band.split('-').map(Number) as [number, number];

/** The band a plan of `moves` moves falls in; the last one past the longest route. */
export const lengthBandFor = (moves: number): PathDiveLengthBand =>
  PATH_DIVE_LENGTH_BANDS.find((band) => moves <= bandRange(band)[1]) ??
  PATH_DIVE_LENGTH_BANDS[PATH_DIVE_LENGTH_BANDS.length - 1]!;

/** The most moves a band covers: what its price is worked out at. */
export const lengthBandMaxMoves = (band: PathDiveLengthBand): number =>
  Math.min(bandRange(band)[1], PATH_DIVE_MAX_STEPS);

const isLengthBand = (value: unknown): value is PathDiveLengthBand =>
  (PATH_DIVE_LENGTH_BANDS as readonly unknown[]).includes(value);

/**
 * What the admin page has a row for within a tool: a depth for a depth-priced tool, a length band
 * or `extend` for a length-priced one, null for one price.
 */
export type AiUsageSlice = AiDepth | AiUsageLengthBand | null;

/**
 * One use, as stored in `ai_usage_records`: never CV text, a name, an email, a user id, what it
 * was used on, or any time finer than the month (design §4).
 */
export type AiUsageRecord = {
  toolId: CreditToolId;
  usesAi: boolean;
  model: string | null;
  depth: AiDepth | null;
  /** A path plan's moves written in this call (the new ones for an extension); null otherwise. */
  moves?: number | null;
  /** A path plan's length band, or `extend`; null for any other tool. */
  lengthBand?: AiUsageLengthBand | null;
  /** Null for an action with no AI, or a call that failed before the API reported usage. */
  inputTokens: number | null;
  outputTokens: number | null;
  cacheWriteTokens: number | null;
  cacheReadTokens: number | null;
  /** Worked out when the record was made; null when unknown (no usage, or an unpriced model). */
  costUsd: number | null;
  pricingCheckedAt: string | null;
  durationMs: number;
  outcome: AiUsageOutcome;
  creditsCharged: number;
  creditsFromFree: number;
  creditsBought: number;
  /** What the bought credits earned, before tax, in pence and cents. */
  incomeMinor: Record<Currency, number>;
  country: ConsumerCountry;
  /** `YYYY-MM`, UTC: the only time kept. */
  month: string;
};

/** The month of a moment, UTC. */
export const monthUtc = (at: Date): string => at.toISOString().slice(0, 7);

/**
 * Upper edges of the cost histogram, in US dollars: fine where reads cost cents, coarse above a
 * dollar. A cost above the last edge goes in one more bucket.
 */
export const COST_BUCKET_BOUNDS_USD: readonly number[] = [
  0.001, 0.002, 0.003, 0.004, 0.005, 0.006, 0.007, 0.008, 0.009, 0.01, 0.015, 0.02, 0.025, 0.03,
  0.035, 0.04, 0.045, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16, 0.17,
  0.18, 0.19, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.8, 1, 1.5, 2, 5
];

/** The bucket a cost goes in: the first edge at or above it, or the overflow bucket. */
export const costBucketIndex = (costUsd: number): number => {
  const index = COST_BUCKET_BOUNDS_USD.findIndex((bound) => costUsd <= bound);
  return index === -1 ? COST_BUCKET_BOUNDS_USD.length : index;
};

/**
 * A quantile of the costs from their histogram: the upper edge of the bucket it falls in (the
 * overflow bucket reports the last edge), or null with no costs.
 */
export const percentileFromCostBuckets = (
  buckets: Readonly<Record<string, number>>,
  quantile: number
): number | null => {
  const counts = Array.from({ length: COST_BUCKET_BOUNDS_USD.length + 1 }, (_, index) => {
    const value = buckets[String(index)];
    return typeof value === 'number' && value > 0 ? value : 0;
  });
  const total = counts.reduce((sum, value) => sum + value, 0);
  if (total === 0) {
    return null;
  }
  const target = Math.max(1, Math.ceil(total * quantile));
  let seen = 0;
  for (const [index, value] of counts.entries()) {
    seen += value;
    if (seen >= target) {
      return COST_BUCKET_BOUNDS_USD[Math.min(index, COST_BUCKET_BOUNDS_USD.length - 1)]!;
    }
  }
  return COST_BUCKET_BOUNDS_USD[COST_BUCKET_BOUNDS_USD.length - 1]!;
};

/** The running totals for one tool, depth and period (a month, or `total`). */
export type AiUsageStats = {
  count: number;
  workedCount: number;
  failedCount: number;
  timedOutCount: number;
  creditsSum: number;
  creditsFromFreeSum: number;
  creditsBoughtSum: number;
  incomeMinorSum: Record<Currency, number>;
  /** Uses with a known cost: the averages and the spread count only these. */
  costCount: number;
  costSumUsd: number;
  durationSumMs: number;
  costBuckets: Record<string, number>;
};

const num = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0;

/** A stored summary as totals, with anything missing or broken as nothing. */
export const toUsageStats = (data: unknown): AiUsageStats => {
  const value = (data ?? {}) as Record<string, unknown>;
  const income = (value.incomeMinorSum ?? {}) as Record<string, unknown>;
  const buckets = (value.costBuckets ?? {}) as Record<string, unknown>;
  return {
    count: num(value.count),
    workedCount: num(value.workedCount),
    failedCount: num(value.failedCount),
    timedOutCount: num(value.timedOutCount),
    creditsSum: num(value.creditsSum),
    creditsFromFreeSum: num(value.creditsFromFreeSum),
    creditsBoughtSum: num(value.creditsBoughtSum),
    incomeMinorSum: { GBP: num(income.GBP), USD: num(income.USD) },
    costCount: num(value.costCount),
    costSumUsd: num(value.costSumUsd),
    durationSumMs: num(value.durationSumMs),
    costBuckets: Object.fromEntries(
      Object.entries(buckets)
        .map(([key, count]) => [key, num(count)] as const)
        .filter(([, count]) => count > 0)
    )
  };
};

/**
 * `{toolId}__{slice}__{month or total}`: one summary doc for each of the admin page's rows. A tool
 * with one price has one row, so its uses are filed under `flat` whatever depth the AI ran at (the
 * free CV score reads at Base); the record itself keeps the depth. A depth-priced tool files under
 * the depth; a length-priced one under the plan's length band or `extend` (openspec
 * paths-dive-length), never its depth, which is always the same.
 */
export const summaryDocId = (toolId: CreditToolId, slice: AiUsageSlice, period: string): string => {
  const costs = TOOL_CREDIT_COSTS.find((tool) => tool.id === toolId)?.costs;
  if (typeof costs === 'number') {
    return `${toolId}__flat__${period}`;
  }
  if (isLengthCreditCosts(costs)) {
    const band = slice === 'extend' || isLengthBand(slice) ? slice : 'flat';
    return `${toolId}__${band}__${period}`;
  }
  return `${toolId}__${isAiDepth(slice) ? slice : 'flat'}__${period}`;
};

/** The rows a tool has on the admin page: one, one per depth, or one per length band and extend. */
export const toolSlices = (costs: CreditCosts): AiUsageSlice[] =>
  typeof costs === 'number'
    ? [null]
    : isLengthCreditCosts(costs)
      ? [...PATH_DIVE_LENGTH_BANDS, 'extend']
      : [...AI_DEPTHS];

// --- saved credit prices ------------------------------------------------------------------------

/** A saved price, starting at `from`: the next midnight UK time after it was saved. */
export type PendingCreditPrice = { costs: CreditCosts; from: string };

/** One tool's saved price in `consumer_tool_settings/credit_prices`. */
export type StoredToolCreditPrice = {
  costs?: CreditCosts;
  pending?: PendingCreditPrice | null;
  /** Room for a later offer price with an end date (BACKLOG.md); never written yet. */
  promo?: { costs: CreditCosts; endsAt: string } | null;
};

export type StoredCreditPricesDoc = {
  prices?: Partial<Record<CreditToolId, StoredToolCreditPrice>>;
};

const londonParts = (at: Date): { year: number; month: number; day: number; hour: number } => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(at);
  const part = (type: string): number => Number(parts.find((entry) => entry.type === type)?.value);
  return { year: part('year'), month: part('month'), day: part('day'), hour: part('hour') };
};

/**
 * The next midnight UK time after `at` (Josh, 31 Dec 2026: a price change starts the next day).
 * UK midnight is 00:00 UTC in winter and 23:00 UTC the day before in summer; the clocks change at
 * 01:00 UTC, never at midnight, so one of the two is always it.
 */
export const nextUkMidnight = (at: Date): Date => {
  const today = londonParts(at);
  const target = new Date(Date.UTC(today.year, today.month - 1, today.day + 1));
  const winter = target;
  const summer = new Date(target.getTime() - 60 * 60 * 1000);
  const isMidnight = (candidate: Date): boolean => {
    const local = londonParts(candidate);
    return (
      local.hour === 0 &&
      local.day === target.getUTCDate() &&
      local.month === target.getUTCMonth() + 1
    );
  };
  return isMidnight(summer) ? summer : winter;
};

/** The saved prices in force at `now`: a pending price once it has started, else the saved one. */
export const effectiveToolCosts = (
  doc: StoredCreditPricesDoc | null | undefined,
  now: Date
): ToolCreditCostMap => {
  const overrides: Partial<Record<string, unknown>> = {};
  for (const [toolId, stored] of Object.entries(doc?.prices ?? {})) {
    if (!stored) {
      continue;
    }
    const started = stored.pending && Date.parse(stored.pending.from) <= now.getTime();
    overrides[toolId] = started ? stored.pending!.costs : stored.costs;
  }
  return resolveToolCosts(overrides);
};

/** The pending prices that haven't started yet, for the admin page. */
export const upcomingToolCosts = (
  doc: StoredCreditPricesDoc | null | undefined,
  now: Date
): Partial<Record<CreditToolId, PendingCreditPrice>> => {
  const upcoming: Partial<Record<CreditToolId, PendingCreditPrice>> = {};
  for (const [toolId, stored] of Object.entries(doc?.prices ?? {})) {
    if (stored?.pending && Date.parse(stored.pending.from) > now.getTime()) {
      upcoming[toolId as CreditToolId] = stored.pending;
    }
  }
  return upcoming;
};

/** `PATCH /api/admin/ai-usage/prices`: new prices from the next UK midnight, and any to cancel. */
export type CreditPriceUpdate = {
  prices: Partial<Record<CreditToolId, CreditCosts>>;
  cancel: CreditToolId[];
};

const isWholePrice = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1000;

/**
 * A length tool's new price from `{ base, step }` (the moves they cover may be sent too, but only
 * as they are), or null when it isn't valid.
 */
const lengthPriceUpdate = (
  costs: unknown,
  fallback: LengthCreditCosts
): LengthCreditCosts | null => {
  if (typeof costs !== 'object' || costs === null) {
    return null;
  }
  const value = costs as Record<string, unknown>;
  const keys = Object.keys(value);
  const fixed = (key: 'baseMoves' | 'stepMoves'): boolean =>
    value[key] === undefined || value[key] === fallback[key];
  if (
    keys.some((key) => !['base', 'step', 'baseMoves', 'stepMoves'].includes(key)) ||
    !isWholePrice(value.base) ||
    !isWholePrice(value.step) ||
    !fixed('baseMoves') ||
    !fixed('stepMoves')
  ) {
    return null;
  }
  return {
    base: value.base,
    baseMoves: fallback.baseMoves,
    stepMoves: fallback.stepMoves,
    step: value.step
  };
};

/**
 * A price update, or null when any part of it isn't valid: only known, priced tools; a flat tool
 * a whole number of at least 1, a depth tool one for every depth, a length tool a base and a step;
 * and something to do.
 */
export const validateCreditPriceUpdate = (body: unknown): CreditPriceUpdate | null => {
  const value = (body ?? {}) as { prices?: unknown; cancel?: unknown };
  const prices: CreditPriceUpdate['prices'] = {};
  if (value.prices !== undefined) {
    if (typeof value.prices !== 'object' || value.prices === null) {
      return null;
    }
    for (const [toolId, costs] of Object.entries(value.prices)) {
      const tool = TOOL_CREDIT_COSTS.find((entry) => entry.id === toolId);
      if (!tool || tool.costs === 0) {
        return null;
      }
      if (typeof tool.costs === 'number') {
        if (!isWholePrice(costs)) {
          return null;
        }
        prices[tool.id] = costs;
        continue;
      }
      if (isLengthCreditCosts(tool.costs)) {
        const update = lengthPriceUpdate(costs, tool.costs);
        if (!update) {
          return null;
        }
        prices[tool.id] = update;
        continue;
      }
      const byDepth = (costs ?? {}) as Record<string, unknown>;
      if (
        typeof costs !== 'object' ||
        costs === null ||
        Object.keys(byDepth).some((key) => !isAiDepth(key)) ||
        !AI_DEPTHS.every((depth) => isWholePrice(byDepth[depth]))
      ) {
        return null;
      }
      prices[tool.id] = {
        base: byDepth.base,
        deeper: byDepth.deeper,
        deepest: byDepth.deepest
      } as Record<AiDepth, number>;
    }
  }
  const cancel: CreditToolId[] = [];
  if (value.cancel !== undefined) {
    if (!Array.isArray(value.cancel)) {
      return null;
    }
    for (const toolId of value.cancel) {
      const tool = TOOL_CREDIT_COSTS.find((entry) => entry.id === toolId);
      if (!tool || tool.costs === 0 || toolId in prices) {
        return null;
      }
      cancel.push(tool.id);
    }
  }
  return Object.keys(prices).length || cancel.length ? { prices, cancel } : null;
};

/** One change in a price-history entry. */
export type CreditPriceChange = {
  toolId: CreditToolId;
  depth: AiDepth | null;
  /** Which part of a price by length changed; absent for any other price. */
  part?: 'base' | 'step' | null;
  previousCost: number;
  newCost: number;
};

export type CreditPriceHistoryEntry = {
  id: string;
  changedAt: string;
  adminEmail: string | null;
  /** When the change starts; null for a cancel. */
  effectiveFrom: string | null;
  kind: 'scheduled' | 'cancelled';
  changes: CreditPriceChange[];
};

// --- the admin page -----------------------------------------------------------------------------

/** One period's figures for a row, worked out from its totals. */
export type AiUsagePeriodView = AiUsageStats & {
  avgCostUsd: number | null;
  medianCostUsd: number | null;
  p90CostUsd: number | null;
  avgDurationMs: number | null;
  /** Average income per charged use, pence and cents: what requests actually earned. */
  avgIncomeMinor: Record<Currency, number | null>;
};

export const toPeriodView = (stats: AiUsageStats): AiUsagePeriodView => ({
  ...stats,
  avgCostUsd: stats.costCount > 0 ? stats.costSumUsd / stats.costCount : null,
  medianCostUsd: percentileFromCostBuckets(stats.costBuckets, 0.5),
  p90CostUsd: percentileFromCostBuckets(stats.costBuckets, 0.9),
  avgDurationMs: stats.count > 0 ? stats.durationSumMs / stats.count : null,
  avgIncomeMinor: {
    GBP: stats.workedCount > 0 ? stats.incomeMinorSum.GBP / stats.workedCount : null,
    USD: stats.workedCount > 0 ? stats.incomeMinorSum.USD / stats.workedCount : null
  }
});

/**
 * One row of the admin page: a tool, at one depth when it's priced by depth, or one length band
 * (or its extensions) when it's priced by length.
 */
export type AdminAiUsageRow = {
  toolId: CreditToolId;
  label: string;
  /** What the tool is for and where on the site it's used (Josh, 1 Jan 2027). */
  purpose: string;
  where: string;
  usesAi: boolean;
  comingSoon: boolean;
  depth: AiDepth | null;
  /** A length-priced tool's band, or `extend`; null otherwise. */
  lengthBand: AiUsageLengthBand | null;
  /** It can be given a price (not a free action). */
  priced: boolean;
  /**
   * What the row's price input edits: the flat price, its depth's, a length price's base (the
   * first band) or step (the second); null where there's nothing to edit here.
   */
  editable: 'flat' | 'depth' | 'length_base' | 'length_step' | null;
  /** Null for extensions, which cost the gap between two lengths. */
  currentCost: number | null;
  /** A saved price still to start, at this depth or band. */
  pending: { cost: number; from: string } | null;
  month: AiUsagePeriodView;
  total: AiUsagePeriodView;
};

export type AdminAiUsageResponse = {
  month: string;
  pricingCheckedAt: string;
  unitPrices: Record<Currency, { cheapestMinor: number; dearestMinor: number }>;
  /** The latest ECB rate, for costs in pounds; null when none is stored. */
  usdPerGbp: number | null;
  rows: AdminAiUsageRow[];
  history: CreditPriceHistoryEntry[];
};

/** A row's price: flat, at its depth, or at its band's longest plan; none for extensions. */
const costAt = (costs: CreditCosts, slice: AiUsageSlice): number | null => {
  if (typeof costs === 'number') {
    return costs;
  }
  if (isLengthCreditCosts(costs)) {
    return isLengthBand(slice) ? lengthCostFor(costs, lengthBandMaxMoves(slice)) : null;
  }
  return costs[isAiDepth(slice) ? slice : 'base'];
};

/** What a row's price input edits: see `AdminAiUsageRow.editable`. */
const editableOf = (
  tool: (typeof TOOL_CREDIT_COSTS)[number],
  slice: AiUsageSlice
): AdminAiUsageRow['editable'] => {
  if (tool.costs === 0) {
    return null;
  }
  if (typeof tool.costs === 'number') {
    return 'flat';
  }
  if (isLengthCreditCosts(tool.costs)) {
    return slice === PATH_DIVE_LENGTH_BANDS[0]
      ? 'length_base'
      : slice === PATH_DIVE_LENGTH_BANDS[1]
        ? 'length_step'
        : null;
  }
  return 'depth';
};

/** The admin page's rows, built from the one tool list: a new tool shows with no page change. */
export const buildAdminAiUsageRows = (
  costs: ToolCreditCostMap,
  upcoming: Partial<Record<CreditToolId, PendingCreditPrice>>,
  stats: (toolId: CreditToolId, slice: AiUsageSlice, period: 'month' | 'total') => AiUsageStats
): AdminAiUsageRow[] =>
  TOOL_CREDIT_COSTS.flatMap((tool) =>
    toolSlices(tool.costs).map((slice) => {
      const pending = upcoming[tool.id];
      const pendingCost = pending ? costAt(pending.costs, slice) : null;
      return {
        toolId: tool.id,
        label: tool.label,
        purpose: tool.purpose,
        where: tool.where,
        usesAi: tool.usesAi,
        comingSoon: tool.comingSoon,
        depth: isAiDepth(slice) ? slice : null,
        lengthBand: slice === 'extend' || isLengthBand(slice) ? slice : null,
        priced: tool.costs !== 0,
        editable: editableOf(tool, slice),
        currentCost: costAt(costs[tool.id], slice),
        pending: pending && pendingCost !== null ? { cost: pendingCost, from: pending.from } : null,
        month: toPeriodView(stats(tool.id, slice, 'month')),
        total: toPeriodView(stats(tool.id, slice, 'total'))
      };
    })
  );

/** What a credit sells for in each currency, for the admin page. */
export const adminUnitPrices = (): AdminAiUsageResponse['unitPrices'] => ({
  GBP: creditUnitPrices('GBP'),
  USD: creditUnitPrices('USD')
});

/**
 * The margin of one use at a credit price, in pence or cents: what its credits sell for, less its
 * AI cost in that currency. Null when the cost is unknown or can't be put in pounds.
 */
export const marginMinor = (
  credits: number,
  pricePerCreditMinor: number,
  costUsd: number | null,
  currency: Currency,
  usdPerGbp: number | null
): number | null => {
  if (costUsd === null) {
    return null;
  }
  // an action with no AI costs nothing, so it needs no exchange rate
  if (costUsd === 0) {
    return credits * pricePerCreditMinor;
  }
  const costMinor =
    currency === 'USD' ? costUsd * 100 : usdPerGbp ? (costUsd / usdPerGbp) * 100 : null;
  return costMinor === null ? null : credits * pricePerCreditMinor - costMinor;
};
