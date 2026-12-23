import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CvScoreArea } from '~~/shared/utils/cvScore';
import {
  highlightMessages,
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
