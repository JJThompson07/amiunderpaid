import { describe, expect, it } from 'vitest';
import { resolveIndustryFromSoc } from '../socIndustryMap';
import { UK_SOC_INDUSTRY, US_SOC_INDUSTRY } from '../socIndustryMap.data';
import { getIndustriesForCountry } from '../industries';
import jobGroupCodes from './fixtures/jobGroupCodes.json';

describe('resolveIndustryFromSoc', () => {
  it('resolves an exact UK unit group', () => {
    expect(resolveIndustryFromSoc('gb', '2231')).toEqual({
      tag: 'healthcare-nursing-jobs',
      label: expect.any(String)
    });
  });

  it('resolves an exact US detailed code', () => {
    expect(resolveIndustryFromSoc('us', '29-1141')?.tag).toBe('healthcare-nursing-jobs');
  });

  it('falls back through the UK minor, sub-major and major groups', () => {
    // a unit group the table has no row for inherits its nearest parent group's industry
    expect(resolveIndustryFromSoc('gb', '2239')).toEqual(resolveIndustryFromSoc('gb', '223'));
    expect(resolveIndustryFromSoc('gb', '2299')).toEqual(resolveIndustryFromSoc('gb', '22'));
    expect(resolveIndustryFromSoc('gb', '2999')).toEqual(resolveIndustryFromSoc('gb', '2'));
  });

  it('falls back through the US broad, minor and major groups', () => {
    expect(resolveIndustryFromSoc('us', '29-1149')).toEqual(
      resolveIndustryFromSoc('us', '29-1140')
    );
    expect(resolveIndustryFromSoc('us', '29-1999')).toEqual(
      resolveIndustryFromSoc('us', '29-1900')
    );
    expect(resolveIndustryFromSoc('us', '29-9999')).toEqual(
      resolveIndustryFromSoc('us', '29-0000')
    );
    expect(resolveIndustryFromSoc('us', '29-0000')?.tag).toBe('healthcare-nursing-jobs');
  });

  it('returns null for an explicit null rather than the parent group', () => {
    // police officers: most work for government, which has no US industry
    expect(US_SOC_INDUSTRY['33-3051']).toBeNull();
    expect(resolveIndustryFromSoc('us', '33-3051')).toBeNull();
  });

  it('returns null for a code with no entry at any level', () => {
    expect(resolveIndustryFromSoc('us', '00-0000')).toBeNull();
    expect(resolveIndustryFromSoc('gb', '0')).toBeNull();
  });

  it.each([
    ['gb', null],
    ['gb', undefined],
    ['gb', ''],
    ['gb', '  '],
    ['gb', '21365'],
    ['gb', 'abcd'],
    ['us', '15-12'],
    ['us', 'IT'],
    ['fr', '2136'],
    [null, '2136']
  ])('returns null for invalid input (%s, %s)', (country, soc) => {
    expect(resolveIndustryFromSoc(country, soc)).toBeNull();
  });

  it('normalises the country and the code', () => {
    expect(resolveIndustryFromSoc(' UK ', 2136)).toEqual(resolveIndustryFromSoc('gb', '2136'));
    expect(resolveIndustryFromSoc('USA', '291141')).toEqual(
      resolveIndustryFromSoc('us', '29-1141')
    );
  });

  it('only maps to industries the country has', () => {
    for (const [map, country] of [
      [UK_SOC_INDUSTRY, 'gb'],
      [US_SOC_INDUSTRY, 'us']
    ] as const) {
      const tags = new Set(getIndustriesForCountry(country).map(({ tag }) => tag));
      for (const tag of Object.values(map)) {
        expect(tag === null || tags.has(tag)).toBe(true);
      }
    }
  });

  it('resolves every production job-group code (tasks 1.5) to an industry or a deliberate null', () => {
    expect(jobGroupCodes.uk).toHaveLength(499);
    expect(jobGroupCodes.us).toHaveLength(1111);

    const unresolved = (country: 'gb' | 'us', codes: string[]): string[] =>
      codes.filter((code) => {
        const result = resolveIndustryFromSoc(country, code);
        return result === null && code !== '00-0000' && !isExplicitNull(country, code);
      });

    expect(unresolved('gb', jobGroupCodes.uk)).toEqual([]);
    expect(unresolved('us', jobGroupCodes.us)).toEqual([]);
  });
});

// True when the first entry on the code's lookup path is an explicit null
const isExplicitNull = (country: 'gb' | 'us', code: string): boolean => {
  const map = country === 'gb' ? UK_SOC_INDUSTRY : US_SOC_INDUSTRY;
  const path =
    country === 'gb'
      ? [code, code.slice(0, 3), code.slice(0, 2), code.slice(0, 1)]
      : [code, `${code.slice(0, 6)}0`, `${code.slice(0, 5)}00`, `${code.slice(0, 2)}-0000`];
  const hit = path.find((candidate) => Object.hasOwn(map, candidate));
  return hit !== undefined && map[hit] === null;
};
