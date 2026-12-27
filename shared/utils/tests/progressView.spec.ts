import {
  type ConfirmedCvProfile,
  type ConfirmedRole,
  type CvVersion,
  emptyConfirmedProfile
} from '../cvConfirm';
import type { CvScoreReason, CvScoreResult } from '../cvScore';
import { describe, expect, it } from 'vitest';
import {
  buildCareerTimeline,
  buildProgressHistory,
  compactCurrency,
  cvScoreChartPoints,
  dayMonthYearLabel,
  formatSignedChange,
  monthYearLabel,
  profileMonthLabel,
  salaryChangeSinceFirst,
  salaryChartPoints,
  scoreChangeSinceFirst,
  unchangedConfirmations
} from '../progressView';
import type { SalaryHistoryEntry } from '../salaryHistory';
import type { ReportListItem } from '../reports';
import type { SavedCv } from '../cvUpload';

const NOW = new Date('2026-12-22T10:00:00.000Z');

const role = (
  title: string,
  start: string | null,
  end: string | null,
  employer: string | null = null
): ConfirmedRole => ({
  title,
  employer,
  start,
  end,
  partTime: false,
  responsibilities: [],
  achievements: [],
  socCode: null,
  matchedRole: null
});

const reason = (overrides: Partial<CvScoreReason>): CvScoreReason => ({
  id: 'r',
  code: 'achievements_role_no_results',
  pointsLost: 2,
  params: {},
  ...overrides
});

const fullScore = (reasons: CvScoreReason[], total = 48, rulesVersion = 2): CvScoreResult => ({
  total,
  rulesVersion,
  scoredAt: '2026-12-21T09:00:00.000Z',
  band: 'senior',
  strongestSkills: [],
  skillsRatingMode: 'soc_list',
  checklistCompleted: true,
  topFixes: [],
  areas: [{ id: 'achievements', maxScore: 30, score: 20, reasons }]
});

const version = (n: number, overrides: Partial<CvVersion> = {}): CvVersion =>
  ({
    version: n,
    createdAt: `2026-12-${String(10 + n).padStart(2, '0')}T00:00:00.000Z`,
    score: null,
    scoreStatus: null,
    profile: emptyConfirmedProfile(),
    ...overrides
  }) as unknown as CvVersion;

const summary = (total: number, rulesVersion: number): CvVersion['score'] => ({
  total,
  rulesVersion,
  scoredAt: '2026-12-01T00:00:00.000Z'
});

const entry = (
  id: string,
  date: string,
  amount: number,
  source: SalaryHistoryEntry['source'] = 'settings'
): SalaryHistoryEntry => ({
  id,
  amount,
  date,
  source,
  roleTitle: null
});

describe('labels', () => {
  it('formats a month and year in UTC, or nothing for a bad date', () => {
    expect(monthYearLabel('2025-03-01T00:00:00.000Z')).toBe('Mar 2025');
    expect(monthYearLabel('nope')).toBe('');
  });

  it('labels a day (openspec us-accounts-profile)', () => {
    expect(dayMonthYearLabel('2026-12-14')).toBe('14 Dec 2026');
    expect(dayMonthYearLabel('2026-12-14T09:00:00.000Z')).toBe('14 Dec 2026');
    expect(dayMonthYearLabel('nope')).toBe('');
  });

  it('shortens whole thousands only', () => {
    expect(compactCurrency(54000)).toBe('£54k');
    expect(compactCurrency(54500)).toBe('£54,500');
    expect(compactCurrency(0)).toBe('£0');
    expect(compactCurrency(1250000)).toBe('£1,250k');
    expect(compactCurrency(142000, 'USD')).toBe('$142k');
    expect(compactCurrency(142500, 'USD')).toBe('$142,500');
  });

  it('labels profile dates', () => {
    expect(profileMonthLabel('2026-11')).toBe('Nov 2026');
    expect(profileMonthLabel('2016')).toBe('2016');
    expect(profileMonthLabel(null)).toBeNull();
  });
});

describe('cvScoreChartPoints', () => {
  it('keeps scored versions oldest first and marks a rules change', () => {
    const points = cvScoreChartPoints([
      version(4),
      version(3, { score: summary(48, 2) }),
      version(1, { score: summary(36, 1) }),
      version(2, { score: summary(42, 1) })
    ]);
    expect(points).toEqual([
      { version: 1, total: 36, rulesVersion: 1, rulesChanged: false },
      { version: 2, total: 42, rulesVersion: 1, rulesChanged: false },
      { version: 3, total: 48, rulesVersion: 2, rulesChanged: true }
    ]);
    expect(scoreChangeSinceFirst(points)).toEqual({ change: 12, fromVersion: 1 });
  });

  it('has no change with fewer than two points', () => {
    expect(
      scoreChangeSinceFirst(cvScoreChartPoints([version(1, { score: summary(36, 1) })]))
    ).toBeNull();
    expect(scoreChangeSinceFirst([])).toBeNull();
  });
});

describe('salaryChartPoints', () => {
  it('orders oldest first, labels values and months, and notes confirmations', () => {
    const points = salaryChartPoints([
      entry('c', '2026-12-14T00:00:00.000Z', 58000, 'nudge'),
      entry('a', '2025-03-01T00:00:00.000Z', 54000, 'backfill'),
      entry('b', '2026-03-02T00:00:00.000Z', 54000, 'unchanged')
    ]);
    expect(points.map(({ valueLabel, dateLabel }) => [valueLabel, dateLabel])).toEqual([
      ['£54k', 'Mar 2025'],
      ['£54k', 'Mar 2026'],
      ['£58k', 'Dec 2026']
    ]);
    expect(salaryChangeSinceFirst(points)).toEqual({ change: 4000, fromDate: 'Mar 2025' });
    expect(unchangedConfirmations(points)).toEqual(['Mar 2026']);
  });

  it('adds the day when two entries share a month, and breaks a tie on id', () => {
    const points = salaryChartPoints([
      entry('y', '2026-12-14T00:00:00.000Z', 58500),
      entry('x', '2026-12-14T00:00:00.000Z', 58000),
      entry('w', '2026-12-02T00:00:00.000Z', 57000)
    ]);
    expect(points.map((point) => [point.id, point.dateLabel, point.valueLabel])).toEqual([
      ['w', '2 Dec 2026', '£57k'],
      ['x', '14 Dec 2026', '£58k'],
      ['y', '14 Dec 2026', '£58,500']
    ]);
  });

  it('draws a converted entry at its home figure and keeps what was paid (openspec us-accounts-profile)', () => {
    const [point] = salaryChartPoints(
      [
        {
          ...entry('a', '2026-12-14T00:00:00.000Z', 110000),
          currency: 'USD',
          homeAmount: 86000,
          converted: true,
          rateUsed: { usdPerGbp: 1.26, date: '2026-12-14' }
        }
      ],
      'GBP'
    );
    expect(point).toMatchObject({
      amount: 86000,
      paidAmount: 110000,
      currency: 'USD',
      converted: true,
      rateUsed: { usdPerGbp: 1.26, date: '2026-12-14' },
      valueLabel: '£86k'
    });
  });

  it('has no change with one entry', () => {
    expect(
      salaryChangeSinceFirst(salaryChartPoints([entry('a', '2025-03-01T00:00:00.000Z', 1)]))
    ).toBeNull();
  });
});

describe('buildCareerTimeline', () => {
  const profile: ConfirmedCvProfile = {
    ...emptyConfirmedProfile(),
    roles: [
      role('Senior Platform Engineer', '2021-07', '2026-10'),
      role('Lead Platform Engineer', '2026-11', 'present', 'Kestrel Systems'),
      role('Software Engineer', '2016-09', '2020-12', 'Northgate Digital'),
      role('Volunteer', null, null)
    ],
    careerBreaks: [{ start: '2021-01', end: '2021-06' }]
  };

  it('is empty with no career profile', () => {
    expect(buildCareerTimeline(null, NOW)).toEqual([]);
  });

  it('orders roles and breaks newest first, undated last, with tips from the latest full score', () => {
    const items = buildCareerTimeline(
      version(3, {
        profile,
        scoreStatus: 'scored',
        score: fullScore([
          reason({ id: 'a', params: { roleIndex: 1 }, pointsLost: 1 }),
          reason({
            id: 'b',
            code: 'timeline_missing_dates',
            params: { roleIndex: 1 },
            pointsLost: 3
          }),
          reason({ id: 'c', code: 'timeline_out_of_order', params: { roleIndex: 1 } }),
          reason({ id: 'd', params: { roleIndex: 0 } })
        ])
      }),
      NOW
    );
    expect(items.map((item) => (item.kind === 'role' ? item.title : 'break'))).toEqual([
      'Lead Platform Engineer',
      'Senior Platform Engineer',
      'break',
      'Software Engineer',
      'Volunteer'
    ]);
    const lead = items[0]!;
    expect(lead).toMatchObject({
      kind: 'role',
      current: true,
      end: null,
      employer: 'Kestrel Systems',
      months: 2
    });
    expect(lead.kind === 'role' && lead.tips.map((tip) => tip.id)).toEqual(['b', 'a']);
    expect(items[1]).toMatchObject({ months: 64, end: '2026-10' });
    expect(items[1]!.kind === 'role' && items[1]!.tips.map((tip) => tip.id)).toEqual(['d']);
    expect(items[4]).toMatchObject({ months: null, tips: [] });
  });

  it('on the same end puts the later start first, then a role before a break', () => {
    const items = buildCareerTimeline(
      version(1, {
        profile: {
          ...emptyConfirmedProfile(),
          roles: [role('Analyst', '2020-01', '2021-01')],
          careerBreaks: [
            { start: null, end: null },
            { start: '2020-01', end: '2021-01' },
            { start: '2020-06', end: '2021-01' }
          ]
        }
      }),
      NOW
    );
    expect(items).toEqual([
      { kind: 'break', start: '2020-06', end: '2021-01' },
      expect.objectContaining({ kind: 'role', title: 'Analyst' }),
      { kind: 'break', start: '2020-01', end: '2021-01' },
      { kind: 'break', start: null, end: null }
    ]);
  });

  it('adds no tips when the latest version is unscored or keeps only the number', () => {
    for (const overrides of [
      { scoreStatus: 'cap_reached' as const, score: null },
      { scoreStatus: 'scored' as const, score: summary(40, 1) }
    ]) {
      const items = buildCareerTimeline(version(2, { profile, ...overrides }), NOW);
      expect(items.every((item) => item.kind === 'break' || item.tips.length === 0)).toBe(true);
    }
  });

  it('defaults to today', () => {
    expect(buildCareerTimeline(version(1, { profile }))).toHaveLength(5);
  });
});

describe('buildProgressHistory', () => {
  const cv = (id: string, createdAt: string): SavedCv =>
    ({ id, name: `CV ${id}`, createdAt }) as unknown as SavedCv;

  it('keeps a salary in the currency it was paid in, with the home figure when converted (openspec us-accounts-profile)', () => {
    const items = buildProgressHistory({
      versions: [],
      salaryEntries: [
        {
          ...entry('h2', '2026-12-14T00:00:00.000Z', 110000, 'nudge'),
          currency: 'USD',
          homeAmount: 86000,
          converted: true
        },
        entry('h1', '2026-03-02T00:00:00.000Z', 54000)
      ],
      savedCvs: []
    });
    expect(
      items.map((item) => item.kind === 'salary' && [item.amount, item.currency, item.homeAmount])
    ).toEqual([
      [110000, 'USD', 86000],
      [54000, 'GBP', null]
    ]);
  });

  it('merges everything newest first, versions before salaries before CVs on a tie', () => {
    const items = buildProgressHistory({
      versions: [
        version(3, {
          createdAt: '2026-12-21T00:00:00.000Z',
          score: summary(48, 2),
          scoreStatus: 'scored'
        }),
        version(2, { createdAt: '2026-12-14T00:00:00.000Z', scoreStatus: 'cap_reached' })
      ],
      salaryEntries: [
        entry('h2', '2026-12-14T00:00:00.000Z', 58000, 'nudge'),
        entry('h1', '2026-03-02T00:00:00.000Z', 54000, 'unchanged')
      ],
      savedCvs: [cv('cv1', '2026-12-14T00:00:00.000Z'), cv('cv0', 'not a date')]
    });
    expect(items.map((item) => item.id)).toEqual([
      'version:3',
      'version:2',
      'salary:h2',
      'cv:cv1',
      'salary:h1',
      'cv:cv0'
    ]);
    expect(items[0]).toEqual({
      kind: 'version',
      id: 'version:3',
      date: '2026-12-21T00:00:00.000Z',
      version: 3,
      total: 48,
      scoreStatus: 'scored'
    });
    expect(items[1]).toMatchObject({ total: null, scoreStatus: 'cap_reached' });
    expect(items[2]).toMatchObject({ kind: 'salary', amount: 58000, source: 'nudge' });
    expect(items[3]).toMatchObject({ kind: 'cv', cvId: 'cv1', name: 'CV cv1' });
  });

  it('breaks a full tie on id', () => {
    const date = '2026-12-14T00:00:00.000Z';
    const items = buildProgressHistory({
      versions: [],
      salaryEntries: [entry('b', date, 1), entry('a', date, 1)],
      savedCvs: []
    });
    expect(items.map((item) => item.id)).toEqual(['salary:a', 'salary:b']);
  });
  it('lists reports on the day they were made, after the rest on a tie', () => {
    const date = '2026-12-14T00:00:00.000Z';
    const report = (id: string, createdAt: string): ReportListItem => ({
      id,
      toolId: 'cv_score',
      title: '',
      isPaid: false,
      paidCredits: 0,
      paidDepth: null,
      versionCount: 1,
      favouriteVersion: 1,
      total: 77,
      shared: false,
      createdAt,
      updatedAt: '2026-12-23T00:00:00.000Z'
    });
    const items = buildProgressHistory({
      versions: [version(2, { createdAt: date })],
      salaryEntries: [],
      savedCvs: [cv('cv1', date)],
      reports: [report('cv_score', date), report('paid1', '2026-12-20T00:00:00.000Z')]
    });
    expect(items.map((item) => item.id)).toEqual([
      'report:paid1',
      'version:2',
      'cv:cv1',
      'report:cv_score'
    ]);
    expect(items[3]).toEqual({
      kind: 'report',
      id: 'report:cv_score',
      date,
      reportId: 'cv_score',
      toolId: 'cv_score',
      title: '',
      total: 77,
      isPaid: false
    });
  });
});

describe('formatSignedChange', () => {
  it('signs a rise and a fall and leaves no change unsigned', () => {
    const pounds = (value: number): string => `£${value.toLocaleString('en-GB')}`;
    expect(formatSignedChange(12, String)).toBe('+12');
    expect(formatSignedChange(-1500, pounds)).toBe('−£1,500');
    expect(formatSignedChange(0, pounds)).toBe('£0');
  });
});
