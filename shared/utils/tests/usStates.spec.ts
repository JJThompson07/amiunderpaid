import { describe, expect, it } from 'vitest';
import {
  isUsStateCode,
  US_STATES,
  usStateByAbbr,
  usStateByCode,
  usStateByFips,
  usStateByName
} from '../usStates';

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
    expect(usStateByCode('US-CA')).toEqual({ code: 'US-CA', name: 'California', fips: '06' });
    expect(usStateByCode('US-DC')?.name).toBe('District of Columbia');
    expect(usStateByCode('E12000007')).toBeNull();
    expect(usStateByCode(null)).toBeNull();
    expect(usStateByName('  new york ')).toEqual({ code: 'US-NY', name: 'New York', fips: '36' });
    expect(usStateByName(undefined)).toBeNull();
    expect(isUsStateCode(42)).toBe(false);
  });

  it('gives every state a unique two-digit FIPS code and looks states up by it', () => {
    expect(new Set(US_STATES.map((s) => s.fips)).size).toBe(51);
    expect(US_STATES.every((s) => /^\d{2}$/.test(s.fips))).toBe(true);
    expect(usStateByFips('06')?.code).toBe('US-CA');
    expect(usStateByFips('11')?.name).toBe('District of Columbia');
    expect(usStateByFips('56')?.code).toBe('US-WY');
    expect(usStateByFips('72')).toBeNull();
    expect(usStateByFips(null)).toBeNull();
  });

  it('finds a state by its upper-case USPS code only (us-job-comparisons)', () => {
    expect(usStateByAbbr('CA')?.code).toBe('US-CA');
    expect(usStateByAbbr(' DC ')?.name).toBe('District of Columbia');
    expect(usStateByAbbr('NY')?.name).toBe('New York');
    // words in a place name never match a state
    expect(usStateByAbbr('in')).toBeNull();
    expect(usStateByAbbr('Or')).toBeNull();
    expect(usStateByAbbr('CAL')).toBeNull();
    // territories aren't places
    for (const territory of ['PR', 'GU', 'VI', 'AS', 'MP']) {
      expect(usStateByAbbr(territory)).toBeNull();
    }
    expect(usStateByAbbr(null)).toBeNull();
    expect(usStateByAbbr(undefined)).toBeNull();
  });
});
