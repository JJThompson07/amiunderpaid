import { describe, expect, it } from 'vitest';
import { payBarPosition } from '../consumerPay';

describe('payBarPosition', () => {
  // lower quarter 40k, typical 50k, upper quarter 70k: the halves are uneven on purpose
  const at = (salary: number): number | null => payBarPosition(salary, 40000, 50000, 70000);

  it('puts typical pay at the middle', () => {
    expect(at(50000)).toBe(50);
  });

  it('scales each half on its own', () => {
    expect(at(45000)).toBe(25);
    expect(at(40000)).toBe(0);
    expect(at(60000)).toBe(75);
    expect(at(70000)).toBe(100);
  });

  it('clamps salaries outside the quarters to the ends', () => {
    expect(at(20000)).toBe(0);
    expect(at(120000)).toBe(100);
  });

  it('draws no bar without usable quarters', () => {
    expect(payBarPosition(50000, null, 50000, 70000)).toBeNull();
    expect(payBarPosition(50000, 40000, 50000, null)).toBeNull();
    expect(payBarPosition(50000, 50000, 50000, 70000)).toBeNull();
    expect(payBarPosition(50000, 40000, 50000, 50000)).toBeNull();
    expect(payBarPosition(50000, 60000, 50000, 40000)).toBeNull();
  });
});
