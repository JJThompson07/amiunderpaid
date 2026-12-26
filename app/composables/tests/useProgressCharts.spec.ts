import { describe, expect, it, vi } from 'vitest';
import type { CvVersion } from '../../../shared/utils/cvConfirm';
import type { SalaryHistoryEntryView } from '../../../shared/utils/salaryHistory';

// translations echo their key and params, so the tests see which wording was picked
vi.stubGlobal('useI18n', () => ({
  t: (key: string, params?: Record<string, unknown>): string =>
    params ? `${key} ${JSON.stringify(params)}` : key
}));
vi.stubGlobal('computed', <T>(get: () => T) => ({
  get value(): T {
    return get();
  }
}));

const { useProgressCharts } = await import('../useProgressCharts');

const version = (n: number, total: number | null, rulesVersion = 1): CvVersion =>
  ({
    version: n,
    createdAt: `2026-12-${String(10 + n).padStart(2, '0')}T00:00:00.000Z`,
    score: total === null ? null : { total, rulesVersion, scoredAt: '2026-12-01T00:00:00.000Z' }
  }) as unknown as CvVersion;

const entry = (
  id: string,
  amount: number,
  date: string,
  source: SalaryHistoryEntryView['source'] = 'settings'
): SalaryHistoryEntryView => ({
  id,
  amount,
  date,
  source,
  roleTitle: null,
  homeAmount: amount,
  converted: false,
  rateUsed: null
});

describe('useProgressCharts', () => {
  it('has no chart with fewer than two points, but counts them', () => {
    const charts = useProgressCharts(
      () => [version(1, 36), version(2, null)],
      () => [entry('a', 54000, '2025-03-01T00:00:00.000Z')]
    );
    expect(charts.scorePointCount.value).toBe(1);
    expect(charts.salaryPointCount.value).toBe(1);
    expect(charts.scoreChart.value).toBeNull();
    expect(charts.salaryChart.value).toBeNull();
  });

  it('draws the CV score by version, marking and noting a rules change', () => {
    const { scoreChart } = useProgressCharts(
      () => [version(3, 48, 2), version(1, 36), version(2, 42)],
      () => []
    );
    expect(scoreChart.value).toEqual({
      points: [
        { label: 'account.progress.score.version {"version":1}', value: 36, valueLabel: '36' },
        { label: 'account.progress.score.version {"version":2}', value: 42, valueLabel: '42' },
        { label: 'account.progress.score.version {"version":3}', value: 48, valueLabel: '48' }
      ],
      markers: [{ index: 2, label: 'account.progress.score.rules-marker {"version":2}' }],
      change: 12,
      changeText: 'account.progress.score.change {"change":"+12","version":1}',
      notes: ['account.progress.score.rules-note']
    });
  });

  it('has no rules note when the rules never changed', () => {
    const { scoreChart } = useProgressCharts(
      () => [version(1, 40), version(2, 38)],
      () => []
    );
    expect(scoreChart.value).toMatchObject({ markers: [], notes: [], change: -2 });
    expect(scoreChart.value?.changeText).toContain('"change":"−2"');
  });

  it('draws the salary by date, noting each "It hasn\'t changed"', () => {
    const { salaryChart } = useProgressCharts(
      () => [],
      () => [
        entry('c', 58000, '2026-12-14T00:00:00.000Z'),
        entry('a', 54000, '2025-03-01T00:00:00.000Z', 'backfill'),
        entry('b', 54000, '2026-03-02T00:00:00.000Z', 'unchanged')
      ]
    );
    expect(salaryChart.value).toEqual({
      points: [
        { label: 'Mar 2025', value: 54000, valueLabel: '£54k' },
        { label: 'Mar 2026', value: 54000, valueLabel: '£54k' },
        { label: 'Dec 2026', value: 58000, valueLabel: '£58k' }
      ],
      markers: [],
      change: 4000,
      changeText: 'account.progress.salary.change {"change":"+£4,000","date":"Mar 2025"}',
      notes: ['account.progress.salary.unchanged-note {"date":"Mar 2026"}']
    });
  });

  it('draws dollars paid in the home currency, and names the converted figures (openspec us-accounts-profile)', () => {
    const { salaryChart } = useProgressCharts(
      () => [],
      () => [
        entry('a', 100000, '2025-06-02T00:00:00.000Z'),
        {
          ...entry('b', 110000, '2026-12-14T00:00:00.000Z'),
          currency: 'USD',
          homeAmount: 86000,
          converted: true,
          rateUsed: { usdPerGbp: 1.26, date: '2026-12-14' }
        }
      ],
      () => 'GBP'
    );
    expect(salaryChart.value?.points).toEqual([
      { label: 'Jun 2025', value: 100000, valueLabel: '£100k' },
      { label: 'Dec 2026', value: 86000, valueLabel: '£86k*', hollow: true }
    ]);
    expect(salaryChart.value?.changeText).toBe(
      'account.progress.salary.change-pct {"change":"−£14,000","pct":"−14%","date":"Jun 2025"}'
    );
    expect(salaryChart.value?.notes).toEqual([
      'account.progress.salary.converted-note {"currency":"account.profile.pay.currency-word.GBP"}',
      'account.progress.salary.converted-point {"date":"Dec 2026","paid":"$110,000","rateLine":"$1 = £0.7937","rateDate":"14 Dec 2026"}'
    ]);
  });

  it('writes a dollar home in dollars', () => {
    const { salaryChart } = useProgressCharts(
      () => [],
      () => [
        entry('a', 142000, '2025-06-02T00:00:00.000Z'),
        entry('b', 150000, '2026-12-14T00:00:00.000Z')
      ],
      () => 'USD'
    );
    expect(salaryChart.value?.points.map((point) => point.valueLabel)).toEqual(['$142k', '$150k']);
    expect(salaryChart.value?.changeText).toContain('"change":"+$8,000"');
  });
});
