import { describe, expect, it } from 'vitest';
import { asheRegionName } from '../gbRegions';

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
