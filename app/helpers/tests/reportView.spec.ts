import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CvScoreArea } from '~~/shared/utils/cvScore';
import {
  highlightMessages,
  PAST_CHART_LEFT,
  PAST_CHART_WIDTH,
  PAST_LABEL_GAP,
  pastChartPoints,
  publicHeadline,
  reportDate,
  reportMonth,
  reportRowMeta,
  reportRowTitle,
  triggerBlobDownload
} from '../reportView';
import type { ReportListItem } from '~~/shared/utils/reports';

const t = (key: string, named: Record<string, string | number> = {}): string =>
  `${key}${JSON.stringify(named)}`;

const row = (overrides: Partial<ReportListItem> = {}): ReportListItem => ({
  id: 'cv_score',
  toolId: 'cv_score',
  title: 'CV score',
  isPaid: false,
  paidCredits: 0,
  paidDepth: null,
  versionCount: 1,
  favouriteVersion: 1,
  total: 77,
  shared: false,
  createdAt: '2026-12-23T10:00:00.000Z',
  updatedAt: '2026-12-23T10:00:00.000Z',
  ...overrides
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('reportView', () => {
  it('reads an area’s ✓ lines', () => {
    const area = {
      id: 'skills',
      score: 20,
      maxScore: 20,
      reasons: [],
      highlights: [{ id: 'h', code: 'timeline_all_dated', params: {} }]
    } as unknown as CvScoreArea;
    expect(highlightMessages(area, t)).toEqual([
      'account.cv-score.highlights.timeline_all_dated{}'
    ]);
  });

  it('formats dates in UK time', () => {
    expect(reportDate('2026-12-23T10:00:00.000Z')).toBe('23 Dec 2026');
    expect(reportMonth('2026-06-30T23:30:00.000Z')).toBe('Jul');
    // a damaged doc's missing date
    expect(reportDate('')).toBe('');
    expect(reportMonth('not a date')).toBe('');
  });

  it('titles a row with its score, or the tool alone', () => {
    expect(reportRowTitle(row(), t)).toBe(
      'account.reports.list.row-title{"tool":"account.reports.tools.cv_score{}","total":77}'
    );
    expect(reportRowTitle(row({ total: null }), t)).toContain('row-title-no-score');
  });

  it('says free, or what a paid report cost', () => {
    expect(reportRowMeta(row(), t)).toBe('account.reports.list.free{}');
    expect(
      reportRowMeta(row({ isPaid: true, paidDepth: 'deeper', paidCredits: 4, versionCount: 3 }), t)
    ).toBe(
      'account.reports.list.paid{"versions":3,"depth":"account.depths.deeper.label{}","credits":4}'
    );
    expect(reportRowMeta(row({ isPaid: true, paidCredits: 2 }), t)).toContain('"depth":""');
  });

  it('names the public report only when its owner chose to', () => {
    const view = { toolId: 'cv_score' as const, scoredAt: '', total: 77, areas: [] };
    expect(publicHeadline({ ...view, who: { showName: true, displayName: 'Sam' } }, t)).toBe(
      'account.reports.public.named{"name":"Sam"}'
    );
    expect(publicHeadline({ ...view, who: { showName: true, displayName: null } }, t)).toBe(
      'account.reports.public.anonymous{}'
    );
    expect(publicHeadline({ ...view, who: { showName: false, displayName: null } }, t)).toBe(
      'account.reports.public.anonymous{}'
    );
  });

  it('formats dates in US time for a US account', () => {
    expect(reportDate('2026-12-24T02:00:00.000Z', 'usa')).toBe('Dec 23, 2026');
    expect(reportMonth('2026-07-01T02:00:00.000Z', 'usa')).toBe('Jun');
    expect(reportDate('', 'usa')).toBe('');
  });

  it('titles and describes a Define Your Path row with its job group and kept paths', () => {
    const path = row({
      id: 'path_2134',
      toolId: 'define_your_path',
      title: 'Programmers',
      total: null
    });
    expect(reportRowTitle(path, t)).toBe(
      'account.reports.list.row-title-path{"tool":"account.reports.tools.define_your_path{}","title":"Programmers"}'
    );
    expect(reportRowTitle({ ...path, title: '' }, t)).toBe(
      'account.reports.tools.define_your_path{}'
    );
    expect(reportRowMeta(path, t)).toBe('account.reports.list.free{}');
    expect(reportRowMeta({ ...path, keptCount: 2 }, t)).toBe(
      'account.reports.list.free-kept{"count":2}'
    );
  });

  it('heads a shared path with its own words', () => {
    const view = {
      toolId: 'define_your_path' as const,
      scoredAt: '',
      country: 'uk' as const,
      currency: 'GBP' as const,
      start: { title: 'A', groupTitle: 'A' },
      path: null,
      endPay: null
    };
    expect(publicHeadline({ ...view, who: { showName: true, displayName: 'Sam' } }, t)).toBe(
      'account.reports.public.path-named{"name":"Sam"}'
    );
    expect(publicHeadline({ ...view, who: { showName: false, displayName: null } }, t)).toBe(
      'account.reports.public.path-anonymous{}'
    );
  });

  it('downloads a blob through a link it removes, then lets the address go', () => {
    vi.useFakeTimers();
    const create = vi.fn(() => 'blob:report');
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    triggerBlobDownload(new Blob(['x']), 'cv-score-report.pdf');
    expect(click).toHaveBeenCalledTimes(1);
    expect(document.querySelector('a[download]')).toBeNull();
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke).toHaveBeenCalledWith('blob:report');
  });
});

describe('pastChartPoints', () => {
  const scores = (count: number): { total: number; scoredAt: string }[] =>
    Array.from({ length: count }, (_, index) => ({
      total: 40 + index,
      scoredAt: `2026-0${(index % 9) + 1}-01T10:00:00.000Z`
    }));
  const label = (key: string, values?: Record<string, unknown>): string =>
    `${key}:${values?.month} ${values?.total}`;

  it('spreads the points across the frame, higher scores higher', () => {
    const points = pastChartPoints(scores(3), label);
    expect(points.map((point) => point.x)).toEqual([
      PAST_CHART_LEFT,
      PAST_CHART_LEFT + PAST_CHART_WIDTH / 2,
      PAST_CHART_LEFT + PAST_CHART_WIDTH
    ]);
    expect(points[2]!.y).toBeLessThan(points[0]!.y);
    expect(points[0]!.label).toBe('account.reports.cv.past-point:Jan 40');
  });

  it('names the month in the account’s time zone', () => {
    // 00:30 on 1 Feb in London is still 31 Jan in New York
    const late = [{ total: 50, scoredAt: '2026-02-01T00:30:00.000Z' }];
    expect(pastChartPoints(late, label)[0]!.label).toBe('account.reports.cv.past-point:Feb 50');
    expect(pastChartPoints(late, label, 'usa')[0]!.label).toBe(
      'account.reports.cv.past-point:Jan 50'
    );
  });

  it.each([2, 3, 4, 5, 6, 7, 8, 9, 10])(
    'labels the first and last of %i scores and keeps every label a label apart',
    (count) => {
      const points = pastChartPoints(scores(count), label);
      expect(points[0]!.showLabel).toBe(true);
      expect(points.at(-1)!.showLabel).toBe(true);
      const xs = points.filter((point) => point.showLabel).map((point) => point.x);
      xs.slice(1).forEach((x, index) =>
        expect(x - xs[index]!).toBeGreaterThanOrEqual(PAST_LABEL_GAP)
      );
    }
  );

  it('labels the only score, and has none to draw without scores', () => {
    expect(pastChartPoints(scores(1), label)).toMatchObject([
      { x: PAST_CHART_LEFT, showLabel: true }
    ]);
    expect(pastChartPoints([], label)).toEqual([]);
  });
});
