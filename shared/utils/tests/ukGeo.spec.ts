import { describe, expect, it } from 'vitest';
import {
  GB_REGIONS,
  normalisePlaceKey,
  NORTHERN_IRELAND_GSS,
  regionalOccupationDocId
} from '../gbRegions';
import { resolveUkLocation, UK_CTYUA_CODES } from '../ukGeo';
import geoData from '../../data/uk-geo.json';
import { ONS_LOCATIONS } from '../../../utils/locations/uk';

describe('resolveUkLocation', () => {
  it('resolves a county to its GSS code and region', () => {
    expect(resolveUkLocation('Warwickshire')).toEqual({
      name: 'Warwickshire',
      gss: 'E10000031',
      level: 'ctyua',
      ctyuaGss: 'E10000031',
      regionGss: 'E12000005',
      regionName: 'West Midlands'
    });
  });

  it('resolves a district with its upper-tier county', () => {
    expect(resolveUkLocation('Warwick')).toMatchObject({
      gss: 'E07000222',
      level: 'lad',
      ctyuaGss: 'E10000031',
      regionGss: 'E12000005'
    });
  });

  it('ignores a "UA" suffix, case, hyphens and spacing', () => {
    const expected = { gss: 'E06000004', level: 'lad', regionGss: 'E12000001' };
    expect(resolveUkLocation('Stockton-on-Tees UA')).toMatchObject(expected);
    expect(resolveUkLocation('  stockton   on tees ')).toMatchObject(expected);
    expect(resolveUkLocation('STOCKTON-ON-TEES')).toMatchObject(expected);
  });

  it('resolves either side of a bilingual Welsh name to Wales', () => {
    const expected = { gss: 'W06000015', regionGss: 'W92000004', regionName: 'Wales' };
    expect(resolveUkLocation('Cardiff')).toMatchObject(expected);
    expect(resolveUkLocation('Caerdydd')).toMatchObject(expected);
  });

  it('resolves a region, preferring it over a same-named metropolitan county', () => {
    expect(resolveUkLocation('West Midlands')).toMatchObject({
      gss: 'E12000005',
      level: 'region'
    });
    expect(resolveUkLocation('West Midlands Met County')).toMatchObject({
      gss: 'E11000005',
      level: 'area',
      ctyuaGss: null,
      regionGss: 'E12000005'
    });
  });

  it('resolves a country-level place with no region', () => {
    expect(resolveUkLocation('United Kingdom')).toMatchObject({
      gss: 'K02000001',
      level: 'country',
      regionGss: null,
      regionName: null
    });
  });

  it('resolves an outcode to its majority local authority', () => {
    expect(resolveUkLocation('CV34')).toEqual({
      name: 'Warwick',
      gss: 'E07000222',
      level: 'lad',
      ctyuaGss: 'E10000031',
      regionGss: 'E12000005',
      regionName: 'West Midlands'
    });
  });

  it('truncates a full postcode, with or without a space, to its outcode', () => {
    expect(resolveUkLocation('cv34 4ab')).toMatchObject({ gss: 'E07000222' });
    expect(resolveUkLocation('CV344AB')).toMatchObject({ gss: 'E07000222' });
    expect(resolveUkLocation('M1 1AE')).toMatchObject({ regionGss: 'E12000002' });
    expect(resolveUkLocation('EC1A 1BB')).toMatchObject({ regionGss: 'E12000007' });
    expect(resolveUkLocation('EH1 1YZ')).toMatchObject({ regionGss: 'S92000003' });
  });

  it('does not resolve Object.prototype property names', () => {
    for (const input of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(resolveUkLocation(input)).toBeNull();
    }
  });

  it('resolves Northern Ireland by name and every BT postcode by rule', () => {
    expect(resolveUkLocation('Northern Ireland')).toMatchObject({
      gss: NORTHERN_IRELAND_GSS,
      regionGss: NORTHERN_IRELAND_GSS
    });
    expect(resolveUkLocation('BT1 5GS')).toEqual({
      name: 'Northern Ireland',
      gss: NORTHERN_IRELAND_GSS,
      level: 'region',
      ctyuaGss: null,
      regionGss: NORTHERN_IRELAND_GSS,
      regionName: 'Northern Ireland'
    });
  });

  it('returns null for unknown input', () => {
    expect(resolveUkLocation('Atlantis')).toBeNull();
    // shaped like an outcode, but not a real one, and not a place either
    expect(resolveUkLocation('ZZ99')).toBeNull();
    expect(resolveUkLocation('')).toBeNull();
    expect(resolveUkLocation('   ')).toBeNull();
    expect(resolveUkLocation(null)).toBeNull();
    expect(resolveUkLocation(undefined)).toBeNull();
  });

  it('resolves every ONS_LOCATIONS place the site offers (the generator guarantees it)', () => {
    const unresolved = ONS_LOCATIONS.filter((location) => location.gov_name !== 'Not Classified')
      .filter(
        (location) => !resolveUkLocation(location.name) || !resolveUkLocation(location.gov_name)
      )
      .map((location) => location.gov_name);
    expect(unresolved).toEqual([]);
  });

  it('only points outcodes at districts the lookup holds', () => {
    const lads = new Set(Object.keys(geoData.lads));
    expect(Object.values(geoData.outcodes).filter((lad) => !lads.has(lad))).toEqual([]);
  });
});

describe('GB_REGIONS', () => {
  it('has the 11 regions Table 15 publishes, each resolvable to itself', () => {
    expect(Object.keys(GB_REGIONS)).toHaveLength(11);
    for (const [tableName, region] of Object.entries(GB_REGIONS)) {
      expect(resolveUkLocation(region.name), tableName).toMatchObject({
        gss: region.gss,
        level: 'region',
        regionGss: region.gss
      });
    }
  });

  it('names the East region "East of England"', () => {
    expect(GB_REGIONS.East).toEqual({ gss: 'E12000006', name: 'East of England' });
  });
});

describe('normalisePlaceKey', () => {
  it('folds punctuation, "&" and a trailing UA', () => {
    expect(normalisePlaceKey('Bristol, City of UA')).toBe('bristol city of');
    expect(normalisePlaceKey('Brighton & Hove')).toBe('brighton and hove');
    expect(normalisePlaceKey("King's Lynn")).toBe('kings lynn');
  });
});

describe('regionalOccupationDocId', () => {
  it('builds a year-aware id from codes, not names', () => {
    expect(
      regionalOccupationDocId({
        geo_code: 'E12000007',
        id_code: '2134',
        year: 2026,
        period: 'year'
      })
    ).toBe('uk-e12000007-2134-2026-year');
  });
});

describe('UK_CTYUA_CODES', () => {
  it('holds every upper-tier area once, including counties and Northern Ireland districts', () => {
    expect(UK_CTYUA_CODES.size).toBe(218);
    expect(UK_CTYUA_CODES.has('E10000003')).toBe(true); // Cambridgeshire (a county)
    expect(UK_CTYUA_CODES.has('E06000001')).toBe(true); // Hartlepool (a unitary)
    expect(UK_CTYUA_CODES.has('N09000003')).toBe(true); // Belfast
    expect(UK_CTYUA_CODES.has('E07000008')).toBe(false); // Cambridge (a district)
  });
});
