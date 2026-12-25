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
