import { describe, expect, it } from 'vitest';
import { isUsStateCode, US_STATES, usStateByCode, usStateByName } from '../usStates';

describe('US states', () => {
  it('lists the 50 states and DC, with unique US- codes', () => {
    expect(US_STATES).toHaveLength(51);
    expect(new Set(US_STATES.map((s) => s.code)).size).toBe(51);
    expect(US_STATES.every((s) => /^US-[A-Z]{2}$/.test(s.code))).toBe(true);
  });

  it('leaves out the territories', () => {
    for (const code of ['US-PR', 'US-GU', 'US-VI']) {
      expect(isUsStateCode(code)).toBe(false);
    }
    expect(usStateByName('Puerto Rico')).toBeNull();
  });

  it('looks states up by code and by name', () => {
    expect(usStateByCode('US-CA')).toEqual({ code: 'US-CA', name: 'California' });
    expect(usStateByCode('US-DC')?.name).toBe('District of Columbia');
    expect(usStateByCode('E12000007')).toBeNull();
    expect(usStateByCode(null)).toBeNull();
    expect(usStateByName('  new york ')).toEqual({ code: 'US-NY', name: 'New York' });
    expect(usStateByName(undefined)).toBeNull();
    expect(isUsStateCode(42)).toBe(false);
  });
});
