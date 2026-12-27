import { divisionById, divisionForState, divisionStateNames, US_DIVISIONS } from '../usDivisions';
import { describe, expect, it } from 'vitest';
import { US_STATES } from '../usStates';

describe('US Census divisions', () => {
  it('puts each of the 50 states and DC in exactly one of nine divisions', () => {
    expect(US_DIVISIONS).toHaveLength(9);
    const all = US_DIVISIONS.flatMap((d) => d.states);
    expect(all).toHaveLength(51);
    expect([...all].sort()).toEqual(US_STATES.map((s) => s.code).sort());
  });

  it('uses the BLS series that exist (pre-flight 0.3)', () => {
    expect(US_DIVISIONS.map((d) => d.id)).toEqual([
      'CUUR0110SA0',
      'CUUR0120SA0',
      'CUUR0230SA0',
      'CUUR0240SA0',
      'CUUR0350SA0',
      'CUUR0360SA0',
      'CUUR0370SA0',
      'CUUR0480SA0',
      'CUUR0490SA0'
    ]);
  });

  it('looks a division up by state and by id', () => {
    expect(divisionForState('US-CA')?.name).toBe('Pacific');
    expect(divisionForState('US-DC')?.id).toBe('CUUR0350SA0');
    expect(divisionForState('US-IL')?.name).toBe('East North Central');
    expect(divisionForState('US-PR')).toBeNull();
    expect(divisionForState(null)).toBeNull();
    expect(divisionById('CUUR0240SA0')?.states).toContain('US-MN');
    expect(divisionById('CUUR0210SA0')).toBeNull();
    expect(divisionById(undefined)).toBeNull();
  });

  it('names the states in a division', () => {
    expect(divisionStateNames(divisionById('CUUR0490SA0')!)).toEqual([
      'Alaska',
      'California',
      'Hawaii',
      'Oregon',
      'Washington'
    ]);
  });
});
