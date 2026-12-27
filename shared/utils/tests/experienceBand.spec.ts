import { describe, expect, it } from 'vitest';
import {
  calculateExperienceBand,
  type ExperienceBandResult,
  type ExperienceBandRoleInput,
  latestDatedRoleIndex,
  parseYearMonth
} from '../experienceBand';

const NOW = new Date(Date.UTC(2026, 11, 20)); // 2026-12-20

const role = (
  start: string | null,
  end: string | null,
  socCode: string | null,
  partTime = false
): ExperienceBandRoleInput => ({ start, end, socCode, partTime });

const band = (
  roles: ExperienceBandRoleInput[],
  transferFactors: Record<string, number> = {},
  fallbackSocCode: string | null = null,
  now: Date = NOW
): ExperienceBandResult =>
  calculateExperienceBand({ roles, transferFactors, fallbackSocCode }, now);

describe('US job groups (openspec us-accounts-profile)', () => {
  it('takes a US code as the current line of work, counting another at its factor', () => {
    const result = band(
      [role('2015-01', '2019-12', '15-1253'), role('2020-01', 'present', '15-1252')],
      { '15-1253': 0.1 }
    );
    expect(result.currentSoc).toBe('15-1252');
    expect(band([role('2020-01', 'present', null)], {}, '15-1252').currentSoc).toBe('15-1252');
  });
});

describe('parseYearMonth', () => {
  it('reads YYYY-MM as that month', () => {
    expect(parseYearMonth('2019-01', 'start', NOW)).toBe(2019 * 12);
    expect(parseYearMonth('2019-12', 'end', NOW)).toBe(2019 * 12 + 11);
  });

  it('reads YYYY as January on a start and December on an end', () => {
    expect(parseYearMonth('2018', 'start', NOW)).toBe(2018 * 12);
    expect(parseYearMonth('2018', 'end', NOW)).toBe(2018 * 12 + 11);
  });

  it("caps an end in the future, including this year's YYYY, at today's month", () => {
    const now = new Date(Date.UTC(2026, 4, 3)); // 2026-05
    expect(parseYearMonth('2026', 'end', now)).toBe(2026 * 12 + 4);
    expect(parseYearMonth('2027-03', 'end', now)).toBe(2026 * 12 + 4);
  });

  it("resolves present to today's month on an end only", () => {
    expect(parseYearMonth('present', 'end', NOW)).toBe(2026 * 12 + 11);
    expect(parseYearMonth(' Present ', 'end', NOW)).toBe(2026 * 12 + 11);
    expect(parseYearMonth('present', 'start', NOW)).toBeNull();
  });

  it('gives null for missing or unreadable dates', () => {
    expect(parseYearMonth(null, 'start', NOW)).toBeNull();
    expect(parseYearMonth('2019-13', 'start', NOW)).toBeNull();
    expect(parseYearMonth('Jan 2019', 'start', NOW)).toBeNull();
    expect(parseYearMonth('19', 'end', NOW)).toBeNull();
  });

  it('defaults to the real clock', () => {
    const today = new Date();
    expect(parseYearMonth('present', 'end')).toBe(
      today.getUTCFullYear() * 12 + today.getUTCMonth()
    );
  });
});

describe('calculateExperienceBand', () => {
  it("works out the mock-up's career with the real transfer factor, not raw overlap", () => {
    const result = band(
      [
        role('2022-06', 'present', '2134'),
        role('2019-01', '2022-05', '3131'),
        role('2015-09', '2018-12', '1223', true)
      ],
      // overlap 0.31 between 3131 and 2134 → getTransferFactorForSocs gives 0.5; 1223 unrelated → 0.1
      { '3131': 0.5, '1223': 0.1 }
    );
    // 55 × 1 + 41 × 0.5 + 40 × 0.5 × 0.1 = 77.5 months
    expect(result.effectiveYears).toBe(6.5);
    expect(result.band).toBe('senior');
    expect(result.currentSoc).toBe('2134');
    expect(result.overlapMonths).toBe(0);
    expect(result.roles.map((r) => r.months)).toEqual([55, 41, 40]);
    expect(result.roles.map((r) => r.monthlyWeight)).toEqual([1, 0.5, 0.05]);
    expect(result.roles[0]!.currentLine).toBe(true);
    expect(result.roles[1]!.currentLine).toBe(false);
  });

  it("matches the feature doc's 1.7 + 8 × 0.15 = 2.9 years, Junior", () => {
    const result = band([role('2025-05', 'present', '2134'), role('2017-01', '2024-12', '1221')], {
      '1221': 0.15
    });
    // 20 months + 96 × 0.15 = 34.4 months = 2.87 years
    expect(result.effectiveYears).toBe(2.9);
    expect(result.band).toBe('junior');
  });

  it('advances present with the clock', () => {
    const roles = [role('2024-01', 'present', '2134')];
    expect(band(roles, {}, null, new Date(Date.UTC(2026, 11, 20))).effectiveYears).toBe(3);
    expect(band(roles, {}, null, new Date(Date.UTC(2027, 5, 15))).effectiveYears).toBe(3.5);
    expect(band(roles, {}, null, new Date(Date.UTC(2033, 11, 1))).band).toBe('veteran');
  });

  it('counts part-time at half', () => {
    const result = band([role('2021-01', '2026-12', '2134', true)]);
    expect(result.roles[0]!.monthlyWeight).toBe(0.5);
    expect(result.effectiveYears).toBe(3);
    expect(result.band).toBe('intermediate');
  });

  it('counts a month two roles share once, under the role that counts for more', () => {
    const result = band(
      [
        role('2020-01', '2020-12', '2134', true), // part-time current line: 0.5
        role('2020-07', '2021-06', '2134') // full-time current line: 1
      ],
      {},
      null
    );
    expect(result.overlapMonths).toBe(6);
    expect(result.roles[0]!.countedMonths).toBe(6);
    expect(result.roles[1]!.countedMonths).toBe(12);
    // 6 × 0.5 + 12 × 1 = 15 months
    expect(result.effectiveYears).toBe(1.3);
  });

  it('breaks an overlap tie in favour of the current line of work, then the earlier role', () => {
    const tie = band(
      [role('2020-01', '2020-12', '3131'), role('2020-01', '2021-06', '2134', true)],
      { '3131': 0.5 }
    );
    // both weigh 0.5 a month; the current line (role 2, most recent) takes the shared months
    expect(tie.currentSoc).toBe('2134');
    expect(tie.roles.map((r) => r.countedMonths)).toEqual([0, 18]);

    const same = band(
      [role('2020-01', '2020-06', '3131'), role('2020-01', '2020-06', '5434')],
      { '3131': 0.3, '5434': 0.3 },
      '2134'
    );
    expect(same.roles.map((r) => r.countedMonths)).toEqual([6, 0]);
  });

  it('leaves a career gap uncounted', () => {
    const result = band([role('2015-01', '2015-12', '2134'), role('2020-01', '2020-12', '2134')]);
    expect(result.effectiveYears).toBe(2);
    expect(result.overlapMonths).toBe(0);
  });

  it('counts nothing for missing, unreadable or backwards dates and flags them', () => {
    const result = band([
      role(null, '2020-01', '2134'),
      role('2020', 'sometime', '2134'),
      role('2021-05', '2020-01', '2134'),
      role('2022-01', '2022-12', '2134')
    ]);
    expect(result.roles.map((r) => r.missingDates)).toEqual([true, true, true, false]);
    expect(result.roles.map((r) => r.months)).toEqual([0, 0, 0, 12]);
    expect(result.effectiveYears).toBe(1);
  });

  it('reads YYYY dates as whole years', () => {
    const result = band([role('2018', '2020', '2134')]);
    expect(result.roles[0]!.months).toBe(36);
    expect(result.band).toBe('intermediate');
  });

  it('falls back to 0.1 for an unmatched role or a SOC with no factor', () => {
    const result = band(
      [
        role('2024-01', '2024-12', '2134'),
        role('2020-01', '2020-12', null),
        role('2019-01', '2019-12', '9999')
      ],
      {}
    );
    expect(result.roles.map((r) => r.fieldMultiplier)).toEqual([1, 0.1, 0.1]);
    // 12 + 12 × 0.1 + 12 × 0.1 = 14.4 months
    expect(result.effectiveYears).toBe(1.2);
  });

  it('clamps a factor outside 0.1–0.5 and ignores one that is not a number', () => {
    const result = band(
      [
        role('2024-01', '2024-12', '2134'),
        role('2020-01', '2020-12', '3131'),
        role('2019-01', '2019-12', '1223'),
        role('2018-01', '2018-12', '5434')
      ],
      { '3131': 0.9, '1223': 0, '5434': Number.NaN }
    );
    expect(result.roles.map((r) => r.fieldMultiplier)).toEqual([1, 0.5, 0.1, 0.1]);
  });

  it("uses the account profile's SOC when no dated role has one", () => {
    const result = band(
      [role('2020-01', '2022-12', null), role('2023-01', 'present', null)],
      {},
      '2134'
    );
    expect(result.currentSoc).toBe('2134');
    expect(result.roles.every((r) => !r.currentLine)).toBe(true);

    const matched = band(
      [role('2020-01', '2022-12', '2134'), role(null, null, '3131')],
      {},
      '3131'
    );
    // the undated 3131 role can't be the most recent; the dated 2134 role is
    expect(matched.currentSoc).toBe('2134');
  });

  it('has no current line when nothing has a valid SOC', () => {
    const result = band([role('2020-01', '2020-12', 'abcd')], {}, 'bad');
    expect(result.currentSoc).toBeNull();
    expect(result.roles[0]!.fieldMultiplier).toBe(0.1);
  });

  it('picks the most recent role by end date, then by later start', () => {
    const result = band([role('2010-01', 'present', '3131'), role('2024-01', 'present', '2134')], {
      '3131': 0.5
    });
    expect(result.currentSoc).toBe('2134');
  });

  it.each([
    [35, 'junior', 2.9],
    [36, 'intermediate', 3],
    [71, 'intermediate', 5.9],
    [72, 'senior', 6],
    [119, 'senior', 9.9],
    [120, 'veteran', 10]
  ] as const)('puts %i months in the %s band', (months, expected, years) => {
    const startIndex = 2026 * 12 + 11 - months + 1;
    const start = `${Math.floor(startIndex / 12)}-${String((startIndex % 12) + 1).padStart(2, '0')}`;
    const result = band([role(start, '2026-12', '2134')]);
    expect(result.roles[0]!.months).toBe(months);
    expect(result.band).toBe(expected);
    expect(result.effectiveYears).toBe(years);
  });

  it('counts an empty profile as Junior with nothing counted', () => {
    const result = band([]);
    expect(result).toEqual({
      band: 'junior',
      effectiveYears: 0,
      currentSoc: null,
      overlapMonths: 0,
      roles: []
    });
  });
});

describe('latestDatedRoleIndex', () => {
  const now = new Date(Date.UTC(2026, 11, 20));
  const role = (
    start: string | null,
    end: string | null,
    socCode: string | null = null
  ): ExperienceBandRoleInput => ({
    start,
    end,
    partTime: false,
    socCode
  });

  it('agrees with the current line of work when two roles both run to present', () => {
    const roles = [role('2010-01', 'present', '3131'), role('2024-01', 'present', '2134')];
    expect(latestDatedRoleIndex(roles, now)).toBe(1);
    expect(
      calculateExperienceBand({ roles, transferFactors: {}, fallbackSocCode: null }, now).currentSoc
    ).toBe('2134');
  });

  it('skips roles with missing or backwards dates, matched or not', () => {
    expect(
      latestDatedRoleIndex([role('2019', '2020'), role('2023', null), role('2024', '2022')], now)
    ).toBe(0);
    expect(latestDatedRoleIndex([role(null, 'present')], now)).toBe(-1);
  });

  it('keeps the earlier role on a full tie', () => {
    expect(latestDatedRoleIndex([role('2020', '2022'), role('2020', '2022')], now)).toBe(0);
  });
});
