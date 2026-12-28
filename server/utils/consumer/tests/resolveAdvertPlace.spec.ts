import { describe, expect, it } from 'vitest';
import { resolveAdvertPlace } from '../resolveAdvertPlace';

const regionName = (input: string): string | null => {
  const place = resolveAdvertPlace(input);
  return place.kind === 'region' ? place.region.name : null;
};

describe('resolveAdvertPlace', () => {
  it('places towns, cities and postcodes in their region', () => {
    expect(regionName('Manchester')).toBe('North West');
    expect(regionName('Belfast')).toBe('Northern Ireland');
    expect(regionName('CV34 4AB')).toBe('West Midlands');
  });

  it('uses the UK_REGIONS display name for the East of England', () => {
    expect(resolveAdvertPlace('East')).toEqual({
      kind: 'region',
      region: { gss: 'E12000006', name: 'East of England' }
    });
  });

  it('tries each part of a longer place name', () => {
    expect(regionName('Reading, Berkshire')).toBe('South East');
    expect(regionName('Bristol (Hybrid)')).toBe('South West');
    expect(regionName('Hybrid - Leeds')).toBe('Yorkshire and The Humber');
  });

  it('lets a place win over a remote word', () => {
    expect(regionName('London (hybrid, remote)')).toBe('London');
    expect(regionName('Leeds / Remote')).toBe('Yorkshire and The Humber');
  });

  it('counts an advert with no place and a remote word as remote', () => {
    for (const input of ['Remote', 'Work from home', 'Remote, UK', 'Home-based', 'WFH']) {
      expect(resolveAdvertPlace(input), input).toEqual({ kind: 'remote' });
    }
  });

  it('cannot place country-wide, unknown or empty names', () => {
    for (const input of ['England', 'United Kingdom', 'Nationwide', 'Hub Office 3', '', '   ']) {
      expect(resolveAdvertPlace(input), input).toEqual({ kind: 'unresolved' });
    }
    expect(resolveAdvertPlace(null)).toEqual({ kind: 'unresolved' });
    expect(resolveAdvertPlace(undefined)).toEqual({ kind: 'unresolved' });
  });
});

describe('resolveAdvertPlace in the US (us-job-comparisons)', () => {
  const stateOf = (input: string): string | null => {
    const place = resolveAdvertPlace(input, 'USA');
    return place.kind === 'region' ? place.region.gss : null;
  };

  it('places "City, ST" by its state code, right to left', () => {
    expect(stateOf('Austin, TX')).toBe('US-TX');
    expect(stateOf('New York, NY')).toBe('US-NY');
    expect(stateOf('Kansas City, MO')).toBe('US-MO');
    expect(stateOf('Austin, TX 78701')).toBe('US-TX');
    expect(resolveAdvertPlace('Huntsville, AL', 'USA')).toEqual({
      kind: 'region',
      region: { gss: 'US-AL', name: 'Alabama' }
    });
  });

  it('places full state names', () => {
    expect(stateOf('California')).toBe('US-CA');
    expect(stateOf('indiana')).toBe('US-IN');
    expect(stateOf('Washington')).toBe('US-WA');
  });

  it('places Washington DC in DC, never Washington state', () => {
    for (const input of ['Washington DC', 'Washington, DC', 'Washington, D.C.', 'DC']) {
      expect(stateOf(input), input).toBe('US-DC');
    }
    expect(stateOf('Washington, DC, United States')).toBe('US-DC');
  });

  it('lets a state win over a remote or hybrid word', () => {
    expect(stateOf('Chicago, IL (Hybrid)')).toBe('US-IL');
    expect(stateOf('Remote - Denver, CO')).toBe('US-CO');
  });

  it('counts a remote advert with no state as remote', () => {
    expect(resolveAdvertPlace('Remote', 'USA')).toEqual({ kind: 'remote' });
    expect(resolveAdvertPlace('Remote, US', 'USA')).toEqual({ kind: 'remote' });
  });

  it('cannot place the whole country, territories, or lower-case words', () => {
    for (const input of [
      'United States',
      'USA',
      'San Juan, PR',
      'Puerto Rico',
      'Guam',
      'US Virgin Islands',
      'in the city',
      ''
    ]) {
      expect(resolveAdvertPlace(input, 'USA'), input).toEqual({ kind: 'unresolved' });
    }
  });

  it('keeps UK adverts on UK places by default', () => {
    expect(resolveAdvertPlace('Austin, TX').kind).toBe('unresolved');
  });
});
