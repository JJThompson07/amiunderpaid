import {
  adminUnitPrices,
  buildAdminAiUsageRows,
  COST_BUCKET_BOUNDS_USD,
  costBucketIndex,
  effectiveToolCosts,
  lengthBandFor,
  lengthBandMaxMoves,
  marginMinor,
  monthUtc,
  nextUkMidnight,
  PATH_DIVE_LENGTH_BANDS,
  percentileFromCostBuckets,
  summaryDocId,
  toolSlices,
  toPeriodView,
  toUsageStats,
  upcomingToolCosts,
  validateCreditPriceUpdate
} from '../aiUsage';
import { DEFAULT_TOOL_COSTS, diveLengthOptions, TOOL_CREDIT_COSTS } from '../credits';
import { PATH_DIVE_MAX_STEPS } from '../pathDive';
import { describe, expect, it } from 'vitest';

describe('monthUtc and summaryDocId', () => {
  it('keeps only the UTC month', () => {
    expect(monthUtc(new Date('2026-12-31T23:59:59.999Z'))).toBe('2026-12');
  });

  it('names one summary per tool, depth and period', () => {
    expect(summaryDocId('cv_reread', 'deeper', '2026-12')).toBe('cv_reread__deeper__2026-12');
    expect(summaryDocId('define_your_path', null, 'total')).toBe('define_your_path__flat__total');
    // a one-price tool has one row, whatever depth its AI ran at
    expect(summaryDocId('cv_score', 'base', '2026-12')).toBe('cv_score__flat__2026-12');
    // a depth-priced tool with no depth (never sent) still lands somewhere
    expect(summaryDocId('cv_reread', null, 'total')).toBe('cv_reread__flat__total');
    expect(summaryDocId('cv_reread', '4-5', 'total')).toBe('cv_reread__flat__total');
  });

  it('files a path plan under its length band or extend, never its depth (paths-dive-length)', () => {
    expect(summaryDocId('define_your_path_dive', '4-5', '2027-01')).toBe(
      'define_your_path_dive__4-5__2027-01'
    );
    expect(summaryDocId('define_your_path_dive', 'extend', 'total')).toBe(
      'define_your_path_dive__extend__total'
    );
    expect(summaryDocId('define_your_path_dive', 'deeper', 'total')).toBe(
      'define_your_path_dive__flat__total'
    );
  });
});

describe('path plan length bands', () => {
  it('follow the price steps, up to the longest route', () => {
    const stops = diveLengthOptions(PATH_DIVE_MAX_STEPS).map((option) => option.moves);
    expect(PATH_DIVE_LENGTH_BANDS.map(lengthBandMaxMoves)).toEqual(stops);
  });

  it('puts each number of moves in its band', () => {
    expect([1, 3, 4, 5, 6, 14, 15, 16].map(lengthBandFor)).toEqual([
      '1-3',
      '1-3',
      '4-5',
      '4-5',
      '6-7',
      '14-15',
      '14-15',
      '14-15'
    ]);
  });

  it('gives a tool a row per band and for extensions, per depth, or one', () => {
    expect(toolSlices(DEFAULT_TOOL_COSTS.define_your_path_dive)).toEqual([
      ...PATH_DIVE_LENGTH_BANDS,
      'extend'
    ]);
    expect(toolSlices(DEFAULT_TOOL_COSTS.cv_reread)).toEqual(['base', 'deeper', 'deepest']);
    expect(toolSlices(1)).toEqual([null]);
  });
});

describe('the cost histogram', () => {
  it('puts a cost in the first bucket at or above it, or the overflow bucket', () => {
    expect(costBucketIndex(0)).toBe(0);
    expect(costBucketIndex(0.001)).toBe(0);
    expect(costBucketIndex(0.0011)).toBe(1);
    expect(costBucketIndex(4.99)).toBe(COST_BUCKET_BOUNDS_USD.length - 1);
    expect(costBucketIndex(12)).toBe(COST_BUCKET_BOUNDS_USD.length);
  });

  it('reads the median and 90th percentile from the buckets', () => {
    // nine cheap reads and one dear one
    const buckets = { [costBucketIndex(0.004)]: 9, [costBucketIndex(0.3)]: 1 };
    expect(percentileFromCostBuckets(buckets, 0.5)).toBe(0.004);
    expect(percentileFromCostBuckets(buckets, 0.9)).toBe(0.004);
    expect(percentileFromCostBuckets(buckets, 1)).toBe(0.3);
  });

  it('reports the last edge for the overflow bucket, and nothing with no costs', () => {
    expect(percentileFromCostBuckets({ [COST_BUCKET_BOUNDS_USD.length]: 2 }, 0.5)).toBe(5);
    expect(percentileFromCostBuckets({}, 0.5)).toBeNull();
    expect(percentileFromCostBuckets({ '0': -3, '1': 'x' as unknown as number }, 0.5)).toBeNull();
  });
});

describe('toUsageStats and toPeriodView', () => {
  it('reads a stored summary, with anything missing or broken as nothing', () => {
    const stats = toUsageStats({
      count: 4,
      workedCount: 3,
      failedCount: 1,
      creditsSum: 6,
      creditsBoughtSum: 4,
      incomeMinorSum: { GBP: 40 },
      costCount: 3,
      costSumUsd: 0.09,
      durationSumMs: 20000,
      costBuckets: { '5': 3, '6': 0, '7': 'x' }
    });
    expect(stats).toMatchObject({
      count: 4,
      timedOutCount: 0,
      creditsFromFreeSum: 0,
      incomeMinorSum: { GBP: 40, USD: 0 },
      costBuckets: { '5': 3 }
    });
    expect(toUsageStats(undefined).count).toBe(0);
  });

  it('works out averages over the uses with a known cost', () => {
    const view = toPeriodView(
      toUsageStats({
        count: 4,
        workedCount: 2,
        costCount: 2,
        costSumUsd: 0.02,
        durationSumMs: 8000,
        incomeMinorSum: { GBP: 30, USD: 0 },
        costBuckets: { [costBucketIndex(0.01)]: 2 }
      })
    );
    expect(view.avgCostUsd).toBe(0.01);
    expect(view.medianCostUsd).toBe(0.01);
    expect(view.avgDurationMs).toBe(2000);
    expect(view.avgIncomeMinor).toEqual({ GBP: 15, USD: 0 });
  });

  it('has no averages with nothing recorded', () => {
    const view = toPeriodView(toUsageStats({}));
    expect(view).toMatchObject({
      avgCostUsd: null,
      medianCostUsd: null,
      p90CostUsd: null,
      avgDurationMs: null,
      avgIncomeMinor: { GBP: null, USD: null }
    });
  });
});

describe('nextUkMidnight', () => {
  it('is 00:00 UTC in winter', () => {
    expect(nextUkMidnight(new Date('2026-12-31T15:00:00Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z'
    );
    // a second before midnight still waits for it
    expect(nextUkMidnight(new Date('2026-12-31T23:59:59Z')).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z'
    );
    // at midnight, the next one
    expect(nextUkMidnight(new Date('2027-01-01T00:00:00Z')).toISOString()).toBe(
      '2027-01-02T00:00:00.000Z'
    );
  });

  it('is 23:00 UTC the day before in summer', () => {
    expect(nextUkMidnight(new Date('2027-07-10T12:00:00Z')).toISOString()).toBe(
      '2027-07-10T23:00:00.000Z'
    );
    // 23:30 UTC in summer is already the next day in the UK
    expect(nextUkMidnight(new Date('2027-07-10T23:30:00Z')).toISOString()).toBe(
      '2027-07-11T23:00:00.000Z'
    );
  });

  it('is right on both clock-change days', () => {
    // clocks go forward 28 Mar 2027 at 01:00 UTC: that midnight was still GMT
    expect(nextUkMidnight(new Date('2027-03-27T12:00:00Z')).toISOString()).toBe(
      '2027-03-28T00:00:00.000Z'
    );
    expect(nextUkMidnight(new Date('2027-03-28T12:00:00Z')).toISOString()).toBe(
      '2027-03-28T23:00:00.000Z'
    );
    // clocks go back 31 Oct 2027 at 01:00 UTC: that midnight was still BST
    expect(nextUkMidnight(new Date('2027-10-30T12:00:00Z')).toISOString()).toBe(
      '2027-10-30T23:00:00.000Z'
    );
    expect(nextUkMidnight(new Date('2027-10-31T12:00:00Z')).toISOString()).toBe(
      '2027-11-01T00:00:00.000Z'
    );
  });
});

describe('effectiveToolCosts and upcomingToolCosts', () => {
  const doc = {
    prices: {
      cv_reread: {
        costs: { base: 1, deeper: 3, deepest: 3 },
        pending: { costs: { base: 2, deeper: 4, deepest: 5 }, from: '2027-01-01T00:00:00.000Z' }
      },
      define_your_path: { pending: { costs: 2, from: '2027-01-01T00:00:00.000Z' } }
    }
  };

  it('keeps the saved price until a pending one starts', () => {
    const before = effectiveToolCosts(doc, new Date('2026-12-31T23:59:59Z'));
    expect(before.cv_reread).toEqual({ base: 1, deeper: 3, deepest: 3 });
    // never saved: the default
    expect(before.define_your_path).toBe(1);
    expect(upcomingToolCosts(doc, new Date('2026-12-31T23:59:59Z'))).toEqual({
      cv_reread: doc.prices.cv_reread.pending,
      define_your_path: doc.prices.define_your_path.pending
    });
  });

  it('uses the pending price from its start, with nothing to run', () => {
    const after = effectiveToolCosts(doc, new Date('2027-01-01T00:00:00Z'));
    expect(after.cv_reread).toEqual({ base: 2, deeper: 4, deepest: 5 });
    expect(after.define_your_path).toBe(2);
    expect(upcomingToolCosts(doc, new Date('2027-01-01T00:00:00Z'))).toEqual({});
  });

  it('reads a missing or empty doc as the defaults', () => {
    expect(effectiveToolCosts(null, new Date())).toEqual(DEFAULT_TOOL_COSTS);
    expect(effectiveToolCosts({ prices: { cv_reread: undefined } }, new Date())).toEqual(
      DEFAULT_TOOL_COSTS
    );
    expect(upcomingToolCosts(undefined, new Date())).toEqual({});
  });
});

describe('validateCreditPriceUpdate', () => {
  it('takes whole prices of the right shape and tools to cancel', () => {
    expect(
      validateCreditPriceUpdate({
        prices: { cv_reread: { base: 1, deeper: 3, deepest: 3 }, define_your_path: 2 },
        cancel: ['make_your_case']
      })
    ).toEqual({
      prices: { cv_reread: { base: 1, deeper: 3, deepest: 3 }, define_your_path: 2 },
      cancel: ['make_your_case']
    });
    expect(
      validateCreditPriceUpdate({ prices: { define_your_path_dive: { base: 3, step: 2 } } })
    ).toEqual({
      prices: { define_your_path_dive: { base: 3, baseMoves: 3, stepMoves: 2, step: 2 } },
      cancel: []
    });
    // the moves may come back as they are, but not changed
    expect(
      validateCreditPriceUpdate({
        prices: { define_your_path_dive: { base: 2, baseMoves: 3, stepMoves: 2, step: 1 } }
      })?.prices.define_your_path_dive
    ).toEqual({ base: 2, baseMoves: 3, stepMoves: 2, step: 1 });
    expect(validateCreditPriceUpdate({ cancel: ['define_your_path'] })).toEqual({
      prices: {},
      cancel: ['define_your_path']
    });
  });

  it('refuses anything else', () => {
    const bad: unknown[] = [
      null,
      {},
      { prices: {} },
      { prices: 'cheap' },
      { prices: { mystery: 1 } },
      { prices: { cv_score: 1 } },
      { prices: { define_your_path: 0 } },
      { prices: { define_your_path: 1.5 } },
      { prices: { define_your_path: 5000 } },
      { prices: { define_your_path: { base: 1, deeper: 1, deepest: 1 } } },
      { prices: { cv_reread: 2 } },
      { prices: { cv_reread: null } },
      { prices: { cv_reread: { base: 1, deeper: 2 } } },
      { prices: { cv_reread: { base: 1, deeper: 2, deepest: 3, extra: 4 } } },
      { prices: { define_your_path_dive: 2 } },
      { prices: { define_your_path_dive: null } },
      { prices: { define_your_path_dive: { base: 2 } } },
      { prices: { define_your_path_dive: { base: 2, step: 0 } } },
      { prices: { define_your_path_dive: { base: 2, step: 1, baseMoves: 4 } } },
      { prices: { define_your_path_dive: { base: 2, step: 1, stepMoves: 1 } } },
      { prices: { define_your_path_dive: { base: 2, step: 1, deeper: 3 } } },
      { cancel: 'define_your_path' },
      { cancel: ['cv_score'] },
      { cancel: ['mystery'] },
      { prices: { define_your_path: 2 }, cancel: ['define_your_path'] }
    ];
    for (const body of bad) {
      expect(validateCreditPriceUpdate(body)).toBeNull();
    }
  });
});

describe('the admin rows', () => {
  it('makes a row per tool, and per depth for a depth-priced one, from the one list', () => {
    const asked: string[] = [];
    const rows = buildAdminAiUsageRows(
      DEFAULT_TOOL_COSTS,
      {
        cv_reread: { costs: { base: 1, deeper: 3, deepest: 3 }, from: '2027-01-01T00:00:00.000Z' }
      },
      (toolId, depth, period) => {
        asked.push(`${toolId}:${depth ?? '-'}:${period}`);
        return toUsageStats({ count: toolId === 'cv_score' ? 5 : 0 });
      }
    );
    expect(rows).toHaveLength(
      TOOL_CREDIT_COSTS.reduce((sum, tool) => sum + toolSlices(tool.costs).length, 0)
    );
    expect(asked).toContain('define_your_path:-:month');
    const deeper = rows.find((row) => row.toolId === 'cv_reread' && row.depth === 'deeper')!;
    expect(deeper).toMatchObject({
      currentCost: 2,
      priced: true,
      usesAi: true,
      pending: { cost: 3, from: '2027-01-01T00:00:00.000Z' }
    });
    const score = rows.find((row) => row.toolId === 'cv_score')!;
    expect(score).toMatchObject({ priced: false, currentCost: 0, pending: null });
    expect(score.total.count).toBe(5);
    expect(rows.find((row) => row.toolId === 'define_your_path')).toMatchObject({
      usesAi: false,
      depth: null,
      currentCost: 1,
      editable: 'flat'
    });
    expect(deeper.editable).toBe('depth');
    expect(score.editable).toBeNull();
  });

  it('gives a path plan a row per length band at its price, and one for extensions', () => {
    const asked: string[] = [];
    const rows = buildAdminAiUsageRows(
      DEFAULT_TOOL_COSTS,
      {
        define_your_path_dive: {
          costs: { base: 3, baseMoves: 3, stepMoves: 2, step: 2 },
          from: '2027-01-02T00:00:00.000Z'
        }
      },
      (toolId, slice, period) => {
        asked.push(`${toolId}:${slice ?? '-'}:${period}`);
        return toUsageStats({ count: slice === 'extend' ? 2 : 0 });
      }
    ).filter((row) => row.toolId === 'define_your_path_dive');
    expect(rows.map((row) => row.lengthBand)).toEqual([...PATH_DIVE_LENGTH_BANDS, 'extend']);
    expect(rows.map((row) => row.currentCost)).toEqual([2, 3, 4, 5, 6, 7, 8, null]);
    expect(rows.map((row) => row.pending?.cost ?? null)).toEqual([3, 5, 7, 9, 11, 13, 15, null]);
    // the base on the first band, the step on the second, nothing to edit on the rest
    expect(rows.map((row) => row.editable)).toEqual([
      'length_base',
      'length_step',
      null,
      null,
      null,
      null,
      null,
      null
    ]);
    expect(rows.every((row) => row.depth === null)).toBe(true);
    expect(rows.at(-1)!.total.count).toBe(2);
    expect(asked).toContain('define_your_path_dive:extend:total');
    expect(asked).toContain('define_your_path_dive:6-7:month');
  });

  it('gives what a credit sells for in each currency', () => {
    expect(adminUnitPrices().GBP.cheapestMinor).toBe(10);
    expect(adminUnitPrices().USD.dearestMinor).toBeCloseTo(23.3, 1);
  });
});

describe('marginMinor', () => {
  it("is the credits' price less the AI cost, in pounds through the ECB rate", () => {
    // 2 credits at 10p, $0.026 at $1.30 to the pound is 2p
    expect(marginMinor(2, 10, 0.026, 'GBP', 1.3)).toBeCloseTo(18, 6);
    expect(marginMinor(2, 12.99, 0.026, 'USD', null)).toBeCloseTo(23.38, 6);
    // no AI cost: the whole price
    expect(marginMinor(1, 10, 0, 'GBP', 1.3)).toBe(10);
    // and so it needs no rate
    expect(marginMinor(1, 10, 0, 'GBP', null)).toBe(10);
  });

  it('is unknown without a cost, or without a rate for pounds', () => {
    expect(marginMinor(2, 10, null, 'GBP', 1.3)).toBeNull();
    expect(marginMinor(2, 10, 0.02, 'GBP', null)).toBeNull();
  });
});
