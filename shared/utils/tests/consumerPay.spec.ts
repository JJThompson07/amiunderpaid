import { describe, expect, it } from 'vitest';
import { payBarLayout, payBarPosition, payTone, pickPayMarks } from '../consumerPay';

describe('payBarLayout', () => {
  // 10th 40k, typical 50k, 90th 70k: the stretches are uneven on purpose
  const at = (salary: number): ReturnType<typeof payBarLayout> =>
    payBarLayout({ low: 40000, mid: 50000, high: 70000, salary });

  it('puts the marks inside the bar: 10th at 12%, typical at 50%, 90th at 88%', () => {
    expect(at(40000)).toEqual({ position: 12, zone: 'lower_half' });
    expect(at(50000)).toEqual({ position: 50, zone: 'at_mid' });
    expect(at(70000)).toEqual({ position: 88, zone: 'upper_half' });
  });

  it('scales each stretch between marks on its own', () => {
    expect(at(45000)).toEqual({ position: 31, zone: 'lower_half' });
    expect(at(60000)).toEqual({ position: 69, zone: 'upper_half' });
  });

  it('shows pay beyond an end mark past it, not at it', () => {
    // a tenth of the stretch above the 90th mark: 88 + 0.1 * 12 * 3
    expect(at(72000)?.zone).toBe('above_high');
    expect(at(72000)?.position).toBeCloseTo(91.6);
    expect(at(39000)?.zone).toBe('below_low');
    expect(at(39000)?.position).toBeCloseTo(8.4);
  });

  it('stops far-out pay at 3% and 97%', () => {
    expect(at(500000)).toEqual({ position: 97, zone: 'above_high' });
    expect(at(1000)).toEqual({ position: 3, zone: 'below_low' });
  });

  it('takes other mark positions and ends', () => {
    expect(
      payBarLayout({ low: 0, mid: 50, high: 100, salary: 75, lowPct: 0, highPct: 100 })
    ).toEqual({ position: 75, zone: 'upper_half' });
    expect(payBarLayout({ low: 40, mid: 50, high: 70, salary: 200, maxPct: 99 })?.position).toBe(
      99
    );
  });

  it('draws no bar without usable marks or a usable salary', () => {
    expect(payBarLayout({ low: null, mid: 50000, high: 70000, salary: 1 })).toBeNull();
    expect(payBarLayout({ low: 40000, mid: 50000, high: null, salary: 1 })).toBeNull();
    expect(payBarLayout({ low: 50000, mid: 50000, high: 70000, salary: 1 })).toBeNull();
    expect(payBarLayout({ low: 40000, mid: 50000, high: 50000, salary: 1 })).toBeNull();
    expect(payBarLayout({ low: 60000, mid: 50000, high: 40000, salary: 1 })).toBeNull();
    expect(payBarLayout({ low: 40000, mid: 50000, high: 70000, salary: NaN })).toBeNull();
  });
});

describe('payBarPosition', () => {
  it('is the layout’s position, or null', () => {
    expect(payBarPosition(50000, 40000, 50000, 70000)).toBe(50);
    expect(payBarPosition(50000, null, 50000, 70000)).toBeNull();
  });
});

describe('pickPayMarks', () => {
  const figures = { p10: 30000, p25: 40000, p50: 50000, p75: 65000, p90: 80000 };

  it('prefers the 10th and 90th percentiles', () => {
    expect(pickPayMarks(figures)).toEqual({ lowMark: 30000, highMark: 80000, markKind: 'decile' });
  });

  it('falls back to the quarters, then to none', () => {
    expect(pickPayMarks({ ...figures, p90: null })).toEqual({
      lowMark: 40000,
      highMark: 65000,
      markKind: 'quartile'
    });
    expect(pickPayMarks({ ...figures, p10: 55000, p25: null })).toEqual({
      lowMark: null,
      highMark: null,
      markKind: 'none'
    });
  });
});

describe('payTone', () => {
  it('reads clearly above, clearly below, or about typical', () => {
    expect(payTone(74800, 51000)).toBe('high');
    expect(payTone(95000, 140000)).toBe('low');
    expect(payTone(52000, 50000)).toBe('typical');
    expect(payTone(55000, 50000)).toBe('high');
    expect(payTone(45000, 50000)).toBe('low');
  });
});
