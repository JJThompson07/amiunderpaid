import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Data } from '../../../shared/utils/tests/fixtures/fakeFirestore';
import { fakeDb } from '../../../shared/utils/tests/fixtures/fakeFirestore';

vi.mock('../firebase', () => ({ useAdminFirestore: (): unknown => null }));
vi.mock('../exchangeRates', () => ({
  getLatestExchangeRate: (): Promise<unknown> => Promise.resolve({ usdPerGbp: 1.25 })
}));

const { getAdminAiUsage } = await import('../aiUsageAdmin');

const NOW = new Date('2026-12-31T15:00:00Z');
const SUMMARIES = 'ai_usage_summaries';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getAdminAiUsage', () => {
  it('builds every row from the summaries for this month and all time, never the records', async () => {
    const { db } = fakeDb(
      new Map<string, Data>([
        [
          `${SUMMARIES}/cv_reread__deeper__2026-12`,
          { count: 2, workedCount: 2, costCount: 2, costSumUsd: 0.06, costBuckets: { '13': 2 } }
        ],
        [`${SUMMARIES}/cv_reread__deeper__total`, { count: 5 }],
        [`${SUMMARIES}/cv_reread__deeper__2026-11`, { count: 99 }],
        ['ai_usage_records/r1', { toolId: 'cv_reread', costUsd: 9 }],
        [
          'consumer_tool_settings/credit_prices',
          {
            prices: {
              define_your_path: { pending: { costs: 2, from: '2027-01-01T00:00:00.000Z' } }
            }
          }
        ],
        [
          'consumer_tool_settings/credit_prices/history/h1',
          { changedAt: '2026-12-31T14:00:00.000Z', kind: 'scheduled', changes: [] }
        ]
      ])
    );
    const result = await getAdminAiUsage({ db, now: NOW });
    expect(result).toMatchObject({
      month: '2026-12',
      pricingCheckedAt: '2026-12-31',
      usdPerGbp: 1.25,
      unitPrices: { GBP: { cheapestMinor: 10 } }
    });
    const deeper = result.rows.find((row) => row.toolId === 'cv_reread' && row.depth === 'deeper')!;
    expect(deeper.month).toMatchObject({ count: 2, avgCostUsd: 0.03 });
    expect(deeper.total.count).toBe(5);
    expect(result.rows.find((row) => row.toolId === 'define_your_path')).toMatchObject({
      currentCost: 1,
      pending: { cost: 2, from: '2027-01-01T00:00:00.000Z' },
      month: { count: 0 }
    });
    expect(result.history.map((entry) => entry.id)).toEqual(['h1']);
  });

  it('reads a path plan summary per length band and for extensions (paths-dive-length)', async () => {
    const { db } = fakeDb(
      new Map<string, Data>([
        [`${SUMMARIES}/define_your_path_dive__11-15__2026-12`, { count: 3, workedCount: 3 }],
        [`${SUMMARIES}/define_your_path_dive__extend__total`, { count: 4 }]
      ])
    );
    const rows = (await getAdminAiUsage({ db, now: NOW })).rows.filter(
      (row) => row.toolId === 'define_your_path_dive'
    );
    expect(rows.find((row) => row.lengthBand === '11-15')).toMatchObject({
      currentCost: 4,
      month: { count: 3 }
    });
    expect(rows.find((row) => row.lengthBand === 'extend')).toMatchObject({
      currentCost: null,
      total: { count: 4 }
    });
  });

  it('shows dollars only when no exchange rate can be had', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { db } = fakeDb();
    const result = await getAdminAiUsage({
      db,
      now: NOW,
      latestRate: () => Promise.reject(new Error('ECB down ?key=secret'))
    });
    expect(result.usdPerGbp).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
    await getAdminAiUsage({ db, now: NOW, latestRate: () => Promise.reject('down') });
    expect(warn).toHaveBeenLastCalledWith('AI usage page: no exchange rate', 'down');
  });

  it('uses the latest ECB rate by default', async () => {
    const { db } = fakeDb();
    expect((await getAdminAiUsage({ db })).usdPerGbp).toBe(1.25);
  });
});
