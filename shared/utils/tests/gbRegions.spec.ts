import { describe, expect, it } from 'vitest';
import {
  asheRegionName,
  isUkRegionGss,
  UK_REGION_BY_GSS,
  UK_REGIONS,
  ukRegionByGss,
  ukRegionByName
} from '../gbRegions';

describe('asheRegionName', () => {
  it('gives the name ASHE publishes a GB region under', () => {
    expect(asheRegionName('E12000006')).toBe('East');
    expect(asheRegionName('S92000003')).toBe('Scotland');
  });

  it('is null for Northern Ireland, an unknown code or no code', () => {
    expect(asheRegionName('N92000002')).toBeNull();
    expect(asheRegionName('E99999999')).toBeNull();
    expect(asheRegionName(null)).toBeNull();
    expect(asheRegionName(undefined)).toBeNull();
  });
});

describe('UK_REGIONS', () => {
  it('holds the 12 UK regions and nations once each, ending with Northern Ireland', () => {
    expect(UK_REGIONS).toHaveLength(12);
    expect(UK_REGION_BY_GSS.size).toBe(12);
    expect(UK_REGIONS.map((region) => region.gss)).toEqual([
      'E12000001',
      'E12000002',
      'E12000003',
      'E12000004',
      'E12000005',
      'E12000006',
      'E12000007',
      'E12000008',
      'E12000009',
      'W92000004',
      'S92000003',
      'N92000002'
    ]);
    expect(UK_REGIONS.at(-1)).toEqual({ gss: 'N92000002', name: 'Northern Ireland' });
  });

  it('uses the display name for the East, not the ASHE one', () => {
    expect(ukRegionByGss('E12000006')?.name).toBe('East of England');
  });
});

describe('isUkRegionGss', () => {
  it('accepts each region code and nothing else', () => {
    for (const region of UK_REGIONS) {
      expect(isUkRegionGss(region.gss)).toBe(true);
    }
    expect(isUkRegionGss('E06000038')).toBe(false);
    expect(isUkRegionGss('K02000001')).toBe(false);
    expect(isUkRegionGss(12)).toBe(false);
    expect(isUkRegionGss(null)).toBe(false);
  });
});

describe('ukRegionByGss', () => {
  it('finds a region by code, and is null otherwise', () => {
    expect(ukRegionByGss('N92000002')).toEqual({ gss: 'N92000002', name: 'Northern Ireland' });
    expect(ukRegionByGss('E07000222')).toBeNull();
    expect(ukRegionByGss('')).toBeNull();
    expect(ukRegionByGss(null)).toBeNull();
    expect(ukRegionByGss(undefined)).toBeNull();
  });
});

describe('ukRegionByName', () => {
  it('finds a region by display name, ignoring case and spacing', () => {
    expect(ukRegionByName('South East')?.gss).toBe('E12000008');
    expect(ukRegionByName('  east   of england ')?.gss).toBe('E12000006');
    expect(ukRegionByName('NORTHERN IRELAND')?.gss).toBe('N92000002');
  });

  it("doesn't take ASHE's short name, a town or a non-string", () => {
    expect(ukRegionByName('East')).toBeNull();
    expect(ukRegionByName('Reading')).toBeNull();
    expect(ukRegionByName(null)).toBeNull();
    expect(ukRegionByName(undefined)).toBeNull();
  });
});
