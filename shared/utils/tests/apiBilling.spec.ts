import {
  allowanceFor,
  levelChangePence,
  MINIMUM_CHARGE_PENCE,
  nextMonthStart,
  proRataPence,
  proRataShare,
  startChargePence,
  usageMonth
} from '../apiBilling';
import { describe, expect, it } from 'vitest';

const at = (iso: string): number => Date.parse(iso);

describe('usageMonth', () => {
  it('is the UTC calendar month', () => {
    expect(usageMonth(at('2026-12-16T12:00:00Z'))).toBe('2026-12');
    // 23:30 on 31 December in UTC-1 is already January in UTC
    expect(usageMonth(Date.UTC(2027, 0, 1, 0, 30))).toBe('2027-01');
  });
});

describe('nextMonthStart', () => {
  it('is 00:00 UTC on the next 1st, across a year end', () => {
    expect(new Date(nextMonthStart(at('2026-12-16T00:00:00Z'))).toISOString()).toBe(
      '2027-01-01T00:00:00.000Z'
    );
    expect(new Date(nextMonthStart(at('2027-02-01T00:00:00Z'))).toISOString()).toBe(
      '2027-03-01T00:00:00.000Z'
    );
  });
});

describe('proRataShare', () => {
  it('is the share of the month still to come', () => {
    expect(proRataShare(at('2026-12-16T00:00:00Z'))).toBeCloseTo(16 / 31, 10);
    expect(proRataShare(at('2027-02-15T00:00:00Z'))).toBeCloseTo(14 / 28, 10);
    expect(proRataShare(at('2028-02-15T00:00:00Z'))).toBeCloseTo(15 / 29, 10);
    expect(proRataShare(at('2026-11-16T00:00:00Z'))).toBeCloseTo(15 / 30, 10);
  });

  it('is 1 at the first instant of a month and near 0 at its last second', () => {
    expect(proRataShare(at('2026-12-01T00:00:00Z'))).toBe(1);
    expect(proRataShare(at('2026-12-31T23:59:59Z'))).toBeCloseTo(1 / (31 * 86400), 12);
  });
});

describe('charges', () => {
  it('matches the pre-flight: Hobby 5k from 3 Dec 10:05 UTC is 461p', () => {
    expect(proRataPence(500, at('2026-12-03T10:05:36Z'))).toBe(461);
  });

  it('charges a mid-month start pro rata', () => {
    expect(startChargePence(1000, at('2026-12-16T00:00:00Z'))).toBe(516);
  });

  it('raises a start under £1 to the minimum', () => {
    expect(proRataPence(500, at('2026-12-29T00:00:00Z'))).toBe(48);
    expect(startChargePence(500, at('2026-12-29T00:00:00Z'))).toBe(MINIMUM_CHARGE_PENCE);
  });

  it('charges an upgrade the difference, at least £1, and credits a downgrade', () => {
    expect(levelChangePence(500, 1000, at('2026-12-16T00:00:00Z'))).toBe(258);
    expect(levelChangePence(1000, 1500, at('2026-12-30T00:00:00Z'))).toBe(MINIMUM_CHARGE_PENCE);
    expect(levelChangePence(1000, 500, at('2026-12-16T00:00:00Z'))).toBe(-258);
  });

  it('charges the minimum for an upgrade whose difference rounds to nothing', () => {
    // five minutes before the month ends both levels' remaining time rounds to 0p
    expect(levelChangePence(500, 1000, at('2026-12-31T23:55:00Z'))).toBe(MINIMUM_CHARGE_PENCE);
    expect(levelChangePence(1000, 500, at('2026-12-31T23:55:00Z'))).toBe(0);
  });
});

describe('allowanceFor', () => {
  it('buys requests in proportion to the amount, rounded down', () => {
    expect(allowanceFor(15000, 516, 1000)).toBe(7740);
    expect(allowanceFor(5000, 100, 500)).toBe(1000);
    expect(allowanceFor(10000, 258, 500)).toBe(5160);
    expect(allowanceFor(15000, 1000, 1000)).toBe(15000);
  });

  it('rounds a credit towards zero', () => {
    expect(allowanceFor(10000, -258, 500)).toBe(-5160);
    expect(allowanceFor(10, -1, 3)).toBe(-3);
  });
});
