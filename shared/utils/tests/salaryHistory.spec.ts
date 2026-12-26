import { type ConfirmedCvProfile, type ConfirmedRole, emptyConfirmedProfile } from '../cvConfirm';
import { describe, expect, it } from 'vitest';
import {
  currentRoleTitleOf,
  dismissalFor,
  evaluateSalaryNudge,
  monthsElapsedUtc,
  normalizeRoleTitle,
  parseSalaryHistoryWriteRequest,
  parseSalaryMonth,
  type SalaryHistoryEntry,
  type SalaryNudgeDismissal,
  sortSalaryEntries
} from '../salaryHistory';

const NOW = new Date('2026-12-22T10:00:00.000Z');

const role = (
  title: string,
  start: string | null,
  end: string | null,
  partTime = false
): ConfirmedRole => ({
  title,
  employer: null,
  start,
  end,
  partTime,
  responsibilities: [],
  achievements: [],
  socCode: null,
  matchedRole: null
});

const profileWith = (...roles: ConfirmedRole[]): ConfirmedCvProfile => ({
  ...emptyConfirmedProfile(),
  roles
});

const entry = (overrides: Partial<SalaryHistoryEntry> = {}): SalaryHistoryEntry => ({
  id: 'h1',
  amount: 54000,
  date: '2026-10-22T10:00:00.000Z',
  source: 'settings',
  roleTitle: 'Senior Platform Engineer',
  ...overrides
});

describe('normalizeRoleTitle', () => {
  it('trims, single-spaces and lower-cases', () => {
    expect(normalizeRoleTitle('  Lead   Platform Engineer ')).toBe('lead platform engineer');
  });

  it('is null for nothing or blank', () => {
    expect(normalizeRoleTitle(null)).toBeNull();
    expect(normalizeRoleTitle('   ')).toBeNull();
  });
});

describe('currentRoleTitleOf', () => {
  it('finds the role ending present', () => {
    const profile = profileWith(
      role('Lead Platform Engineer', '2026-11', 'present'),
      role('Senior Platform Engineer', '2021-07', '2026-10')
    );
    expect(currentRoleTitleOf(profile, NOW)).toBe('Lead Platform Engineer');
  });

  it('reads present in any case', () => {
    expect(currentRoleTitleOf(profileWith(role('Lead', '2026-11', 'Present')), NOW)).toBe('Lead');
  });

  it('prefers a full-time current role over a part-time one', () => {
    const profile = profileWith(
      role('Weekend tutor', '2026-06', 'present', true),
      role('Lead Platform Engineer', '2020-01', 'present')
    );
    expect(currentRoleTitleOf(profile, NOW)).toBe('Lead Platform Engineer');
  });

  it('then prefers the latest start, then the earlier in the list', () => {
    expect(
      currentRoleTitleOf(
        profileWith(role('Older', '2019-01', 'present'), role('Newer', '2024-01', 'present')),
        NOW
      )
    ).toBe('Newer');
    expect(
      currentRoleTitleOf(
        profileWith(role('First', null, 'present'), role('Second', null, 'present')),
        NOW
      )
    ).toBe('First');
  });

  it('is null with no profile, no current role, or an untitled one', () => {
    expect(currentRoleTitleOf(null, NOW)).toBeNull();
    expect(currentRoleTitleOf(profileWith(role('Past', '2019-01', '2020-01')), NOW)).toBeNull();
    expect(currentRoleTitleOf(profileWith(role('  ', '2019-01', 'present')), NOW)).toBeNull();
  });

  it('defaults to today', () => {
    expect(currentRoleTitleOf(profileWith(role('Lead', '2026-11', 'present')))).toBe('Lead');
  });
});

describe('monthsElapsedUtc', () => {
  it('counts whole calendar months', () => {
    expect(monthsElapsedUtc('2025-12-22T00:00:00.000Z', NOW)).toBe(12);
    expect(monthsElapsedUtc('2025-12-23T00:00:00.000Z', NOW)).toBe(11);
  });

  it('counts a day past the end of a short month at its last day', () => {
    expect(monthsElapsedUtc('2024-02-29T00:00:00.000Z', new Date('2025-02-28T00:00:00.000Z'))).toBe(
      12
    );
    expect(monthsElapsedUtc('2025-03-15T00:00:00.000Z', new Date('2026-03-14T00:00:00.000Z'))).toBe(
      11
    );
  });

  it('is 0 for a bad or future date', () => {
    expect(monthsElapsedUtc('not a date', NOW)).toBe(0);
    expect(monthsElapsedUtc('2027-06-01T00:00:00.000Z', NOW)).toBe(0);
  });
});

describe('evaluateSalaryNudge', () => {
  const newJob = profileWith(
    role('Lead Platform Engineer', '2026-11', 'present'),
    role('Senior Platform Engineer', '2021-07', '2026-10')
  );
  const sameJob = profileWith(role('Senior Platform Engineer', '2021-07', 'present'));

  it('is not due with no salary saved', () => {
    expect(
      evaluateSalaryNudge({ latestEntry: null, latestProfile: newJob, now: NOW, dismissal: null })
    ).toEqual({
      due: false
    });
  });

  it('is due for a new current role', () => {
    expect(
      evaluateSalaryNudge({
        latestEntry: entry(),
        latestProfile: newJob,
        now: NOW,
        dismissal: null
      })
    ).toEqual({
      due: true,
      reason: 'role',
      currentSalary: 54000,
      newRoleTitle: 'Lead Platform Engineer',
      yearCycle: 0,
      lastEntryDate: '2026-10-22T10:00:00.000Z'
    });
  });

  it('is not due for the same role written differently', () => {
    const latestProfile = profileWith(role('  senior   platform ENGINEER', '2021-07', 'present'));
    expect(
      evaluateSalaryNudge({ latestEntry: entry(), latestProfile, now: NOW, dismissal: null })
    ).toEqual({
      due: false
    });
  });

  it('never raises a new role against an entry saved with no career profile role', () => {
    expect(
      evaluateSalaryNudge({
        latestEntry: entry({ roleTitle: null }),
        latestProfile: newJob,
        now: NOW,
        dismissal: null
      })
    ).toEqual({ due: false });
  });

  it('is due a year on, with no profile or the same role', () => {
    const latestEntry = entry({ date: '2025-11-01T00:00:00.000Z' });
    for (const latestProfile of [null, sameJob]) {
      expect(
        evaluateSalaryNudge({ latestEntry, latestProfile, now: NOW, dismissal: null })
      ).toMatchObject({
        due: true,
        reason: 'year',
        newRoleTitle: null,
        yearCycle: 1
      });
    }
  });

  it('shows the new role when both apply', () => {
    const latestEntry = entry({ date: '2025-11-01T00:00:00.000Z' });
    expect(
      evaluateSalaryNudge({ latestEntry, latestProfile: newJob, now: NOW, dismissal: null })
    ).toMatchObject({
      reason: 'role',
      yearCycle: 1
    });
  });

  it('stays hidden after a dismissal until a new role, a new year or a new entry', () => {
    const latestEntry = entry({ date: '2026-08-22T10:00:00.000Z' });
    const nudge = evaluateSalaryNudge({
      latestEntry,
      latestProfile: newJob,
      now: NOW,
      dismissal: null
    });
    if (!nudge.due) {
      throw new Error('expected a due nudge');
    }
    const dismissal = dismissalFor(nudge, NOW.toISOString());
    expect(dismissal).toEqual({
      reason: 'role',
      roleTitle: 'lead platform engineer',
      lastEntryDate: '2026-08-22T10:00:00.000Z',
      yearCycle: 0,
      dismissedAt: NOW.toISOString()
    });
    expect(
      evaluateSalaryNudge({ latestEntry, latestProfile: newJob, now: NOW, dismissal })
    ).toEqual({ due: false });

    const promoted = profileWith(role('Principal Platform Engineer', '2026-12', 'present'));
    expect(
      evaluateSalaryNudge({ latestEntry, latestProfile: promoted, now: NOW, dismissal })
    ).toMatchObject({
      due: true,
      reason: 'role',
      newRoleTitle: 'Principal Platform Engineer'
    });

    const yearOn = new Date('2027-08-22T10:00:00.000Z');
    expect(
      evaluateSalaryNudge({ latestEntry, latestProfile: newJob, now: yearOn, dismissal })
    ).toMatchObject({
      due: true,
      yearCycle: 1
    });

    const newer = entry({
      id: 'h2',
      date: '2026-12-01T00:00:00.000Z',
      roleTitle: 'Senior Platform Engineer'
    });
    expect(
      evaluateSalaryNudge({ latestEntry: newer, latestProfile: newJob, now: NOW, dismissal })
    ).toMatchObject({
      due: true,
      reason: 'role'
    });
  });

  it('keeps a dismissed yearly reminder hidden until the next year, but not past a new role', () => {
    const latestEntry = entry({ date: '2025-11-01T00:00:00.000Z' });
    const nudge = evaluateSalaryNudge({
      latestEntry,
      latestProfile: sameJob,
      now: NOW,
      dismissal: null
    });
    if (!nudge.due) {
      throw new Error('expected a due nudge');
    }
    const dismissal: SalaryNudgeDismissal = dismissalFor(nudge, NOW.toISOString());
    expect(dismissal.roleTitle).toBeNull();
    expect(
      evaluateSalaryNudge({ latestEntry, latestProfile: sameJob, now: NOW, dismissal })
    ).toEqual({ due: false });
    expect(
      evaluateSalaryNudge({ latestEntry, latestProfile: newJob, now: NOW, dismissal })
    ).toMatchObject({
      reason: 'role'
    });
    expect(
      evaluateSalaryNudge({
        latestEntry,
        latestProfile: sameJob,
        now: new Date('2027-11-02T00:00:00.000Z'),
        dismissal
      })
    ).toMatchObject({ reason: 'year', yearCycle: 2 });
  });
});

describe('parseSalaryHistoryWriteRequest', () => {
  it('reads a save with a valid salary, rounded', () => {
    expect(parseSalaryHistoryWriteRequest({ action: 'save', salary: 58000.4 })).toEqual({
      action: 'save',
      salary: 58000
    });
  });

  it('reads a confirmed home gross with a save, and refuses a bad one (openspec us-accounts-profile)', () => {
    expect(
      parseSalaryHistoryWriteRequest({ action: 'save', salary: 110000, confirmHomeSalary: 86000.2 })
    ).toEqual({ action: 'save', salary: 110000, confirmHomeSalary: 86000 });
    expect(
      parseSalaryHistoryWriteRequest({ action: 'save', salary: 110000, confirmHomeSalary: 'lots' })
    ).toBeNull();
    expect(
      parseSalaryHistoryWriteRequest({ action: 'save', salary: -1, confirmHomeSalary: 1 })
    ).toBeNull();
  });

  it('reads an unchanged confirmation', () => {
    expect(parseSalaryHistoryWriteRequest({ action: 'unchanged', salary: 1 })).toEqual({
      action: 'unchanged'
    });
  });

  it('refuses anything else', () => {
    expect(parseSalaryHistoryWriteRequest(null)).toBeNull();
    expect(parseSalaryHistoryWriteRequest('save')).toBeNull();
    expect(parseSalaryHistoryWriteRequest({ action: 'save', salary: 0 })).toBeNull();
    expect(parseSalaryHistoryWriteRequest({ action: 'save', salary: '58000' })).toBeNull();
    expect(parseSalaryHistoryWriteRequest({ action: 'delete' })).toBeNull();
  });
});

describe('sortSalaryEntries', () => {
  it('puts the newest first, then the higher id, without changing the input', () => {
    const input = [
      entry({ id: 'a', date: '2025-03-01T00:00:00.000Z' }),
      entry({ id: 'c', date: '2026-12-14T00:00:00.000Z' }),
      entry({ id: 'b', date: '2026-12-14T00:00:00.000Z' })
    ];
    expect(sortSalaryEntries(input).map((item) => item.id)).toEqual(['c', 'b', 'a']);
    expect(input.map((item) => item.id)).toEqual(['a', 'c', 'b']);
  });
});

describe('previous salary requests', () => {
  it('reads a previous salary with its month', () => {
    expect(
      parseSalaryHistoryWriteRequest({ action: 'previous', salary: 55000.2, month: '2025-03' })
    ).toEqual({ action: 'previous', salary: 55000, month: '2025-03' });
  });

  it('refuses a bad salary or month', () => {
    for (const body of [
      { action: 'previous', salary: 0, month: '2025-03' },
      { action: 'previous', salary: 55000 },
      { action: 'previous', salary: 55000, month: '2025-13' },
      { action: 'previous', salary: 55000, month: '2025-3' },
      { action: 'previous', salary: 55000, month: '1899-12' },
      { action: 'previous', salary: '55000', month: '2025-03' }
    ]) {
      expect(parseSalaryHistoryWriteRequest(body)).toBeNull();
    }
  });
});

describe('parseSalaryMonth', () => {
  it('takes YYYY-MM from 1900-01 to 9999-12', () => {
    expect(parseSalaryMonth('1900-01')).toBe('1900-01');
    expect(parseSalaryMonth('9999-12')).toBe('9999-12');
  });

  it('refuses anything else', () => {
    expect(parseSalaryMonth('1899-12')).toBeNull();
    expect(parseSalaryMonth('2025-00')).toBeNull();
    expect(parseSalaryMonth('2025-03-01')).toBeNull();
    expect(parseSalaryMonth(202503)).toBeNull();
  });
});
