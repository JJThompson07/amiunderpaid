import { describe, expect, it, vi } from 'vitest';
import type { CvVersion } from '../../../shared/utils/cvConfirm';
import type { SalaryHistoryEntry } from '../../../shared/utils/salaryHistory';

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
  source: SalaryHistoryEntry['source'] = 'settings'
): SalaryHistoryEntry => ({ id, amount, date, source, roleTitle: null });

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
});
