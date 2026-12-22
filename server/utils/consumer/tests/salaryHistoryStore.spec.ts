import { describe, expect, it } from 'vitest';
import { dismissalOrNull, entryOrNull, storedSalaryOf } from '../salaryHistoryStore';

// The transaction writes (readSalaryState, writeSalaryEntries) run through the endpoint
// functions in salaryHistory.spec.ts and updateConsumerProfile in account.spec.ts.

describe('entryOrNull', () => {
  it('reads a stored entry, with a blank role as none', () => {
    expect(
      entryOrNull('h1', {
        amount: 54000,
        date: '2025-03-01T00:00:00.000Z',
        source: 'backfill',
        roleTitle: ' '
      })
    ).toEqual({
      id: 'h1',
      amount: 54000,
      date: '2025-03-01T00:00:00.000Z',
      source: 'backfill',
      roleTitle: null
    });
  });

  it.each([
    ['not an object', null],
    ['an array', []],
    ['a fractional amount', { amount: 1.5, date: '2025-03-01', source: 'settings' }],
    ['a text amount', { amount: '1', date: '2025-03-01', source: 'settings' }],
    ['a missing date', { amount: 1, source: 'settings' }],
    ['an unknown source', { amount: 1, date: '2025-03-01', source: 'guess' }]
  ])('refuses %s', (_label, data) => {
    expect(entryOrNull('h1', data)).toBeNull();
  });
});

describe('dismissalOrNull', () => {
  const good = {
    reason: 'role',
    roleTitle: 'lead',
    lastEntryDate: '2026-10-01T00:00:00.000Z',
    yearCycle: 0,
    dismissedAt: '2026-12-22T10:00:00.000Z'
  };

  it('reads a stored dismissal, with or without a role', () => {
    expect(dismissalOrNull(good)).toEqual(good);
    expect(dismissalOrNull({ ...good, reason: 'year', roleTitle: null })).toMatchObject({
      roleTitle: null
    });
  });

  it.each([
    ['nothing', null],
    ['an unknown reason', { ...good, reason: 'other' }],
    ['a numeric role', { ...good, roleTitle: 3 }],
    ['a missing entry date', { ...good, lastEntryDate: undefined }],
    ['a fractional cycle', { ...good, yearCycle: 0.5 }],
    ['a missing dismissal time', { ...good, dismissedAt: undefined }]
  ])('refuses %s', (_label, value) => {
    expect(dismissalOrNull(value)).toBeNull();
  });
});

describe('storedSalaryOf', () => {
  it('is the saved salary only when it is a positive number', () => {
    expect(storedSalaryOf({ salary: 54000 })).toBe(54000);
    expect(storedSalaryOf({ salary: 0 })).toBeNull();
    expect(storedSalaryOf({ salary: '54000' })).toBeNull();
    expect(storedSalaryOf({})).toBeNull();
  });
});
